import jwt from "jsonwebtoken";
import { env } from "@/config/env.js";
import { UnauthorizedError } from "@/shared/errors/app-error.js";

export interface AccessTokenPayload {
  sub: string; // userId
}

/**
 * Access token JWT de vida corta (SECURITY.md). Firmado con HS256.
 * Nunca incluye datos sensibles en el payload: solo el userId.
 */
export function signAccessToken(userId: string): string {
  return jwt.sign({ sub: userId } satisfies AccessTokenPayload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL,
  } as jwt.SignOptions);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
    if (typeof decoded === "string" || !decoded.sub) {
      throw new UnauthorizedError("Invalid access token");
    }
    return { sub: decoded.sub as string };
  } catch {
    throw new UnauthorizedError("Invalid or expired access token");
  }
}
