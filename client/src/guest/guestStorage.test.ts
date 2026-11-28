import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJson, readString, removeKey, writeJson, writeString } from './guestStorage';

function stubStorage(storage: Partial<Storage>) {
  vi.stubGlobal('window', { localStorage: storage });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('guestStorage', () => {
  it('reads nothing instead of throwing when getItem throws', () => {
    stubStorage({
      getItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(readJson('k')).toBeNull();
    expect(readString('k')).toBeNull();
  });

  it('reports failure instead of throwing when the quota is exceeded', () => {
    stubStorage({
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    expect(writeJson('k', { a: 1 })).toBe(false);
    expect(writeString('k', 'v')).toBe(false);
  });

  it('survives removeItem throwing', () => {
    stubStorage({
      removeItem: () => {
        throw new Error('boom');
      },
    });
    expect(() => removeKey('k')).not.toThrow();
  });

  it('survives localStorage itself being inaccessible (site data blocked)', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(readJson('k')).toBeNull();
    expect(writeJson('k', 1)).toBe(false);
    expect(() => removeKey('k')).not.toThrow();
  });

  it('returns null for corrupt JSON', () => {
    stubStorage({ getItem: () => '{not json' });
    expect(readJson('k')).toBeNull();
  });

  it('round-trips values when storage works', () => {
    const store = new Map<string, string>();
    stubStorage({
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    });
    expect(writeJson('k', { a: [1, 2] })).toBe(true);
    expect(readJson('k')).toEqual({ a: [1, 2] });
    removeKey('k');
    expect(readJson('k')).toBeNull();
  });
});
