import { hasGuestSession } from '../guest/guestSession';
import { isServerPathInGuestMode } from '../guest/guestRouting';

const TOKEN_KEY = 'dodsboguiden_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Guest mode = a local guest session and no signed-in account; a real login always wins. */
export function isGuestModeActive(): boolean {
  return !getToken() && hasGuestSession();
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  if (isGuestModeActive() && !isServerPathInGuestMode(path)) {
    // Loaded on demand so signed-in users never download the guest adapter
    // (and the checklist template bundled with it).
    const { handleGuestRequest } = await import('../guest/localApi');
    return handleGuestRequest<T>(path, options);
  }

  const token = getToken();
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });

  if (res.status === 204) {
    return undefined as T;
  }

  const data = await res.json().catch(() => undefined);

  if (!res.ok) {
    throw new ApiError(res.status, data?.error ?? 'Something went wrong');
  }

  return data as T;
}
