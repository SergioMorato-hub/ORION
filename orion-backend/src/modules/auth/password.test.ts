import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";

describe("password hashing", () => {
  it("nunca almacena la contraseña en texto plano", async () => {
    const hash = await hashPassword("mi-contraseña-segura");
    expect(hash).not.toBe("mi-contraseña-segura");
    expect(hash.startsWith("$argon2id$")).toBe(true);
  });

  it("verifica correctamente una contraseña válida", async () => {
    const hash = await hashPassword("correcta-123");
    await expect(verifyPassword(hash, "correcta-123")).resolves.toBe(true);
  });

  it("rechaza una contraseña incorrecta", async () => {
    const hash = await hashPassword("correcta-123");
    await expect(verifyPassword(hash, "incorrecta-456")).resolves.toBe(false);
  });

  it("no lanza si el hash está corrupto, simplemente no coincide", async () => {
    await expect(verifyPassword("hash-corrupto-invalido", "cualquiera")).resolves.toBe(false);
  });
});
