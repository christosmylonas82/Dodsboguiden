import { useState, type FormEvent } from 'react';
import { apiFetch, ApiError } from '../lib/api';
import type { User } from '../lib/types';
import { ModalOverlay } from './ModalOverlay';

export function ChangeEmailModal({
  currentEmail,
  requiresPassword = true,
  onClose,
  onUpdated,
}: {
  currentEmail: string;
  requiresPassword?: boolean;
  onClose: () => void;
  onUpdated: (user: User) => void;
}) {
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const updated = requiresPassword
        ? await apiFetch<User>('/auth/email', {
            method: 'PUT',
            body: JSON.stringify({ newEmail, password }),
          })
        : await apiFetch<User>('/auth/set-email', {
            method: 'PUT',
            body: JSON.stringify({ email: newEmail }),
          });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kunde inte ändra email');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div className="rounded-xl border border-border bg-surface p-4 sm:p-6 shadow-[0_16px_48px_-8px_rgba(15,15,15,0.16)]">
        <h3 className="text-lg font-semibold text-text">{requiresPassword ? 'Ändra email' : 'Registrera e-post'}</h3>
        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
          {requiresPassword && (
            <div>
              <p className="text-sm text-muted">Nuvarande email</p>
              <p className="text-sm text-text">{currentEmail}</p>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="newEmail" className="text-sm text-muted">
              {requiresPassword ? 'Nytt email' : 'E-postadress'}
            </label>
            <input
              id="newEmail"
              type="email"
              autoFocus
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              className="h-11 rounded-lg border border-border px-4 text-text focus:border-2 focus:border-primary focus:outline-none"
            />
          </div>
          {requiresPassword && (
            <div className="flex flex-col gap-1.5">
              <label htmlFor="confirmPassword" className="text-sm text-muted">
                Bekräfta lösenord
              </label>
              <input
                id="confirmPassword"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="h-11 rounded-lg border border-border px-4 text-text focus:border-2 focus:border-primary focus:outline-none"
              />
            </div>
          )}
          {requiresPassword && (
            <p className="text-sm text-muted">
              Vi skickar en verifieringslänk till den nya adressen. Du behöver klicka på den innan du loggar in nästa gång.
            </p>
          )}
          {error && <p className="text-sm text-danger">{error}</p>}
          <div className="mt-1 flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-border bg-transparent px-4.5 py-2.5 text-sm font-medium text-text hover:bg-primary-light"
            >
              Avbryt
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-primary px-4.5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-dark disabled:opacity-60"
            >
              {submitting ? 'Sparar…' : requiresPassword ? 'Uppdatera email' : 'Spara e-post'}
            </button>
          </div>
        </form>
      </div>
    </ModalOverlay>
  );
}
