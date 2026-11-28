import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { User } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { hashPassword, verifyPassword, validatePassword } from '../lib/password.js';
import { signToken } from '../lib/jwt.js';
import { HttpError } from '../middleware/errorHandler.js';
import { usePasswordResetToken } from '../lib/passwordReset.js';
import { createEmailVerificationToken, useEmailVerificationToken } from '../lib/emailVerification.js';
import { sendVerificationEmail, sendWelcomeEmail } from '../lib/email.js';
import { logAuthEvent } from '../lib/authEvent.js';
import { CURRENT_ONBOARDING_VERSION } from '../lib/onboarding.js';
import { getPrimaryClientOrigin } from '../lib/clientOrigin.js';
import { verifyGoogleIdToken } from '../lib/googleAuth.js';
import { verifyFacebookAccessToken } from '../lib/facebookAuth.js';
import { isPlaceholderEmail, makePlaceholderEmail } from '../lib/placeholderEmail.js';

/**
 * Link pending project memberships/invites addressed to `email` to this user.
 * Only call this once the user has *proven* they own the address (verified
 * link, or a verified Google identity) — otherwise anyone could register or
 * change their email to a relative's address and inherit access to that
 * estate's documents and finances.
 */
async function claimPendingAccessForEmail(userId: string, email: string) {
  await prisma.projectMember.updateMany({
    where: { email, userId: null },
    data: { userId },
  });
  await prisma.invitation.updateMany({
    where: { invitedEmail: email, invitedUserId: null },
    data: { invitedUserId: userId },
  });
}

function toUserResponse(user: User) {
  return {
    id: user.id,
    email: user.email,
    emailIsPlaceholder: isPlaceholderEmail(user.email),
    emailEditable: !user.googleId,
    name: user.name,
    role: user.role,
    hasSeenTipsOnboarding: user.hasSeenTipsOnboarding,
    onboardingVersionSeen: user.onboardingVersionSeen,
    currentOnboardingVersion: CURRENT_ONBOARDING_VERSION,
    profileImageUrl: user.profileImageUrl,
    profilePicture: user.profilePicture,
    hasPassword: user.hasPassword,
    createdAt: user.createdAt,
  };
}

const registerSchema = z.object({
  email: z.string().email(),
  name: z.string().min(1),
  password: z.string(),
  gdprConsent: z.literal(true, {
    message: 'GDPR consent is required to register',
  }),
});

export async function register(req: Request, res: Response) {
  const body = registerSchema.parse(req.body);
  console.log(`[register] Registration started for ${body.email}`);

  const passwordError = validatePassword(body.password);
  if (passwordError) {
    throw new HttpError(400, passwordError);
  }

  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing) {
    throw new HttpError(409, 'An account with this email already exists');
  }

  const user = await prisma.user.create({
    data: {
      email: body.email,
      name: body.name,
      passwordHash: await hashPassword(body.password),
      gdprConsent: true,
      consentDate: new Date(),
    },
  });

  const verificationToken = await createEmailVerificationToken(user.id);
  const verifyLink = `${process.env.API_BASE_URL ?? 'http://localhost:4000'}/api/auth/verify?token=${verificationToken}`;

  console.log(`[register] Verify link: ${verifyLink}`);
  console.log(`[register] Sending verification email to ${user.email}`);
  sendVerificationEmail(user.email, user.name, verifyLink)
    .then((sent) => {
      if (sent) {
        console.log(`[register] Email sent successfully to ${user.email}`);
      } else {
        console.error(`[register] Email send failed: sendVerificationEmail returned false for ${user.email}`);
      }
    })
    .catch((err) => console.error(`[register] Email send failed: ${err instanceof Error ? err.message : err}`));

  res.status(201).json({
    message: 'Verifiera din email innan du loggar in',
    user: toUserResponse(user),
  });
}

export async function verifyEmail(req: Request, res: Response) {
  const clientOrigin = getPrimaryClientOrigin();
  const token = typeof req.query.token === 'string' ? req.query.token : null;
  console.log(`[verify] Verification started, token present: ${Boolean(token)}`);

  if (!token) {
    console.error('[verify] Email send failed: no token provided in request');
    return res.redirect(`${clientOrigin}/login?emailVerified=0`);
  }

  const verification = await useEmailVerificationToken(token);
  if (!verification) {
    console.error(`[verify] Email send failed: token invalid, expired, or already used`);
    return res.redirect(`${clientOrigin}/login?emailVerified=0`);
  }

  const user = await prisma.user.update({
    where: { id: verification.userId },
    data: { emailVerifiedAt: new Date() },
  });

  // Link any pending project invites sent to this email before they registered.
  await claimPendingAccessForEmail(user.id, user.email);

  console.log(`[verify] Sending welcome email to ${user.email}`);
  sendWelcomeEmail(user.email, user.name)
    .then((sent) => {
      if (sent) {
        console.log(`[verify] Email sent successfully to ${user.email}`);
      } else {
        console.error(`[verify] Email send failed: sendWelcomeEmail returned false for ${user.email}`);
      }
    })
    .catch((err) => console.error(`[verify] Email send failed: ${err instanceof Error ? err.message : err}`));

  res.redirect(`${clientOrigin}/login?emailVerified=1`);
}

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string(),
});

const ACCOUNT_LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_LOCKOUT_MAX_FAILURES = 10;

/**
 * The per-IP limiter on /login can't stop a password-guessing run spread over
 * many IPs against one account, so failures are also counted per email. Counted
 * for unknown emails too, so the 429 doesn't reveal whether an account exists.
 */
async function assertAccountNotLocked(email: string) {
  const since = new Date(Date.now() - ACCOUNT_LOCKOUT_WINDOW_MS);
  const lastSuccess = await prisma.authEvent.findFirst({
    where: { email, action: 'login_success', timestamp: { gte: since } },
    orderBy: { timestamp: 'desc' },
    select: { timestamp: true },
  });
  const failures = await prisma.authEvent.count({
    where: { email, action: 'login_failed', timestamp: { gte: lastSuccess?.timestamp ?? since } },
  });
  if (failures >= ACCOUNT_LOCKOUT_MAX_FAILURES) {
    throw new HttpError(429, 'Too many failed login attempts for this account. Try again in 15 minutes');
  }
}

export async function login(req: Request, res: Response) {
  const body = loginSchema.parse(req.body);
  await assertAccountNotLocked(body.email);

  const user = await prisma.user.findUnique({ where: { email: body.email } });
  if (!user || user.deletedAt) {
    await logAuthEvent({ email: body.email, action: 'login_failed' });
    throw new HttpError(401, 'Invalid email or password');
  }

  const valid = await verifyPassword(body.password, user.passwordHash);
  if (!valid) {
    await logAuthEvent({ userId: user.id, email: user.email, action: 'login_failed' });
    throw new HttpError(401, 'Invalid email or password');
  }

  if (!user.emailVerifiedAt) {
    await logAuthEvent({ userId: user.id, email: user.email, action: 'login_failed' });
    throw new HttpError(401, 'Email not verified. Check your inbox.');
  }

  await logAuthEvent({ userId: user.id, email: user.email, action: 'login_success' });

  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: toUserResponse(user) });
}

const googleCallbackSchema = z.object({
  idToken: z.string().min(1),
});

export async function googleCallback(req: Request, res: Response) {
  const body = googleCallbackSchema.parse(req.body);

  let profile;
  try {
    profile = await verifyGoogleIdToken(body.idToken);
  } catch (err) {
    console.error(`[googleCallback] Token verification failed: ${err instanceof Error ? err.message : err}`);
    throw new HttpError(401, 'Could not verify Google sign-in');
  }

  // Google ID tokens can carry an address the Google account never proved it
  // owns (e.g. a non-Gmail address added to a Google account). Linking or
  // creating accounts by such an address would let anyone sign in as its owner.
  if (!profile.emailVerified) {
    throw new HttpError(401, 'Your Google account email is not verified');
  }

  let user = await prisma.user.findUnique({ where: { googleId: profile.sub } });

  if (!user) {
    const existingByEmail = await prisma.user.findUnique({ where: { email: profile.email } });
    if (existingByEmail) {
      if (existingByEmail.deletedAt) {
        throw new HttpError(401, 'This account has been deleted');
      }
      // An unverified password account with this email may have been
      // pre-registered by someone else, waiting for the real owner to verify
      // it for them. Google just proved who owns the address, so drop any
      // password set before that proof rather than handing it a verified account.
      const wasUnverified = !existingByEmail.emailVerifiedAt;
      user = await prisma.user.update({
        where: { id: existingByEmail.id },
        data: {
          googleId: profile.sub,
          profilePicture: profile.picture,
          emailVerifiedAt: existingByEmail.emailVerifiedAt ?? new Date(),
          ...(wasUnverified && {
            passwordHash: await hashPassword(crypto.randomUUID() + crypto.randomUUID()),
            hasPassword: false,
            tokensValidAfter: new Date(),
          }),
        },
      });
      if (wasUnverified) {
        await claimPendingAccessForEmail(user.id, user.email);
      }
    } else {
      const randomPassword = crypto.randomUUID() + crypto.randomUUID();
      user = await prisma.user.create({
        data: {
          email: profile.email,
          name: profile.name,
          passwordHash: await hashPassword(randomPassword),
          hasPassword: false,
          gdprConsent: true,
          consentDate: new Date(),
          emailVerifiedAt: new Date(),
          googleId: profile.sub,
          profilePicture: profile.picture,
        },
      });

      await claimPendingAccessForEmail(user.id, profile.email);
    }
  } else if (user.deletedAt) {
    throw new HttpError(401, 'This account has been deleted');
  }

  await logAuthEvent({ userId: user.id, email: user.email, action: 'login_success' });

  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: toUserResponse(user) });
}

const facebookCallbackSchema = z.object({
  accessToken: z.string().min(1),
});

export async function facebookCallback(req: Request, res: Response) {
  const body = facebookCallbackSchema.parse(req.body);

  let profile;
  try {
    profile = await verifyFacebookAccessToken(body.accessToken);
  } catch (err) {
    console.error(`[facebookCallback] Token verification failed: ${err instanceof Error ? err.message : err}`);
    throw new HttpError(401, 'Could not verify Facebook sign-in');
  }

  let user = await prisma.user.findUnique({ where: { facebookId: profile.id } });

  if (!user) {
    // Facebook Login no longer requests the email permission, so profile.email is
    // normally null — only try to link an existing password account by email in the
    // rare case a future scope change does return one.
    const existingByEmail = profile.email ? await prisma.user.findUnique({ where: { email: profile.email } }) : null;
    if (existingByEmail) {
      if (existingByEmail.deletedAt) {
        throw new HttpError(401, 'This account has been deleted');
      }
      user = await prisma.user.update({
        where: { id: existingByEmail.id },
        data: {
          facebookId: profile.id,
          profilePicture: profile.picture,
          emailVerifiedAt: existingByEmail.emailVerifiedAt ?? new Date(),
        },
      });
    } else {
      const randomPassword = crypto.randomUUID() + crypto.randomUUID();
      const email = profile.email ?? makePlaceholderEmail('fb', profile.id);
      user = await prisma.user.create({
        data: {
          email,
          name: profile.name,
          passwordHash: await hashPassword(randomPassword),
          hasPassword: false,
          gdprConsent: true,
          consentDate: new Date(),
          emailVerifiedAt: profile.email ? new Date() : null,
          facebookId: profile.id,
          profilePicture: profile.picture,
        },
      });

      // Only match pending invites/memberships when we have a real email — a
      // placeholder address must never be treated as if the user provided it.
      if (profile.email) {
        await claimPendingAccessForEmail(user.id, profile.email);
      }
    }
  } else if (user.deletedAt) {
    throw new HttpError(401, 'This account has been deleted');
  }

  await logAuthEvent({ userId: user.id, email: user.email, action: 'login_success' });

  const token = signToken({ userId: user.id, role: user.role });
  res.json({ token, user: toUserResponse(user), emailRequired: isPlaceholderEmail(user.email) });
}

const setEmailSchema = z.object({
  email: z.string().email(),
});

export async function setEmail(req: Request, res: Response) {
  const body = setEmailSchema.parse(req.body);
  const userId = req.user!.userId;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'User not found');
  }
  if (user.googleId) {
    throw new HttpError(400, 'E-postadressen är kopplad till ditt Google-konto och kan inte ändras här.');
  }
  if (!isPlaceholderEmail(user.email)) {
    throw new HttpError(400, 'E-postadressen är redan satt. Byt den istället under Inställningar.');
  }

  const existing = await prisma.user.findUnique({ where: { email: body.email } });
  if (existing && existing.id !== userId) {
    throw new HttpError(409, 'Den här e-postadressen används redan av ett annat konto');
  }

  const verificationToken = await createEmailVerificationToken(userId);
  const verifyLink = `${process.env.API_BASE_URL ?? 'http://localhost:4000'}/api/auth/verify?token=${verificationToken}`;

  const updated = await prisma.user.update({
    where: { id: userId },
    data: { email: body.email, emailVerifiedAt: null },
  });

  sendVerificationEmail(updated.email, updated.name, verifyLink).catch((err) =>
    console.error(`[setEmail] Email send failed: ${err instanceof Error ? err.message : err}`),
  );

  res.json({ user: toUserResponse(updated) });
}

export async function me(req: Request, res: Response) {
  const user = await prisma.user.findUnique({ where: { id: req.user!.userId } });
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'User not found');
  }
  res.json(toUserResponse(user));
}

const updateNameSchema = z.object({
  name: z.string().min(1).max(100),
});

export async function updateName(req: Request, res: Response) {
  const body = updateNameSchema.parse(req.body);
  const user = await prisma.user.update({
    where: { id: req.user!.userId },
    data: { name: body.name },
  });
  res.json(toUserResponse(user));
}

export async function markTipsSeen(req: Request, res: Response) {
  const user = await prisma.user.update({
    where: { id: req.user!.userId },
    data: { hasSeenTipsOnboarding: true },
  });
  res.json(toUserResponse(user));
}

export async function markOnboardingSeen(req: Request, res: Response) {
  const user = await prisma.user.update({
    where: { id: req.user!.userId },
    data: { onboardingVersionSeen: CURRENT_ONBOARDING_VERSION },
  });
  res.json(toUserResponse(user));
}

const updateEmailSchema = z.object({
  newEmail: z.string().email(),
  password: z.string().min(1),
});

export async function updateEmail(req: Request, res: Response) {
  const body = updateEmailSchema.parse(req.body);
  const userId = req.user!.userId;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'User not found');
  }
  if (user.googleId) {
    throw new HttpError(400, 'E-postadressen är kopplad till ditt Google-konto och kan inte ändras här.');
  }

  const valid = await verifyPassword(body.password, user.passwordHash);
  if (!valid) {
    throw new HttpError(401, 'Incorrect password');
  }

  const existing = await prisma.user.findUnique({ where: { email: body.newEmail } });
  if (existing && existing.id !== userId) {
    throw new HttpError(409, 'This email is already in use');
  }

  // The new address is unproven until its owner clicks the link: invitations
  // are matched by email, so an unverified change must not unlock them.
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { email: body.newEmail, emailVerifiedAt: null },
  });

  const verificationToken = await createEmailVerificationToken(userId);
  const verifyLink = `${process.env.API_BASE_URL ?? 'http://localhost:4000'}/api/auth/verify?token=${verificationToken}`;
  sendVerificationEmail(updated.email, updated.name, verifyLink).catch((err) =>
    console.error(`[updateEmail] Email send failed: ${err instanceof Error ? err.message : err}`),
  );

  res.json(toUserResponse(updated));
}

const updatePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string(),
});

export async function updatePassword(req: Request, res: Response) {
  const body = updatePasswordSchema.parse(req.body);
  const userId = req.user!.userId;

  const passwordError = validatePassword(body.newPassword);
  if (passwordError) {
    throw new HttpError(400, passwordError);
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.deletedAt) {
    throw new HttpError(404, 'User not found');
  }

  const valid = await verifyPassword(body.currentPassword, user.passwordHash);
  if (!valid) {
    throw new HttpError(401, 'Incorrect current password');
  }

  // Revoke every other session; hand this one a fresh token so it stays signed in.
  const updated = await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await hashPassword(body.newPassword), tokensValidAfter: new Date() },
  });

  res.json({ success: true, token: signToken({ userId: updated.id, role: updated.role }) });
}

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  newPassword: z.string(),
});

export async function resetPassword(req: Request, res: Response) {
  const body = resetPasswordSchema.parse(req.body);

  const passwordError = validatePassword(body.newPassword);
  if (passwordError) {
    throw new HttpError(400, passwordError);
  }

  const reset = await usePasswordResetToken(body.token);
  if (!reset) {
    throw new HttpError(400, 'This reset link is invalid or has expired');
  }

  await prisma.user.update({
    where: { id: reset.userId },
    data: { passwordHash: await hashPassword(body.newPassword), tokensValidAfter: new Date() },
  });

  res.json({ success: true });
}

const IMAGE_DATA_URL_PATTERN = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const updateProfileImageSchema = z.object({
  imageDataUrl: z.string().min(1),
});

export async function updateProfileImage(req: Request, res: Response) {
  const body = updateProfileImageSchema.parse(req.body);

  const match = body.imageDataUrl.match(IMAGE_DATA_URL_PATTERN);
  if (!match) {
    throw new HttpError(400, 'Image must be a JPEG, PNG, or WebP data URL');
  }

  const byteLength = Math.ceil((match[2].length * 3) / 4);
  if (byteLength > MAX_IMAGE_BYTES) {
    throw new HttpError(400, 'Image is too large');
  }

  const user = await prisma.user.update({
    where: { id: req.user!.userId },
    data: { profileImageUrl: body.imageDataUrl },
  });

  res.json(toUserResponse(user));
}

export async function removeProfileImage(req: Request, res: Response) {
  const user = await prisma.user.update({
    where: { id: req.user!.userId },
    data: { profileImageUrl: null },
  });

  res.json(toUserResponse(user));
}
