const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5000;

interface SiteverifyResponse {
  success?: boolean;
  action?: string;
  'error-codes'?: string[];
}

/**
 * Verifies a Cloudflare Turnstile token. Fails closed: a missing secret, a
 * network error, a timeout or a malformed response all count as "not a
 * human". Only the outcome is logged — never the token or the IP.
 *
 * `expectedAction` binds the token to the widget that produced it, so a token
 * minted for starting a guest session can't be replayed as a conversion.
 */
export async function verifyTurnstile(token: string, ip?: string, expectedAction?: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    console.error('[turnstile] TURNSTILE_SECRET_KEY is not set, rejecting');
    return false;
  }
  if (!token) {
    console.warn('[turnstile] success=false error-codes=missing-input-response');
    return false;
  }

  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);

  try {
    const res = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.warn(`[turnstile] success=false error-codes=http-${res.status}`);
      return false;
    }

    const data = (await res.json()) as SiteverifyResponse;
    // Real tokens echo the action the widget was rendered with; Cloudflare's
    // testing keys return none, so only a reported, different action fails.
    const actionMatches = !expectedAction || !data.action || data.action === expectedAction;
    const success = data.success === true && actionMatches;
    const errorCodes = [...(data['error-codes'] ?? []), ...(data.success && !actionMatches ? ['action-mismatch'] : [])];
    console.log(`[turnstile] success=${success} error-codes=${errorCodes.join(',') || 'none'}`);
    return success;
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network-error';
    console.warn(`[turnstile] success=false error-codes=${reason}`);
    return false;
  }
}
