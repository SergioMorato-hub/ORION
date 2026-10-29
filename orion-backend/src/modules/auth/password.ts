import argon2 from "argon2";

/**
 * SECURITY.md: passwords siempre con Argon2id, nunca texto plano.
 */
export async function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    // Hash corrupto/formato inesperado → tratar como no coincide, nunca lanzar.
    return false;
  }
}
