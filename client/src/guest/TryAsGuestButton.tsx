import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { PolicyModal } from '../components/PolicyModal';
import { ApiError } from '../lib/api';
import { hasGuestSession } from './guestSession';
import { isTurnstileConfigured, TurnstileError, turnstileErrorMessage } from './useTurnstile';

const NEUTRAL_ERROR = 'Vi kunde inte starta gästläget just nu. Försök igen om en stund.';

function startErrorMessage(err: unknown): string {
  if (err instanceof TurnstileError) return turnstileErrorMessage(err);
  // 507 carries a specific, actionable message (storage unavailable). Every
  // other failure, including a rejected bot check, gets the same neutral text.
  if (err instanceof ApiError && err.status === 507) return err.message;
  return NEUTRAL_ERROR;
}

const VARIANTS = {
  // Full-width secondary action under the login/register forms.
  auth: {
    button:
      'min-h-[44px] w-full rounded-lg border border-border bg-transparent px-4.5 py-2.5 text-base font-medium text-text transition hover:bg-primary-light',
    error: 'text-danger',
  },
  // Next to "Kom igång" on the landing page's dark hero.
  onDark: {
    button:
      'rounded-lg border-2 border-white bg-white/10 px-8 py-3.5 font-medium text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-white/20',
    error: 'rounded-md bg-surface px-2 py-1 text-danger',
  },
  // Next to "Kom igång" on the landing page's light sections.
  onLight: {
    button:
      'rounded-lg border-2 border-cta bg-surface px-8 py-3.5 font-medium text-text shadow-sm transition hover:-translate-y-0.5 hover:bg-primary-light',
    error: 'text-danger',
  },
};

export function TryAsGuestButton({
  className = '',
  variant = 'auth',
  showHint = true,
}: {
  className?: string;
  variant?: keyof typeof VARIANTS;
  showHint?: boolean;
}) {
  const { user, startGuestSession } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);

  if (user) return null;
  const resuming = hasGuestSession();
  // Without a site key no bot check can run, so a new guest session can't be
  // started at all (fail closed). Resuming local data needs no check.
  const unavailable = !resuming && !isTurnstileConfigured();

  async function handleClick() {
    setError(null);
    setPending(true);
    try {
      await startGuestSession();
      navigate('/dashboard');
    } catch (err) {
      setError(startErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={handleClick}
        disabled={pending || unavailable}
        aria-describedby={unavailable ? 'guest-unavailable' : undefined}
        className={`${VARIANTS[variant].button} disabled:cursor-not-allowed disabled:opacity-60`}
      >
        {pending ? 'Startar…' : resuming ? 'Fortsätt utan konto' : 'Prova utan konto'}
      </button>
      {unavailable && (
        <p id="guest-unavailable" className={`mt-2 max-w-sm text-center text-sm ${VARIANTS[variant].error}`}>
          Gästläget är tillfälligt otillgängligt.
        </p>
      )}
      {showHint && !unavailable && !error && !resuming && (
        <p className="mt-1.5 text-center text-xs text-muted">
          Inget konto behövs. Uppgifterna sparas bara i din webbläsare.{' '}
          <button
            type="button"
            onClick={() => setPrivacyOpen(true)}
            className="bg-transparent p-0 text-xs text-primary-dark underline"
          >
            Så hanterar vi gästläget
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className={`mt-2 max-w-sm text-center text-sm ${VARIANTS[variant].error}`}>
          {error}{' '}
          <button type="button" onClick={handleClick} className="bg-transparent p-0 text-sm text-primary-dark underline">
            Försök igen
          </button>
        </p>
      )}
      {privacyOpen && (
        <PolicyModal title="Integritetspolicy" path="/policies/privacy.md" onClose={() => setPrivacyOpen(false)} />
      )}
    </div>
  );
}
