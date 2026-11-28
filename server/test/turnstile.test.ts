import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyTurnstile } from '../src/lib/turnstile.js';

function mockSiteverify(body: unknown, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('verifyTurnstile', () => {
  beforeEach(() => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns true for a token Cloudflare accepts', async () => {
    const fetchMock = mockSiteverify({ success: true });
    await expect(verifyTurnstile('good-token', '203.0.113.7')).resolves.toBe(true);

    const sent = fetchMock.mock.calls[0][1].body as URLSearchParams;
    expect(sent.get('secret')).toBe('test-secret');
    expect(sent.get('response')).toBe('good-token');
    expect(sent.get('remoteip')).toBe('203.0.113.7');
  });

  it('returns false for an invalid token', async () => {
    mockSiteverify({ success: false, 'error-codes': ['invalid-input-response'] });
    await expect(verifyTurnstile('bad-token')).resolves.toBe(false);
  });

  it('returns false on a network error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(verifyTurnstile('token')).resolves.toBe(false);
  });

  it('returns false on timeout', async () => {
    const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout));
    await expect(verifyTurnstile('token')).resolves.toBe(false);
  });

  it('passes an abort signal so a hanging Cloudflare call cannot block forever', async () => {
    const fetchMock = mockSiteverify({ success: true });
    await verifyTurnstile('token');
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('returns false on a non-2xx response', async () => {
    mockSiteverify({ success: true }, 500);
    await expect(verifyTurnstile('token')).resolves.toBe(false);
  });

  it('returns false for an empty token without calling Cloudflare', async () => {
    const fetchMock = mockSiteverify({ success: true });
    await expect(verifyTurnstile('')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed when the secret is not configured', async () => {
    vi.stubEnv('TURNSTILE_SECRET_KEY', '');
    const fetchMock = mockSiteverify({ success: true });
    await expect(verifyTurnstile('token')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a valid token minted for a different action', async () => {
    mockSiteverify({ success: true, action: 'guest_session' });
    await expect(verifyTurnstile('token', undefined, 'guest_conversion')).resolves.toBe(false);
  });

  it('accepts a response without an action (Cloudflare testing keys report none)', async () => {
    mockSiteverify({ success: true, metadata: { result_with_testing_key: true } });
    await expect(verifyTurnstile('token', undefined, 'guest_session')).resolves.toBe(true);
  });

  it('never logs the token or the IP', async () => {
    mockSiteverify({ success: false, 'error-codes': ['invalid-input-response'] });
    await verifyTurnstile('secret-token-value', '198.51.100.23');
    const logged = [console.log, console.warn, console.error]
      .flatMap((fn) => (fn as unknown as { mock: { calls: unknown[][] } }).mock.calls)
      .flat()
      .join(' ');
    expect(logged).not.toContain('secret-token-value');
    expect(logged).not.toContain('198.51.100.23');
  });
});
