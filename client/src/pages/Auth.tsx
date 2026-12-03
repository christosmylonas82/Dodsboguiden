import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { FaFacebook } from 'react-icons/fa';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';
import { PolicyModal } from '../components/PolicyModal';
import { PasswordStrengthMeter } from '../components/PasswordStrengthMeter';
import { isPasswordValid, PASSWORD_REQUIREMENTS_MESSAGE } from '../lib/passwordRequirements';
import { TryAsGuestButton } from '../guest/TryAsGuestButton';
import { consumeFacebookRedirectToken, loginWithFacebookPopup, preloadFacebookSdk } from '../lib/facebook';
import { EmailPromptModal } from '../components/EmailPromptModal';

const GOOGLE_CLIENT_ID_CONFIGURED = Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);
const FACEBOOK_APP_ID_CONFIGURED = Boolean(import.meta.env.VITE_FACEBOOK_APP_ID);

function SocialDivider({ text = 'Eller logga in med' }: { text?: string }) {
  return (
    <div className="my-5 flex items-center gap-3">
      <div className="h-px flex-1 bg-border" />
      <span className="text-xs font-medium uppercase tracking-wide text-muted">{text}</span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

function FacebookLoginButton({
  label,
  loading,
  fullWidth,
  iconOnly,
  onClick,
}: {
  label: string;
  loading: boolean;
  fullWidth?: boolean;
  iconOnly?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      aria-label={iconOnly ? label : undefined}
      className={`flex h-11 min-h-[44px] items-center justify-center gap-2 rounded-lg border-2 border-primary bg-white text-sm font-medium text-text transition hover:bg-primary-light disabled:opacity-60 ${
        iconOnly ? 'w-11 px-0' : fullWidth ? 'w-full' : 'w-[300px]'
      }`}
    >
      {loading ? (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#1877F2] border-t-transparent" />
      ) : (
        <FaFacebook size={iconOnly ? 22 : 18} className="text-[#1877F2]" />
      )}
      {!iconOnly && (loading ? 'Ansluter till Facebook…' : label)}
    </button>
  );
}

type Tab = 'login' | 'register';

function fieldClass(hasError: boolean) {
  return `mt-1.5 h-11 w-full rounded-lg border px-4 text-text focus:border-2 focus:outline-none ${
    hasError ? 'border-danger focus:border-danger' : 'border-border focus:border-primary'
  }`;
}

export function AuthPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, loginWithFacebook, setEmail: submitEmailForAccount } = useAuth();
  const [tab, setTab] = useState<Tab>(location.pathname === '/register' ? 'register' : 'login');
  const [redirectEmailPrompt, setRedirectEmailPrompt] = useState(false);
  const [redirectPending, setRedirectPending] = useState(false);
  const [redirectError, setRedirectError] = useState<string | null>(null);

  // Keeps `tab` in sync with the URL for navigations that don't go through
  // selectTab() below — e.g. the plain <Link> to /register in LoginForm, or the
  // browser's back/forward buttons — so the rendered form always matches the URL.
  useEffect(() => {
    setTab(location.pathname === '/register' ? 'register' : 'login');
  }, [location.pathname]);

  useEffect(() => {
    if (FACEBOOK_APP_ID_CONFIGURED) {
      preloadFacebookSdk();
    }

    const token = consumeFacebookRedirectToken();
    if (token) {
      setRedirectPending(true);
      loginWithFacebook(token)
        .then(({ emailRequired }) => {
          if (emailRequired) {
            setRedirectEmailPrompt(true);
          } else {
            navigate('/dashboard');
          }
        })
        .catch((err) => {
          setRedirectError(err instanceof Error ? err.message : 'Kunde inte logga in med Facebook');
        })
        .finally(() => setRedirectPending(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectTab(next: Tab) {
    setTab(next);
    navigate(next === 'register' ? '/register' : '/login', { replace: true });
  }

  if (redirectEmailPrompt) {
    return (
      <EmailPromptModal
        onSave={async (newEmail) => {
          await submitEmailForAccount(newEmail);
          navigate('/dashboard');
        }}
        onSkip={() => navigate('/dashboard')}
      />
    );
  }

  return (
    <div className="mx-auto max-w-lg rounded-xl border border-border bg-surface p-6 shadow-sm sm:p-8">
      {redirectPending && (
        <p className="mb-4 rounded-lg border border-border bg-primary-light px-4 py-2.5 text-sm text-text">
          Loggar in med Facebook…
        </p>
      )}
      {redirectError && (
        <p className="mb-4 rounded-lg border border-danger bg-danger-light px-4 py-2.5 text-sm text-text">
          {redirectError}
        </p>
      )}

      <div>
        {tab === 'login' ? (
          <LoginForm />
        ) : (
          <RegisterForm onSwitchToLogin={() => selectTab('login')} />
        )}
      </div>

      {!user && (
        <>
          <SocialDivider text="Eller" />
          <TryAsGuestButton />
        </>
      )}
    </div>
  );
}

function LoginForm() {
  const { login, loginWithGoogle, loginWithFacebook, setEmail: submitEmailForAccount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showForgotHint, setShowForgotHint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showEmailPrompt, setShowEmailPrompt] = useState(false);
  const searchParams = new URLSearchParams(location.search);
  const accountDeleted = searchParams.get('accountDeleted') === '1';
  const emailVerified = searchParams.get('emailVerified');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kunde inte logga in');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleSuccess(credential: string) {
    setError(null);
    setSubmitting(true);
    try {
      await loginWithGoogle(credential);
      navigate('/dashboard');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kunde inte logga in med Google');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleFacebookLogin() {
    setError(null);
    setSubmitting(true);
    try {
      const accessToken = await loginWithFacebookPopup();
      const { emailRequired } = await loginWithFacebook(accessToken);
      if (emailRequired) {
        setShowEmailPrompt(true);
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : 'Kunde inte logga in med Facebook');
    } finally {
      setSubmitting(false);
    }
  }

  if (showEmailPrompt) {
    return (
      <EmailPromptModal
        onSave={async (newEmail) => {
          await submitEmailForAccount(newEmail);
          navigate('/dashboard');
        }}
        onSkip={() => navigate('/dashboard')}
      />
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      {accountDeleted && (
        <p className="mb-5 rounded-lg border border-success bg-success-light px-4 py-2.5 text-sm text-text">
          Ditt konto har raderats.
        </p>
      )}

      {emailVerified === '1' && (
        <p className="mb-5 rounded-lg border border-success bg-success-light px-4 py-2.5 text-sm text-text">
          Din e-postadress har verifierats. Du kan nu logga in.
        </p>
      )}

      {emailVerified === '0' && (
        <p className="mb-5 rounded-lg border border-danger bg-danger-light px-4 py-2.5 text-sm text-text">
          Verifieringslänken är ogiltig eller har redan använts.
        </p>
      )}

      <h1 className="text-2xl font-bold text-text">Logga in för att komma igång</h1>

      <div className="mt-5">
        <label htmlFor="loginEmail" className="text-xs font-medium uppercase tracking-wide text-muted">
          E-post
        </label>
        <input
          id="loginEmail"
          type="email"
          required
          placeholder="din@email.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mt-1.5 h-12 w-full rounded-lg border-2 border-primary px-4 text-base text-text focus:outline-none"
        />
      </div>

      <div className="mt-5">
        <label htmlFor="loginPassword" className="text-xs font-medium uppercase tracking-wide text-muted">
          Lösenord
        </label>
        <input
          id="loginPassword"
          type="password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={fieldClass(false)}
        />
      </div>

      <div className="mt-2 text-right">
        <button
          type="button"
          onClick={() => setShowForgotHint((prev) => !prev)}
          className="bg-transparent p-0 text-xs text-primary-dark underline"
        >
          Glömt lösenord?
        </button>
        {showForgotHint && (
          <p className="mt-1 text-xs text-muted">
            Vi kan hjälpa dig — mejla oss på support@dodsboguiden.se så löser vi det tillsammans.
          </p>
        )}
      </div>

      {error && <p className="mt-3 text-sm text-danger">{error}</p>}

      <button
        type="submit"
        disabled={submitting}
        className="mt-5 min-h-[44px] w-full rounded-lg bg-primary px-4.5 py-3 text-base font-semibold text-white transition hover:bg-primary-dark disabled:opacity-60"
      >
        {submitting ? 'Loggar in…' : 'Logga in med Email'}
      </button>

      {(GOOGLE_CLIENT_ID_CONFIGURED || FACEBOOK_APP_ID_CONFIGURED) && (
        <>
          <SocialDivider />
          <div className="flex items-center justify-center gap-3">
            {GOOGLE_CLIENT_ID_CONFIGURED && (
              <GoogleLogin
                onSuccess={(credentialResponse) => {
                  if (credentialResponse.credential) {
                    handleGoogleSuccess(credentialResponse.credential);
                  }
                }}
                onError={() => setError('Kunde inte logga in med Google')}
                type="icon"
                size="large"
              />
            )}
            {FACEBOOK_APP_ID_CONFIGURED && (
              <FacebookLoginButton
                label="Logga in med Facebook"
                loading={submitting}
                iconOnly
                onClick={handleFacebookLogin}
              />
            )}
          </div>
        </>
      )}

      <p className="mt-5 text-center text-sm text-muted">
        Har du inget konto &amp; vill registrera dig via mail?{' '}
        <Link to="/register" className="text-primary-dark underline">
          Registrera dig här
        </Link>
      </p>
    </form>
  );
}

function RegisterForm({ onSwitchToLogin }: { onSwitchToLogin: () => void }) {
  const { register, loginWithGoogle, loginWithFacebook, setEmail: submitEmailForAccount } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState(() => new URLSearchParams(location.search).get('email') ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [registeredMessage, setRegisteredMessage] = useState<string | null>(null);
  const [socialError, setSocialError] = useState<string | null>(null);
  const [socialSubmitting, setSocialSubmitting] = useState(false);
  const [showEmailPrompt, setShowEmailPrompt] = useState(false);

  async function handleGoogleSignup(credential: string) {
    setSocialError(null);
    setSocialSubmitting(true);
    try {
      await loginWithGoogle(credential);
      navigate('/dashboard');
    } catch (err) {
      setSocialError(err instanceof ApiError ? err.message : 'Kunde inte registrera med Google');
    } finally {
      setSocialSubmitting(false);
    }
  }

  async function handleFacebookSignup() {
    setSocialError(null);
    setSocialSubmitting(true);
    try {
      const accessToken = await loginWithFacebookPopup();
      const { emailRequired } = await loginWithFacebook(accessToken);
      if (emailRequired) {
        setShowEmailPrompt(true);
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      setSocialError(err instanceof ApiError || err instanceof Error ? err.message : 'Kunde inte registrera med Facebook');
    } finally {
      setSocialSubmitting(false);
    }
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    if (!firstName.trim()) next.firstName = 'Förnamn är obligatoriskt';
    if (!lastName.trim()) next.lastName = 'Efternamn är obligatoriskt';
    if (!email.trim()) {
      next.email = 'E-postadress är obligatorisk';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      next.email = 'Ogiltig e-postadress';
    }
    if (!password) {
      next.password = 'Lösenord är obligatoriskt';
    } else if (!isPasswordValid(password)) {
      next.password = PASSWORD_REQUIREMENTS_MESSAGE;
    }
    if (!confirmPassword) {
      next.confirmPassword = 'Skriv lösenordet en gång till';
    } else if (confirmPassword !== password) {
      next.confirmPassword = 'Lösenorden matchar inte';
    }
    if (!consent) {
      next.consent = 'Du måste godkänna användarvillkoren och integritetspolicyn';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    setSubmitting(true);
    try {
      const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();
      const message = await register(email, fullName, password, consent);
      setRegisteredMessage(message);
    } catch (err) {
      setErrors({ submit: err instanceof ApiError ? err.message : 'Kunde inte skapa konto' });
    } finally {
      setSubmitting(false);
    }
  }

  if (showEmailPrompt) {
    return (
      <EmailPromptModal
        onSave={async (newEmail) => {
          await submitEmailForAccount(newEmail);
          navigate('/dashboard');
        }}
        onSkip={() => navigate('/dashboard')}
      />
    );
  }

  if (registeredMessage) {
    return (
      <div>
        <p className="rounded-lg border border-success bg-success-light px-4 py-2.5 text-sm text-text">
          {registeredMessage}
        </p>
        <p className="mt-3 text-sm text-muted">
          Vi har skickat ett verifieringsmejl till <strong>{email}</strong>. Klicka på länken i mejlet, logga sedan
          in.
        </p>
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="mt-5 w-full rounded-lg bg-primary px-4.5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-dark"
        >
          Till inloggning
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      {(GOOGLE_CLIENT_ID_CONFIGURED || FACEBOOK_APP_ID_CONFIGURED) && (
        <>
          <div className="flex items-center justify-center gap-3">
            {GOOGLE_CLIENT_ID_CONFIGURED && (
              <GoogleLogin
                onSuccess={(credentialResponse) => {
                  if (credentialResponse.credential) {
                    handleGoogleSignup(credentialResponse.credential);
                  }
                }}
                onError={() => setSocialError('Kunde inte registrera med Google')}
                type="icon"
                size="large"
              />
            )}
            {FACEBOOK_APP_ID_CONFIGURED && (
              <FacebookLoginButton
                label="Registrera dig med Facebook"
                loading={socialSubmitting}
                iconOnly
                onClick={handleFacebookSignup}
              />
            )}
          </div>
          {socialError && <p className="mt-2 text-center text-sm text-danger">{socialError}</p>}
          <SocialDivider text="Eller registrera dig med e-post" />
        </>
      )}

      <p className="text-xs text-muted">* Obligatoriska fält</p>

      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="firstName" className="text-xs font-medium uppercase tracking-wide text-muted">
            Förnamn *
          </label>
          <input
            id="firstName"
            type="text"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            className={fieldClass(Boolean(errors.firstName))}
          />
          {errors.firstName && <p className="mt-1 text-xs text-danger">{errors.firstName}</p>}
        </div>
        <div>
          <label htmlFor="lastName" className="text-xs font-medium uppercase tracking-wide text-muted">
            Efternamn *
          </label>
          <input
            id="lastName"
            type="text"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            className={fieldClass(Boolean(errors.lastName))}
          />
          {errors.lastName && <p className="mt-1 text-xs text-danger">{errors.lastName}</p>}
        </div>
      </div>

      <div className="mt-4">
        <label htmlFor="registerEmail" className="text-xs font-medium uppercase tracking-wide text-muted">
          E-postadress *
        </label>
        <input
          id="registerEmail"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={fieldClass(Boolean(errors.email))}
        />
        {errors.email && <p className="mt-1 text-xs text-danger">{errors.email}</p>}
      </div>

      <div className="mt-4">
        <label htmlFor="registerPassword" className="text-xs font-medium uppercase tracking-wide text-muted">
          Lösenord *
        </label>
        <input
          id="registerPassword"
          type="password"
          placeholder="Minst 8 tecken"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={fieldClass(Boolean(errors.password))}
        />
        {errors.password && <p className="mt-1 text-xs text-danger">{errors.password}</p>}
        {password && <PasswordStrengthMeter password={password} />}
      </div>

      <div className="mt-4">
        <label htmlFor="registerPasswordConfirm" className="text-xs font-medium uppercase tracking-wide text-muted">
          Upprepa lösenord *
        </label>
        <input
          id="registerPasswordConfirm"
          type="password"
          placeholder="Skriv lösenordet igen"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => {
            setConfirmPassword(e.target.value);
            if (errors.confirmPassword) {
              setErrors((prev) => {
                const next = { ...prev };
                delete next.confirmPassword;
                return next;
              });
            }
          }}
          aria-invalid={Boolean(errors.confirmPassword) || (confirmPassword.length > 0 && confirmPassword !== password)}
          aria-describedby="registerPasswordConfirmHint"
          className={fieldClass(Boolean(errors.confirmPassword))}
        />
        <p id="registerPasswordConfirmHint" aria-live="polite" className="mt-1 text-xs">
          {errors.confirmPassword ? (
            <span className="text-danger">{errors.confirmPassword}</span>
          ) : confirmPassword.length > 0 && confirmPassword.length >= password.length && confirmPassword !== password ? (
            <span className="text-danger">Lösenorden matchar inte</span>
          ) : confirmPassword.length > 0 && confirmPassword === password ? (
            <span className="text-success-dark">✓ Lösenorden matchar</span>
          ) : null}
        </p>
      </div>

      <div className="mt-5 rounded-xl bg-primary-light p-4 text-sm leading-relaxed text-text">
        <p className="font-medium">ℹ️ Är denna tjänst rätt för mig?</p>
        <p className="mt-2">Dödsbo Guide passar för dödsbon där:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>Den avlidne hade sitt permanenta hemvist i Sverige</li>
          <li>Ingen testamentarisk förordning ändrar arvfördelningen</li>
        </ul>
        <p className="mt-2">Familjesituationen motsvarar en av följande:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>Sambo utan registrerat partnerskap — med eller utan barn över 18</li>
          <li>Gifta makar med enbart gemensamma barn</li>
          <li>Änka eller änkling med barn från tidigare äktenskap</li>
          <li>Ogift eller frånskild person — med eller utan barn</li>
        </ul>
        <p className="mt-3 font-medium">Komplexa dödsbon</p>
        <p className="mt-1">
          Om dödsboet är komplext (t.ex. innehåller företag, internationella tillgångar, samägda fastigheter eller
          tvister mellan arvingar) kan du använda Dödsbo Guide som en guide för att strukturera arbetet.
          Rekommendationen är dock att ta hjälp av en jurist eller boutredningsman för att säkerställa att allt
          hanteras korrekt enligt lag.
        </p>
        <p className="mt-2">Behöver du juridisk rådgivning? Kontakta en advokat eller boutredningsman.</p>
      </div>

      <div className="mt-5">
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5"
          />
          <span className="text-sm leading-relaxed text-text">
            Jag godkänner{' '}
            <button
              type="button"
              onClick={() => setTermsOpen(true)}
              className="bg-transparent p-0 text-sm text-primary-dark underline"
            >
              användarvillkoren
            </button>{' '}
            och{' '}
            <button
              type="button"
              onClick={() => setPrivacyOpen(true)}
              className="bg-transparent p-0 text-sm text-primary-dark underline"
            >
              integritetspolicyn (GDPR)
            </button>{' '}
            *
          </span>
        </label>
        {errors.consent && <p className="mt-1.5 text-xs text-danger">{errors.consent}</p>}
      </div>

      {errors.submit && <p className="mt-4 text-sm text-danger">{errors.submit}</p>}

      <button
        type="submit"
        disabled={submitting || !isPasswordValid(password)}
        className="mt-6 w-full rounded-lg bg-primary px-4.5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-dark disabled:opacity-60"
      >
        {submitting ? 'Skapar konto…' : 'Skapa konto'}
      </button>

      <p className="mt-4 text-center text-sm text-muted">
        Har du redan ett konto?{' '}
        <button type="button" onClick={onSwitchToLogin} className="bg-transparent p-0 text-primary-dark underline">
          Logga in
        </button>
      </p>

      {termsOpen && (
        <PolicyModal title="Användarvillkor" path="/policies/terms.md" onClose={() => setTermsOpen(false)} />
      )}
      {privacyOpen && (
        <PolicyModal title="Integritetspolicy" path="/policies/privacy.md" onClose={() => setPrivacyOpen(false)} />
      )}
    </form>
  );
}
