import { randomBytes, createHash, timingSafeEqual } from "node:crypto";

/**
 * Formato del refresh token transportado al cliente: "<sessionId>.<secret>".
 * Solo el hash SHA-256 del secret se persiste en Session.tokenHash
 * (SECURITY.md: no guardar tokens sensibles en texto plano).
 *
 * Esto permite localizar la Session por id en O(1) sin tener que comparar
 * el secret contra todas las sesiones activas de la base de datos.
 */
export interface ParsedRefreshToken {
  sessionId: string;
  secret: string;
}

export function generateRefreshSecret(): string {
  return randomBytes(32).toString("hex");
}

export function hashRefreshSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function buildRefreshToken(sessionId: string, secret: string): string {
  return `${sessionId}.${secret}`;
}

export function parseRefreshToken(token: string): ParsedRefreshToken | null {
  const separatorIndex = token.indexOf(".");
  if (separatorIndex <= 0 || separatorIndex === token.length - 1) {
    return null;
  }
  return {
    sessionId: token.slice(0, separatorIndex),
    secret: token.slice(separatorIndex + 1),
  };
}

export function secretMatchesHash(secret: string, storedHash: string): boolean {
  const computed = Buffer.from(hashRefreshSecret(secret));
  const stored = Buffer.from(storedHash);
  if (computed.length !== stored.length) return false;
  return timingSafeEqual(computed, stored);
}
