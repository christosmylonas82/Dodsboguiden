import { useAuth } from '../context/AuthContext';

/** Status of moving guest data into a new account, shown after signing in. */
export function GuestMigrationNotice() {
  const { guestMigration, retryGuestMigration, dismissGuestMigration } = useAuth();
  if (guestMigration === 'idle') return null;

  const tone =
    guestMigration === 'failed'
      ? 'border-danger bg-danger-light'
      : guestMigration === 'done'
        ? 'border-success bg-success-light'
        : 'border-border bg-primary-light';

  return (
    <div role={guestMigration === 'failed' ? 'alert' : 'status'} className={`border-b ${tone}`}>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-6 py-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm leading-relaxed text-text">
          {guestMigration === 'running' && 'Sparar det du gjorde utan konto till ditt konto…'}
          {guestMigration === 'done' && 'Klart! Det du gjorde utan konto är nu sparat på ditt konto.'}
          {guestMigration === 'failed' &&
            'Vi kunde inte flytta dina uppgifter till kontot just nu. De finns kvar i den här webbläsaren, så inget har gått förlorat.'}
        </p>
        {guestMigration === 'failed' && (
          <button
            type="button"
            onClick={retryGuestMigration}
            className="shrink-0 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white transition hover:bg-primary-dark"
          >
            Försök igen
          </button>
        )}
        {guestMigration === 'done' && (
          <button
            type="button"
            onClick={dismissGuestMigration}
            className="shrink-0 rounded-lg border border-border bg-transparent px-4 py-2 text-sm font-medium text-text hover:bg-primary-light"
          >
            Stäng
          </button>
        )}
      </div>
    </div>
  );
}
