import type { NextFunction, Request, Response } from 'express';
import { verifyToken, type JwtPayload } from '../lib/jwt.js';
import { prisma } from '../lib/prisma.js';
import { HttpError } from './errorHandler.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: JwtPayload;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new HttpError(401, 'Missing or invalid Authorization header');
    }

    let payload: JwtPayload;
    try {
      payload = verifyToken(header.slice('Bearer '.length));
    } catch {
      throw new HttpError(401, 'Invalid or expired token');
    }

    // A valid signature alone isn't enough: the token lives for 7 days, and in
    // that window the account may have been deleted, demoted from admin, or had
    // its password changed (which is how a user evicts a stolen session).
    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: { role: true, deletedAt: true, tokensValidAfter: true },
    });
    if (!user || user.deletedAt) {
      throw new HttpError(401, 'Invalid or expired token');
    }
    if (user.tokensValidAfter && (payload.iat ?? 0) < Math.floor(user.tokensValidAfter.getTime() / 1000)) {
      throw new HttpError(401, 'Invalid or expired token');
    }

    req.user = { userId: payload.userId, role: user.role };
    next();
  } catch (err) {
    next(err);
  }
}
