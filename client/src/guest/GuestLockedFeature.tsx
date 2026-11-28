import { useNavigate } from 'react-router-dom';
import { markConversionIntent } from './guestSession';

/** Shown instead of a feature guests can't use (e.g. document upload). */
export function GuestLockedFeature({
  title,
  explanation,
  actionLabel,
  onNavigate,
}: {
  title: string;
  explanation: string;
  actionLabel: string;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();

  function createAccount() {
    markConversionIntent();
    onNavigate?.();
    navigate('/register');
  }

  return (
    <div className="rounded-xl border border-dashed border-border p-6 text-center">
      <p className="font-medium text-text">{title}</p>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{explanation}</p>
      <button
        type="button"
        onClick={createAccount}
        className="mt-4 rounded-lg bg-primary px-4.5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-dark"
      >
        {actionLabel}
      </button>
    </div>
  );
}
