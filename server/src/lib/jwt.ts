import jwt from 'jsonwebtoken';

export interface JwtPayload {
  userId: string;
  role: 'USER' | 'ADMIN';
  /** Issued-at, in seconds — set by jsonwebtoken on sign. */
  iat?: number;
}

function getSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set');
  }
  return secret;
}

export function signToken(payload: JwtPayload): string {
  return jwt.sign({ userId: payload.userId, role: payload.role }, getSecret(), {
    algorithm: 'HS256',
    expiresIn: '7d',
  });
}

export function verifyToken(token: string): JwtPayload {
  // Pin the algorithm so a token can never pick its own verification scheme.
  return jwt.verify(token, getSecret(), { algorithms: ['HS256'] }) as JwtPayload;
}
