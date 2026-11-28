import { Router } from 'express';
import { recordGuestConversion, recordGuestSession } from '../controllers/stats.controller.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

const ONE_HOUR_MS = 60 * 60 * 1000;

const guestSessionRateLimit = rateLimit('guest-session', {
  windowMs: ONE_HOUR_MS,
  max: 10,
  message: (minutes) => `Too many attempts. Try again in ${minutes} minutes`,
});

const guestConversionRateLimit = rateLimit('guest-conversion', {
  windowMs: ONE_HOUR_MS,
  max: 10,
  message: (minutes) => `Too many attempts. Try again in ${minutes} minutes`,
});

router.post('/guest-session', guestSessionRateLimit, asyncHandler(recordGuestSession));
// A conversion only means something once the guest actually has an account,
// so it requires a signed-in user — but nothing about that user is stored.
router.post('/guest-conversion', requireAuth, guestConversionRateLimit, asyncHandler(recordGuestConversion));

export default router;
