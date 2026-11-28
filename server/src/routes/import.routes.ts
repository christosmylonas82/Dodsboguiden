import { Router } from 'express';
import { importGuestData } from '../controllers/import.controller.js';
import { asyncHandler } from '../lib/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

// One import per conversion is the normal case; the limit only stops
// someone using the endpoint to push large payloads in bulk.
const importRateLimit = rateLimit('guest-import', {
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: (minutes) => `Too many imports. Try again in ${minutes} minutes`,
});

router.post('/guest', requireAuth, importRateLimit, asyncHandler(importGuestData));

export default router;
