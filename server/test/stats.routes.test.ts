import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const prismaMock = vi.hoisted(() => ({
  guestStat: { create: vi.fn() },
  user: { findUnique: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: prismaMock }));

// app.ts reads this at import time; one trusted hop lets each test pick its own client IP.
process.env.TRUST_PROXY_HOPS = '1';

const { app } = await import('../src/app.js');
const { signToken } = await import('../src/lib/jwt.js');

/** Cloudflare siteverify stand-in: accepts only "valid-<action>" tokens for the matching action. */
function mockCloudflare() {
  const fetchMock = vi.fn(async (_url: string, init: { body: URLSearchParams }) => {
    const token = init.body.get('response') ?? '';
    const match = /^valid-(.+)$/.exec(token);
    const body = match
      ? { success: true, action: match[1] }
      : { success: false, 'error-codes': ['invalid-input-response'] };
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

let ipCounter = 0;
/** Each test gets its own client IP so the per-IP rate limiter doesn't leak between tests. */
function freshIp() {
  ipCounter += 1;
  return `198.51.100.${ipCounter}`;
}

beforeEach(() => {
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'test-secret');
  vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
  prismaMock.guestStat.create.mockReset().mockResolvedValue({});
  prismaMock.user.findUnique.mockReset().mockResolvedValue({ role: 'USER', deletedAt: null, tokensValidAfter: null });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/stats/guest-session', () => {
  it('returns 403 and records nothing without a token', async () => {
    const fetchMock = mockCloudflare();
    const res = await request(app).post('/api/stats/guest-session').set('X-Forwarded-For', freshIp()).send({});
    expect(res.status).toBe(403);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns 403 and records nothing for an invalid token', async () => {
    mockCloudflare();
    const res = await request(app).post('/api/stats/guest-session').set('X-Forwarded-For', freshIp()).send({ turnstileToken: 'forged' });
    expect(res.status).toBe(403);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
  });

  it('returns 201 and records a SESSION_START for a valid token', async () => {
    mockCloudflare();
    const res = await request(app).post('/api/stats/guest-session').set('X-Forwarded-For', freshIp()).send({ turnstileToken: 'valid-guest_session' });
    expect(res.status).toBe(201);
    expect(prismaMock.guestStat.create).toHaveBeenCalledWith({ data: { eventType: 'SESSION_START' } });
  });

  it('rejects a conversion token replayed as a session', async () => {
    mockCloudflare();
    const res = await request(app).post('/api/stats/guest-session').set('X-Forwarded-For', freshIp()).send({ turnstileToken: 'valid-guest_conversion' });
    expect(res.status).toBe(403);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
  });

  it('stores no identifier of any kind with the event', async () => {
    mockCloudflare();
    await request(app).post('/api/stats/guest-session').set('X-Forwarded-For', freshIp()).send({ turnstileToken: 'valid-guest_session', guestId: 'abc' });
    const [{ data }] = prismaMock.guestStat.create.mock.calls[0];
    expect(Object.keys(data)).toEqual(['eventType']);
  });

  it('rate-limits to 10 sessions per IP per hour', async () => {
    mockCloudflare();
    const ip = freshIp();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await request(app)
        .post('/api/stats/guest-session')
        .set('X-Forwarded-For', ip)
        .send({ turnstileToken: 'valid-guest_session' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(prismaMock.guestStat.create).toHaveBeenCalledTimes(10);
  });
});

describe('POST /api/stats/guest-conversion', () => {
  const auth = () => `Bearer ${signToken({ userId: '00000000-0000-4000-8000-000000000001', role: 'USER' })}`;

  it('requires a signed-in user', async () => {
    mockCloudflare();
    const res = await request(app).post('/api/stats/guest-conversion').send({ turnstileToken: 'valid-guest_conversion' });
    expect(res.status).toBe(401);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
  });

  it('returns 403 and records nothing without a token', async () => {
    mockCloudflare();
    const res = await request(app).post('/api/stats/guest-conversion').set('Authorization', auth()).send({});
    expect(res.status).toBe(403);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
  });

  it('returns 403 and records nothing for an invalid token', async () => {
    mockCloudflare();
    const res = await request(app)
      .post('/api/stats/guest-conversion')
      .set('Authorization', auth())
      .send({ turnstileToken: 'forged' });
    expect(res.status).toBe(403);
    expect(prismaMock.guestStat.create).not.toHaveBeenCalled();
  });

  it('records a CONVERSION only for a valid token', async () => {
    mockCloudflare();
    const res = await request(app)
      .post('/api/stats/guest-conversion')
      .set('Authorization', auth())
      .send({ turnstileToken: 'valid-guest_conversion' });
    expect(res.status).toBe(201);
    expect(prismaMock.guestStat.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.guestStat.create).toHaveBeenCalledWith({ data: { eventType: 'CONVERSION' } });
  });
});

describe('logging', () => {
  it('never writes the client IP or the token to the logs', async () => {
    mockCloudflare();
    const ip = freshIp();
    for (let i = 0; i < 11; i++) {
      await request(app)
        .post('/api/stats/guest-session')
        .set('X-Forwarded-For', ip)
        .send({ turnstileToken: 'valid-guest_session' });
    }
    const logged = [console.log, console.warn, console.error]
      .flatMap((fn) => (fn as unknown as { mock: { calls: unknown[][] } }).mock.calls)
      .flat()
      .join(' ');
    expect(logged).not.toContain(ip);
    expect(logged).not.toContain('valid-guest_session');
  });
});
