import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, ApiError, clearToken, getToken, setToken } from '../lib/api';
import type { User } from '../lib/types';
import { clearGuestSession, createGuestSession, hasGuestSession } from '../guest/guestSession';
import { getTurnstileToken } from '../guest/useTurnstile';
import { isEligibleForGuestMigration, migrateGuestData } from '../guest/migrateGuestData';

export type GuestMigrationStatus = 'idle' | 'running' | 'done' | 'failed';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  loginWithGoogle: (idToken: string) => Promise<void>;
  loginWithFacebook: (accessToken: string) => Promise<{ emailRequired: boolean }>;
  setEmail: (email: string) => Promise<void>;
  register: (email: string, name: string, password: string, gdprConsent: boolean) => Promise<string>;
  logout: () => void;
  markTipsSeen: () => Promise<void>;
  markOnboardingSeen: () => Promise<void>;
  updateUser: (user: User) => void;
  /** True while the app runs on local guest data instead of an account. */
  isGuest: boolean;
  /** Bot check + anonymous count, then a fresh local session. Throws on failure. */
  startGuestSession: () => Promise<void>;
  /** Deletes all guest data from this browser and leaves guest mode. */
  endGuestSession: () => void;
  /** Progress of moving guest data into a newly created account. */
  guestMigration: GuestMigrationStatus;
  retryGuestMigration: () => void;
  dismissGuestMigration: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [guestMigration, setGuestMigration] = useState<GuestMigrationStatus>('idle');

  /** Every successful sign-in lands here, so guest data can follow a new account. */
  function signedIn(signedInUser: User) {
    setUser(signedInUser);
    if (isEligibleForGuestMigration(signedInUser)) runGuestMigration();
  }

  async function runGuestMigration() {
    setGuestMigration('running');
    try {
      const outcome = await migrateGuestData();
      // 'skipped' = another tab (or React's dev double-run) is already importing.
      setGuestMigration((current) => (outcome === 'imported' ? 'done' : current === 'running' ? 'idle' : current));
    } catch {
      // The local copy is untouched; the user can retry from the notice.
      setGuestMigration('failed');
    }
  }

  useEffect(() => {
    if (!getToken()) {
      // No account: resume a guest session if this browser has one.
      if (hasGuestSession()) {
        loadGuestUser().finally(() => setLoading(false));
      } else {
        setLoading(false);
      }
      return;
    }
    apiFetch<User>('/auth/me')
      .then(signedIn)
      .catch(() => clearToken())
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadGuestUser() {
    try {
      setUser(await apiFetch<User>('/auth/me'));
    } catch {
      // Unreadable guest data: drop the session rather than strand the user.
      clearGuestSession();
      setUser(null);
    }
  }

  async function startGuestSession() {
    if (hasGuestSession()) {
      await loadGuestUser();
      return;
    }
    const turnstileToken = await getTurnstileToken('guest_session');
    // A 403 here means the bot check failed server-side: no session, no count.
    await apiFetch('/stats/guest-session', { method: 'POST', body: JSON.stringify({ turnstileToken }) });
    if (!createGuestSession()) {
      throw new ApiError(
        507,
        'Webbläsaren tillåter inte lokal lagring, så gästläget kan inte användas här. Skapa ett konto istället.',
      );
    }
    await loadGuestUser();
  }

  function endGuestSession() {
    clearGuestSession();
    setUser(null);
  }

  async function login(email: string, password: string) {
    const data = await apiFetch<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setToken(data.token);
    signedIn(data.user);
  }

  async function loginWithGoogle(idToken: string) {
    const data = await apiFetch<{ token: string; user: User }>('/auth/google-callback', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });
    setToken(data.token);
    signedIn(data.user);
  }

  async function loginWithFacebook(accessToken: string) {
    const data = await apiFetch<{ token: string; user: User; emailRequired: boolean }>('/auth/facebook-callback', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    });
    setToken(data.token);
    signedIn(data.user);
    return { emailRequired: data.emailRequired };
  }

  async function setEmail(email: string) {
    const data = await apiFetch<{ user: User }>('/auth/set-email', {
      method: 'PUT',
      body: JSON.stringify({ email }),
    });
    setUser(data.user);
  }

  async function register(email: string, name: string, password: string, gdprConsent: boolean) {
    const data = await apiFetch<{ message: string; user: User }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({ email, name, password, gdprConsent }),
    });
    return data.message;
  }

  function logout() {
    clearToken();
    setUser(null);
    // Guest mode is tied to this browser, not the account: if a guest session
    // is still stored here, signing out returns to it.
    if (hasGuestSession()) loadGuestUser();
  }

  async function markTipsSeen() {
    const updated = await apiFetch<User>('/auth/me/seen-tips', { method: 'PUT' });
    setUser(updated);
  }

  async function markOnboardingSeen() {
    const updated = await apiFetch<User>('/auth/me/seen-onboarding', { method: 'PUT' });
    setUser(updated);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        loginWithGoogle,
        loginWithFacebook,
        setEmail,
        register,
        logout,
        markTipsSeen,
        markOnboardingSeen,
        updateUser: setUser,
        isGuest: Boolean(user?.isGuest),
        startGuestSession,
        endGuestSession,
        guestMigration,
        retryGuestMigration: runGuestMigration,
        dismissGuestMigration: () => setGuestMigration('idle'),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
