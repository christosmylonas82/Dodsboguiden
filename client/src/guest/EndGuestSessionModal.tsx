import { useNavigate } from 'react-router-dom';
import { ModalOverlay } from '../components/ModalOverlay';
import { useAuth } from '../context/AuthContext';
import { markConversionIntent } from './guestSession';

/** Leaving guest mode means deleting the local data, so offer to save it first. */
export function EndGuestSessionModal({ onClose }: { onClose: () => void }) {
  const { endGuestSession } = useAuth();
  const navigate = useNavigate();

  function createAccount() {
    markConversionIntent();
    onClose();
    navigate('/register');
  }

  function deleteAndLeave() {
    endGuestSession();
    onClose();
    navigate('/');
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div className="rounded-xl border border-border bg-surface p-4 shadow-[0_16px_48px_-8px_rgba(15,15,15,0.16)] sm:p-6">
        <h3 className="text-lg font-semibold text-text">Avsluta gästläget?</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Dina uppgifter finns bara i den här webbläsaren. Om du avslutar gästläget raderas de. Skapa ett konto om du
          vill behålla dem.
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-transparent px-4.5 py-2.5 text-sm font-medium text-text hover:bg-primary-light"
          >
            Avbryt
          </button>
          <button
            type="button"
            onClick={deleteAndLeave}
            className="rounded-lg border border-danger bg-transparent px-4.5 py-2.5 text-sm font-medium text-danger hover:bg-danger-light"
          >
            Radera uppgifterna och avsluta
          </button>
          <button
            type="button"
            onClick={createAccount}
            className="rounded-lg bg-primary px-4.5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-dark"
          >
            Skapa konto och spara
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}
