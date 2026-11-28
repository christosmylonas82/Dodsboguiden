import { useNavigate } from 'react-router-dom';
import { markConversionIntent } from './guestSession';

/** Calm, always-visible reminder that guest data lives only in this browser. */
export function GuestBanner() {
  const navigate = useNavigate();

  function startConversion() {
    markConversionIntent();
    navigate('/register');
  }

  return (
    <div role="status" className="border-b border-border bg-primary-light">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-text">
          Du använder DödsboGuiden utan konto. Dina uppgifter sparas bara i den här webbläsaren och kan försvinna om
          du rensar webbläsardata. Skapa konto för att spara dem säkert.
        </p>
        <button
          type="button"
          onClick={startConversion}
          className="shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-dark"
        >
          Skapa konto för att spara
        </button>
      </div>
    </div>
  );
}
