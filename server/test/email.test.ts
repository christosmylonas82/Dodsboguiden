import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { send } from '../src/lib/email.js';

const TO = 'recipient@example.com';
const LINK = 'https://www.dodsboguiden.nu/verify?token=secret-token-123';

function sendSample(replyTo?: string) {
  return send(TO, 'Verifiera din e-post', `<a href="${LINK}">x</a>`, `Länk: ${LINK}`, replyTo);
}

/** Everything written to the console during the test, as one string. */
function allLogged(): string {
  const spies = [console.log, console.warn, console.error] as unknown as Array<{ mock: { calls: unknown[][] } }>;
  return spies.flatMap((spy) => spy.mock.calls.flat()).map(String).join('\n');
}

function expectNothingSensitiveLogged() {
  const logged = allLogged();
  expect(logged).not.toContain(TO);
  expect(logged).not.toContain('secret-token-123');
  expect(logged).not.toContain('Verifiera');
}

describe('send (Brevo)', () => {
  beforeEach(() => {
    vi.stubEnv('BREVO_API_KEY', 'xkeysib-test');
    vi.stubEnv('EMAIL_FROM_ADDRESS', '');
    vi.stubEnv('EMAIL_FROM_NAME', '');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('posts the email to Brevo and returns true when it is accepted', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ messageId: '<id>' }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendSample('sender@example.com')).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.method).toBe('POST');
    expect(init.headers['api-key']).toBe('xkeysib-test');
    const body = JSON.parse(init.body);
    expect(body.sender).toEqual({ email: 'noreply@dodsboguiden.nu', name: 'DödsboGuiden' });
    expect(body.to).toEqual([{ email: TO }]);
    expect(body.replyTo).toEqual({ email: 'sender@example.com' });
    expect(body.subject).toBe('Verifiera din e-post');
    expect(body.htmlContent).toContain(LINK);
    expect(body.textContent).toContain(LINK);
    expectNothingSensitiveLogged();
  });

  it('omits replyTo when none is given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    await sendSample();

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).not.toHaveProperty('replyTo');
  });

  it('returns false on a 4xx and logs only the status and error code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ code: 'invalid_parameter', message: `email ${TO} is not valid` }), {
          status: 400,
        }),
      ),
    );

    await expect(sendSample()).resolves.toBe(false);

    expect(allLogged()).toContain('HTTP 400 (invalid_parameter)');
    expectNothingSensitiveLogged();
  });

  it('returns false on a network error without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(`fetch failed for ${TO}`)));

    await expect(sendSample()).resolves.toBe(false);

    expect(allLogged()).toContain('Could not reach Brevo: TypeError');
    expectNothingSensitiveLogged();
  });

  it('does not call Brevo without an API key, and logs nothing sensitive', async () => {
    vi.stubEnv('BREVO_API_KEY', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(sendSample()).resolves.toBe(true);

    expect(fetchMock).not.toHaveBeenCalled();
    expectNothingSensitiveLogged();
  });
});
