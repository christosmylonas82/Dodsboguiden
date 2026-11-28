import { apiFetch } from '../lib/api';
import type { User } from '../lib/types';
import { clearGuestSession, getConversionIntent, readGuestData } from './guestSession';
import { readJson, removeKey, writeJson } from './guestStorage';
import { getTurnstileToken } from './useTurnstile';

// Server and browser clocks can disagree; allow this much skew when checking
// that the account was created after the guest chose to convert.
const CLOCK_SKEW_MS = 15 * 60 * 1000;
const LOCK_KEY = 'dodsbo-guest-migrating';
const LOCK_TTL_MS = 2 * 60 * 1000;

/**
 * Guest data moves only into the account the guest went on to create: there
 * must be a conversion intent, and the signed-in account must be newer than
 * it. Signing in to some older account in the same browser never imports.
 */
export function isEligibleForGuestMigration(user: User): boolean {
  const intent = getConversionIntent();
  if (!intent || !readGuestData()) return false;
  return new Date(user.createdAt).getTime() >= new Date(intent.startedAt).getTime() - CLOCK_SKEW_MS;
}

// Stops two tabs that both just signed in from importing the same data twice.
function acquireLock(): boolean {
  const lock = readJson<{ at: number }>(LOCK_KEY);
  if (lock && Date.now() - lock.at < LOCK_TTL_MS) return false;
  return writeJson(LOCK_KEY, { at: Date.now() });
}

export type MigrationOutcome = 'imported' | 'skipped';

/**
 * Imports the guest's data into the signed-in account. Local data is cleared
 * only after the server has confirmed the import; any failure leaves it
 * untouched and rethrows, so nothing is ever lost.
 */
export async function migrateGuestData(): Promise<MigrationOutcome> {
  const data = readGuestData();
  if (!data) return 'skipped';
  if (!acquireLock()) return 'skipped';

  try {
    if (data.projects.length > 0) {
      await apiFetch('/import/guest', {
        method: 'POST',
        body: JSON.stringify({ projects: data.projects }),
      });
    }
    clearGuestSession();
  } finally {
    removeKey(LOCK_KEY);
  }

  // Best effort: the import already succeeded, so a failed bot check or
  // network error here only means this conversion isn't counted.
  try {
    const turnstileToken = await getTurnstileToken('guest_conversion');
    await apiFetch('/stats/guest-conversion', { method: 'POST', body: JSON.stringify({ turnstileToken }) });
  } catch {
    // Nothing to recover; never block the user on statistics.
  }

  window.dispatchEvent(new Event('dodsbo:projects-changed'));
  return 'imported';
}
