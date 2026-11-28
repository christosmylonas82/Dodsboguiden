import { readJson, readString, removeKey, writeJson, writeString } from './guestStorage';
import type { GuestData } from './guestTypes';

const GUEST_ID_KEY = 'dodsbo-guest-id';
const CONVERSION_INTENT_KEY = 'dodsbo-guest-conversion';

// The guestId only namespaces the data in this browser. It is never sent to
// the backend, so nothing on the server can link a guest to its later account.
export function guestDataKey(guestId: string): string {
  return `dodsbo-guest:${guestId}`;
}

export function getGuestId(): string | null {
  return readString(GUEST_ID_KEY);
}

export function hasGuestSession(): boolean {
  return getGuestId() !== null;
}

export function emptyGuestData(): GuestData {
  return {
    version: 1,
    user: { name: 'Gäst', hasSeenTipsOnboarding: false, onboardingVersionSeen: 0, createdAt: new Date().toISOString() },
    projects: [],
  };
}

/** Creates a fresh session, or returns null if this browser can't store one. */
export function createGuestSession(): string | null {
  const guestId = crypto.randomUUID();
  if (!writeJson(guestDataKey(guestId), emptyGuestData())) return null;
  if (!writeString(GUEST_ID_KEY, guestId)) {
    removeKey(guestDataKey(guestId));
    return null;
  }
  return guestId;
}

export function readGuestData(): GuestData | null {
  const guestId = getGuestId();
  return guestId ? readJson<GuestData>(guestDataKey(guestId)) : null;
}

export function writeGuestData(data: GuestData): boolean {
  const guestId = getGuestId();
  return guestId ? writeJson(guestDataKey(guestId), data) : false;
}

export function clearGuestSession(): void {
  const guestId = getGuestId();
  if (guestId) removeKey(guestDataKey(guestId));
  removeKey(GUEST_ID_KEY);
  removeKey(CONVERSION_INTENT_KEY);
}

interface ConversionIntent {
  startedAt: string;
}

/**
 * Recorded when a guest clicks "Skapa konto för att spara". Guest data is only
 * imported into an account created after this moment, so someone signing in
 * to an existing account on a shared computer never inherits a guest's data.
 */
export function markConversionIntent(): void {
  writeJson(CONVERSION_INTENT_KEY, { startedAt: new Date().toISOString() } satisfies ConversionIntent);
}

export function getConversionIntent(): ConversionIntent | null {
  return readJson<ConversionIntent>(CONVERSION_INTENT_KEY);
}
