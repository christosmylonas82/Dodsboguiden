import type { Request, Response } from 'express';
import { z } from 'zod';
import type { GuestEventType } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { HttpError } from '../middleware/errorHandler.js';
import { verifyTurnstile } from '../lib/turnstile.js';

const turnstileSchema = z.object({
  turnstileToken: z.string().max(4096).optional(),
});

// Turnstile actions set by the client widget; checked so a token from one
// flow can't be spent on the other.
const ACTIONS: Record<GuestEventType, string> = {
  SESSION_START: 'guest_session',
  CONVERSION: 'guest_conversion',
};

async function recordVerifiedGuestEvent(req: Request, res: Response, eventType: GuestEventType) {
  const parsed = turnstileSchema.safeParse(req.body ?? {});
  const token = parsed.success ? parsed.data.turnstileToken : undefined;

  const human = token ? await verifyTurnstile(token, req.ip, ACTIONS[eventType]) : false;
  if (!human) {
    throw new HttpError(403, 'Verification failed');
  }

  await prisma.guestStat.create({ data: { eventType } });
  res.status(201).json({ ok: true });
}

export function recordGuestSession(req: Request, res: Response) {
  return recordVerifiedGuestEvent(req, res, 'SESSION_START');
}

export function recordGuestConversion(req: Request, res: Response) {
  return recordVerifiedGuestEvent(req, res, 'CONVERSION');
}
