import { useState } from 'react';
import { EndGuestSessionModal } from './EndGuestSessionModal';
import { GuestLockedFeature } from './GuestLockedFeature';

/** Settings for guests: there is no account to manage, only local data. */
export function GuestSettings({ onClose }: { onClose?: () => void }) {
  const [confirmingEnd, setConfirmingEnd] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <GuestLockedFeature
        title="Du använder DödsboGuiden utan konto"
        explanation="Allt du gör sparas bara i den här webbläsaren. Med ett konto sparas uppgifterna säkert, du kan bjuda in familjen, ladda upp dokument och få påminnelser. Det du redan har gjort följer med till kontot."
        actionLabel="Skapa konto för att spara"
        onNavigate={onClose}
      />

      <section className="rounded-xl border border-border p-5">
        <h2 className="text-base font-semibold text-text">Radera gästuppgifter</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Tar bort alla dödsbon, uppgifter och anteckningar du har skapat i gästläget från den här webbläsaren. Det går
          inte att ångra.
        </p>
        <button
          type="button"
          onClick={() => setConfirmingEnd(true)}
          className="mt-3 rounded-lg border border-danger bg-transparent px-4.5 py-2.5 text-sm font-medium text-danger hover:bg-danger-light"
        >
          Radera gästuppgifter
        </button>
      </section>

      {confirmingEnd && <EndGuestSessionModal onClose={() => setConfirmingEnd(false)} />}
    </div>
  );
}
