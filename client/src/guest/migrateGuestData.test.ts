import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from '../lib/types';
import { createGuestSession, getGuestId, markConversionIntent, readGuestData } from './guestSession';
import { handleGuestRequest } from './localApi';
import { isEligibleForGuestMigration, migrateGuestData } from './migrateGuestData';

vi.mock('./useTurnstile', () => ({ getTurnstileToken: vi.fn().mockResolvedValue('turnstile-token') }));

let store: Map<string, string>;

beforeEach(async () => {
  store = new Map();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal('window', { localStorage: storage, dispatchEvent: vi.fn() });
  vi.stubGlobal('localStorage', storage);
  createGuestSession();
  await handleGuestRequest('/projects', { method: 'POST', body: JSON.stringify({ deceasedName: 'Anna' }) });
  // Signed in from here on, so apiFetch goes to the (mocked) network.
  store.set('dodsboguiden_token', 'jwt');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const account = (createdAt: Date) => ({ createdAt: createdAt.toISOString() }) as User;

describe('isEligibleForGuestMigration', () => {
  it('is false without a conversion intent', () => {
    expect(isEligibleForGuestMigration(account(new Date()))).toBe(false);
  });

  it('is true for an account created after the guest chose to convert', () => {
    markConversionIntent();
    expect(isEligibleForGuestMigration(account(new Date(Date.now() + 60_000)))).toBe(true);
  });

  it('is false for an older account signing in on the same browser', () => {
    markConversionIntent();
    expect(isEligibleForGuestMigration(account(new Date('2025-01-01')))).toBe(false);
  });
});

describe('migrateGuestData', () => {
  it('clears local data only after the server confirmed the import, then counts the conversion', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ projects: [] }), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const guestId = getGuestId()!;

    await expect(migrateGuestData()).resolves.toBe('imported');

    const [importUrl, importInit] = fetchMock.mock.calls[0];
    expect(importUrl).toMatch(/\/import\/guest$/);
    const sent = JSON.parse(importInit.body);
    expect(sent.projects[0].deceasedName).toBe('Anna');
    // The guestId only namespaces local storage; it must never reach the server.
    expect(JSON.stringify(sent)).not.toContain(guestId);
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/stats\/guest-conversion$/);
    expect(getGuestId()).toBeNull();
    expect([...store.keys()].filter((k) => k.startsWith('dodsbo-guest'))).toEqual([]);
  });

  it('keeps every piece of guest data when the import fails', async () => {
    const before = JSON.stringify(readGuestData());
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'boom' }), { status: 500 })));

    await expect(migrateGuestData()).rejects.toThrow();
    expect(JSON.stringify(readGuestData())).toBe(before);
    expect(getGuestId()).not.toBeNull();
  });
});

