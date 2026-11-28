import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiFetch, ApiError } from '../lib/api';
import type { Contact, ProjectDetail, ProjectSummary, Task } from '../lib/types';
import { createGuestSession, readGuestData } from './guestSession';
import { isServerPathInGuestMode } from './guestRouting';
import { handleGuestRequest } from './localApi';

let store: Map<string, string>;
let failWrites = false;

beforeEach(() => {
  store = new Map();
  failWrites = false;
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (failWrites) throw new DOMException('full', 'QuotaExceededError');
        store.set(k, v);
      },
      removeItem: (k: string) => void store.delete(k),
    },
  });
  vi.stubGlobal('localStorage', (window as unknown as { localStorage: Storage }).localStorage);
  createGuestSession();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const post = <T>(path: string, body: unknown) =>
  handleGuestRequest<T>(path, { method: 'POST', body: JSON.stringify(body) });

describe('local guest API', () => {
  it('creates a project with the real checklist template', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Erik Andersson', hasCompany: true });
    expect(project.slug).toMatch(/^erik-andersson-[0-9a-f]{6}$/);
    expect(project.tasks.length).toBeGreaterThan(20);
    expect(project.members).toHaveLength(1);

    const detail = await handleGuestRequest<ProjectDetail>(`/projects/${project.slug}`);
    expect(detail.id).toBe(project.id);
  });

  it('completes a task, updates progress and logs activity', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Anna' });
    const task = project.tasks[0];
    const updated = await handleGuestRequest<Task>(`/projects/${project.id}/tasks/${task.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'DONE' }),
    });
    expect(updated.completed).toBe(true);

    const [summary] = await handleGuestRequest<ProjectSummary[]>('/projects');
    expect(summary.progress).toBeGreaterThan(0);
    const activity = await handleGuestRequest<{ action: string }[]>(`/projects/${project.id}/activity`);
    expect(activity[0].action).toContain('DONE');
  });

  it('persists across reloads (reads straight from storage)', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Anna' });
    await post<Contact>(`/projects/${project.id}/contacts`, { name: 'Bo', relation: 'Son' });
    expect(readGuestData()?.projects[0].contacts[0].name).toBe('Bo');
  });

  it('validates like the server does', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Anna' });
    await expect(post(`/projects/${project.id}/contacts`, { relation: 'Son' })).rejects.toMatchObject({ status: 400 });
    await expect(
      post(`/projects/${project.id}/transactions`, { type: 'COST', category: 'JURIDIK', description: 'x', amount: -5 }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refuses document upload and invitations with an account prompt', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Anna' });
    await expect(post(`/projects/${project.id}/documents`, {})).rejects.toMatchObject({ status: 403 });
    await expect(post(`/projects/${project.id}/invite`, { email: 'a@b.se' })).rejects.toMatchObject({ status: 403 });
    await expect(handleGuestRequest(`/projects/${project.id}/documents`)).resolves.toEqual([]);
  });

  it('reports a full storage as an error and keeps the previous data', async () => {
    const project = await post<ProjectDetail>('/projects', { deceasedName: 'Anna' });
    failWrites = true;
    const err: unknown = await post(`/projects/${project.id}/contacts`, { name: 'Bo', relation: 'Son' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(507);
    expect(readGuestData()?.projects[0].contacts).toHaveLength(0);
  });
});

describe('guest routing', () => {
  it('sends only sign-in, public forms and guest stats to the server', () => {
    expect(isServerPathInGuestMode('/auth/login')).toBe(true);
    expect(isServerPathInGuestMode('/stats/guest-session')).toBe(true);
    expect(isServerPathInGuestMode('/projects')).toBe(false);
    expect(isServerPathInGuestMode('/auth/me')).toBe(false);
    expect(isServerPathInGuestMode('/some/new/endpoint')).toBe(false);
  });

  it('never hits the network for data calls in guest mode', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    await apiFetch('/projects', { method: 'POST', body: JSON.stringify({ deceasedName: 'Anna' }) });
    await apiFetch('/projects');
    expect(fetchMock).not.toHaveBeenCalled();

    await apiFetch('/stats/guest-session', { method: 'POST', body: '{}' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
