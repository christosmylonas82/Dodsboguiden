import { useCallback, useState } from 'react';

// Cloudflare Turnstile, invisible: the widget only shows itself if Cloudflare
// wants the visitor to interact, otherwise it hands back a token silently.
// Every call renders a fresh widget and removes it afterwards, so each token
// is used exactly once.

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
const TOKEN_TIMEOUT_MS = 60_000;

export type TurnstileAction = 'guest_session' | 'guest_conversion';

/** False when the build has no site key: guest mode must then stay closed. */
export function isTurnstileConfigured(): boolean {
  return Boolean(SITE_KEY);
}

export type TurnstileErrorKind = 'not-configured' | 'script-blocked' | 'challenge-failed';

export class TurnstileError extends Error {
  kind: TurnstileErrorKind;

  constructor(kind: TurnstileErrorKind) {
    super(kind);
    this.kind = kind;
  }
}

interface TurnstileApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadScript(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new TurnstileError('script-blocked')));
    script.onerror = () => reject(new TurnstileError('script-blocked'));
    document.head.appendChild(script);
  }).catch((err) => {
    // Let a later attempt retry the download (e.g. after the user allows it in their blocker).
    scriptPromise = null;
    document.querySelector(`script[src="${SCRIPT_URL}"]`)?.remove();
    throw err;
  });
  return scriptPromise;
}

/** Runs Turnstile once and resolves with a single-use token. Never falls back to "no check". */
export async function getTurnstileToken(action: TurnstileAction): Promise<string> {
  if (!SITE_KEY) throw new TurnstileError('not-configured');
  const turnstile = await loadScript();

  const container = document.createElement('div');
  container.className = 'fixed bottom-4 left-1/2 z-[70] -translate-x-1/2';
  document.body.appendChild(container);

  let widgetId: string | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new TurnstileError('challenge-failed')), TOKEN_TIMEOUT_MS);
      const fail = () => {
        clearTimeout(timer);
        reject(new TurnstileError('challenge-failed'));
      };
      widgetId = turnstile.render(container, {
        sitekey: SITE_KEY,
        action,
        appearance: 'interaction-only',
        'refresh-expired': 'never',
        callback: (token: string) => {
          clearTimeout(timer);
          resolve(token);
        },
        'error-callback': fail,
        'expired-callback': fail,
        'timeout-callback': fail,
      });
    });
  } finally {
    if (widgetId) {
      try {
        turnstile.remove(widgetId);
      } catch {
        // Widget already gone.
      }
    }
    container.remove();
  }
}

export function turnstileErrorMessage(err: unknown): string {
  if (err instanceof TurnstileError && err.kind === 'script-blocked') {
    return 'Säkerhetskontrollen kunde inte laddas. Den kan blockeras av en annonsblockerare eller ett nätverksfilter. Tillåt challenges.cloudflare.com och försök igen.';
  }
  if (err instanceof TurnstileError && err.kind === 'not-configured') {
    return 'Gästläget är inte tillgängligt just nu. Försök igen senare eller skapa ett konto.';
  }
  return 'Vi kunde inte starta gästläget just nu. Försök igen om en stund.';
}

/** React wrapper: tracks a pending check so buttons can show progress. */
export function useTurnstile() {
  const [pending, setPending] = useState(false);
  const run = useCallback(async (action: TurnstileAction) => {
    setPending(true);
    try {
      return await getTurnstileToken(action);
    } finally {
      setPending(false);
    }
  }, []);
  return { getToken: run, pending };
}
