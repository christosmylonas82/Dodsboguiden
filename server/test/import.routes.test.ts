import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const txProjectCreate = vi.hoisted(() => vi.fn());
const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: prismaMock }));

process.env.TRUST_PROXY_HOPS = '1';
const { app } = await import('../src/app.js');
const { signToken } = await import('../src/lib/jwt.js');

const USER_ID = '00000000-0000-4000-8000-000000000042';
const now = new Date().toISOString();

function guestProject(overrides: Record<string, unknown> = {}) {
  return {
    id: 'local-project',
    slug: 'anna-abc123',
    deceasedName: 'Anna Andersson',
    deceasedDate: null,
    status: 'ACTIVE',
    createdAt: now,
    deletedAt: null,
    hasCompany: false,
    hasCoOwnership: false,
    hasForeignAssets: false,
    hasRentalProperty: false,
    hasDigitalAssets: false,
    tasks: [
      {
        id: 'local-task-1',
        title: 'Meddela familjen',
        description: null,
        moreInfo: null,
        url: null,
        phase: 'Direkt efter dödsfall',
        completed: true,
        completedBy: 'guest',
        completedAt: now,
        status: 'DONE',
        priority: 'NOW',
        timeEstimate: null,
        responsibleRole: null,
        assignedTo: 'guest',
        orderIndex: 0,
        notes: 'ringt alla',
        dueDate: null,
        isCustom: false,
      },
    ],
    contacts: [{ id: 'c1', projectId: 'local-project', name: 'Bo', relation: 'Son', phone: null, email: null, notes: null, createdAt: now }],
    inventory: [],
    transactions: [],
    survivingPensionNotes: [],
    housingBenefitNotes: [],
    activity: [{ id: 'a1', action: 'changed status of "Meddela familjen" to DONE', timestamp: now, taskId: 'local-task-1' }],
    ...overrides,
  };
}

const auth = () => `Bearer ${signToken({ userId: USER_ID, role: 'USER' })}`;
let ip = 0;
const post = (body: unknown) =>
  request(app)
    .post('/api/import/guest')
    .set('Authorization', auth())
    .set('X-Forwarded-For', `203.0.113.${++ip}`)
    .send(body as object);

beforeEach(() => {
  vi.stubEnv('JWT_SECRET', 'test-jwt-secret');
  prismaMock.user.findUnique
    .mockReset()
    .mockImplementation(({ select }: { select: Record<string, boolean> }) =>
      Promise.resolve(select.email ? { email: 'anna@example.se' } : { role: 'USER', deletedAt: null, tokensValidAfter: null }),
    );
  txProjectCreate.mockReset().mockResolvedValue({ id: 'p1', slug: 'anna-andersson-def456' });
  prismaMock.$transaction.mockReset().mockImplementation((fn: (tx: unknown) => unknown) => fn({ project: { create: txProjectCreate } }));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/import/guest', () => {
  it('requires a signed-in user', async () => {
    const res = await request(app).post('/api/import/guest').send({ projects: [guestProject()] });
    expect(res.status).toBe(401);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('imports into the signed-in account inside one transaction', async () => {
    const res = await post({ projects: [guestProject(), guestProject({ deceasedName: 'Bertil' })] });
    expect(res.status).toBe(201);
    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txProjectCreate).toHaveBeenCalledTimes(2);

    const { data } = txProjectCreate.mock.calls[0][0];
    expect(data.ownerId).toBe(USER_ID);
    expect(data.members.create).toEqual({ userId: USER_ID, email: 'anna@example.se', role: 'ADMIN' });
    expect(data.slug).not.toBe('anna-abc123');

    const [task] = data.tasks.create;
    expect(task.assignedTo).toBe(USER_ID);
    expect(task.completedBy).toBe(USER_ID);
    expect(task.id).not.toBe('local-task-1');
    expect(data.activity.create[0].taskId).toBe(task.id);
  });

  it('never trusts client ids or foreign keys', async () => {
    await post({ projects: [guestProject()] });
    const { data } = txProjectCreate.mock.calls[0][0];
    expect(data.contacts.create[0]).not.toHaveProperty('id');
    expect(data.contacts.create[0]).not.toHaveProperty('projectId');
    expect(data).not.toHaveProperty('id');
  });

  it('drops assignments to anyone but the guest', async () => {
    const project = guestProject();
    project.tasks[0].assignedTo = '11111111-1111-4111-8111-111111111111';
    await post({ projects: [project] });
    expect(txProjectCreate.mock.calls[0][0].data.tasks.create[0].assignedTo).toBeNull();
  });

  it('rejects invalid or oversized payloads before touching the database', async () => {
    expect((await post({ projects: [] })).status).toBe(400);
    expect((await post({ projects: [guestProject({ deceasedName: '' })] })).status).toBe(400);
    expect((await post({ projects: Array.from({ length: 21 }, () => guestProject()) })).status).toBe(400);
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('fails as a whole when the transaction fails, so nothing is half-imported', async () => {
    prismaMock.$transaction.mockRejectedValue(new Error('db down'));
    const res = await post({ projects: [guestProject()] });
    expect(res.status).toBe(500);
  });
});
