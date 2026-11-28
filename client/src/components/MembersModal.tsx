import { useState, type FormEvent } from 'react';
import { TbTrash, TbClock, TbUserPlus } from 'react-icons/tb';
import { apiFetch, ApiError } from '../lib/api';
import type { PendingInvitation, ProjectMember } from '../lib/types';
import { HELP_TEXT } from '../lib/helpText';
import { Badge } from './Badge';
import { Avatar } from './Avatar';
import { HelpIcon } from './HelpIcon';
import { ModalOverlay } from './ModalOverlay';
import { DeleteMemberConfirmModal } from './DeleteMemberConfirmModal';
import { useAuth } from '../context/AuthContext';
import { GuestLockedFeature } from '../guest/GuestLockedFeature';

export function MembersModal({
  projectId,
  projectName,
  members,
  pendingInvitations,
  currentUserId,
  isAdmin,
  onClose,
  onMemberRemoved,
  onInvitationRevoked,
  onInvited,
}: {
  projectId: string;
  projectName: string;
  members: ProjectMember[];
  pendingInvitations: PendingInvitation[];
  currentUserId?: string;
  isAdmin: boolean;
  onClose: () => void;
  onMemberRemoved: (memberId: string) => void;
  onInvitationRevoked: (invitationId: string) => void;
  onInvited: (email: string) => Promise<void>;
}) {
  const { isGuest } = useAuth();
  const [memberToDelete, setMemberToDelete] = useState<ProjectMember | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  async function handleInvite(e: FormEvent) {
    e.preventDefault();
    setInviteError(null);
    setInviting(true);
    try {
      await onInvited(inviteEmail);
      setInviteEmail('');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'Kunde inte bjuda in');
    } finally {
      setInviting(false);
    }
  }

  async function handleRevoke(invitationId: string) {
    setRevokingId(invitationId);
    setError(null);
    try {
      await apiFetch(`/invitations/${invitationId}`, { method: 'DELETE' });
      onInvitationRevoked(invitationId);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kunde inte dra tillbaka inbjudan');
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <ModalOverlay onClose={onClose}>
      <div className="rounded-xl border border-border bg-surface p-4 sm:p-6 shadow-[0_16px_48px_-8px_rgba(15,15,15,0.16)]">
        <div className="flex items-start justify-between gap-4">
          <h3 className="text-lg font-semibold text-text">Familjemedlemmar</h3>
          <div className="flex items-center gap-1">
            <HelpIcon text={HELP_TEXT.membersModal} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Stäng"
              className="flex h-11 w-11 items-center justify-center rounded-lg bg-transparent text-muted hover:bg-primary-light hover:text-text"
            >
              ✕
            </button>
          </div>
        </div>

        {isGuest ? (
          // Invitations are sent by email from the server, so a guest is told
          // up front instead of filling in the form and hitting an error.
          <div className="mt-5 border-b border-border pb-5">
            <GuestLockedFeature
              title="Skapa ett konto för att bjuda in familjen"
              explanation="Inbjudningar skickas via e-post och kräver att dödsboet sparas på ditt konto, så att familjen kan arbeta i det tillsammans. Det du redan har gjort följer med när du skapar kontot."
              actionLabel="Skapa konto för att bjuda in"
              onNavigate={onClose}
            />
          </div>
        ) : (
          <form onSubmit={handleInvite} className="mt-5 flex flex-col gap-1.5 border-b border-border pb-5">
            <label htmlFor="inviteEmail" className="text-sm font-medium text-text">
              Bjud in ny familjemedlem
            </label>
            <div className="flex items-center gap-2">
              <input
                id="inviteEmail"
                type="email"
                required
                placeholder="E-postadress"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="h-11 flex-1 rounded-lg border border-border px-4 text-text focus:border-2 focus:border-primary focus:outline-none"
              />
              <button
                type="submit"
                disabled={inviting}
                className="flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-4.5 text-sm font-medium text-white transition hover:bg-primary-dark disabled:opacity-60"
              >
                <TbUserPlus size={18} />
                {inviting ? 'Bjuder in…' : 'Bjud in'}
              </button>
            </div>
            {inviteError && <p className="text-sm text-danger">{inviteError}</p>}
          </form>
        )}

        <p className="mt-5 text-xs font-medium uppercase tracking-wide text-muted">Medlemmar ({members.length})</p>
        <ul className="mt-2 flex flex-col gap-3">
          {members.map((m) => {
            const isSelf = m.userId === currentUserId;
            return (
              <li key={m.id} className="flex min-h-[64px] items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    name={m.user?.name ?? m.email}
                    imageUrl={m.user?.profileImageUrl ?? m.user?.profilePicture}
                    userId={m.userId ?? m.id}
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm text-text">{m.user?.name ?? m.email}</p>
                    {m.user && <p className="truncate text-xs text-muted">{m.email}</p>}
                    {!m.userId && <p className="text-xs text-muted">Inbjuden, väntar på registrering</p>}
                  </div>
                </div>
                <div className="flex h-full shrink-0 items-center gap-2">
                  <Badge tone={m.role === 'ADMIN' ? 'success' : 'neutral'}>
                    {`${m.role === 'ADMIN' ? 'Admin' : 'Medlem'}${isSelf ? ' (Du)' : ''}`}
                  </Badge>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setMemberToDelete(m)}
                      aria-label="Ta bort medlem"
                      tabIndex={isSelf ? -1 : 0}
                      className={`flex items-center justify-center rounded-lg bg-transparent p-1.5 text-muted hover:bg-danger-light hover:text-danger ${
                        isSelf ? 'invisible' : ''
                      }`}
                    >
                      <TbTrash size={16} />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>

        {pendingInvitations.length > 0 && (
          <>
            <p className="mt-6 text-xs font-medium uppercase tracking-wide text-muted">
              Väntande inbjudningar ({pendingInvitations.length})
            </p>
            <ul className="mt-2 flex flex-col gap-3">
              {pendingInvitations.map((invite) => (
                <li key={invite.id} className="flex min-h-[64px] items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={invite.invitedUser?.name ?? invite.invitedEmail}
                      imageUrl={invite.invitedUser?.profileImageUrl ?? invite.invitedUser?.profilePicture}
                      userId={invite.invitedUser?.id ?? invite.id}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm text-text">{invite.invitedUser?.name ?? invite.invitedEmail}</p>
                      <p className="truncate text-xs text-muted">
                        {invite.invitedUser ? invite.invitedEmail : '(ny användare)'}
                      </p>
                    </div>
                  </div>
                  <div className="flex h-full shrink-0 items-center gap-2">
                    <span className="flex h-6 items-center gap-1 whitespace-nowrap rounded-full bg-warning-light px-3 text-xs font-medium text-warning">
                      <TbClock size={14} />
                      Inbjudan väntar
                    </span>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => handleRevoke(invite.id)}
                        disabled={revokingId === invite.id}
                        aria-label="Dra tillbaka inbjudan"
                        title="Dra tillbaka inbjudan"
                        className="flex items-center justify-center rounded-lg bg-transparent p-1.5 text-muted hover:bg-danger-light hover:text-danger disabled:opacity-60"
                      >
                        <TbTrash size={16} />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        {error && <p className="mt-3 text-sm text-danger">{error}</p>}

        <div className="mt-6 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-border bg-transparent px-4.5 py-2.5 text-sm font-medium text-text hover:bg-primary-light"
          >
            Stäng
          </button>
        </div>
      </div>

      {memberToDelete && (
        <DeleteMemberConfirmModal
          projectId={projectId}
          projectName={projectName}
          member={memberToDelete}
          onClose={() => setMemberToDelete(null)}
          onRemoved={() => {
            onMemberRemoved(memberToDelete.id);
            setMemberToDelete(null);
          }}
        />
      )}
    </ModalOverlay>
  );
}
