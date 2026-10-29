import { describe, it, expect } from "vitest";
import {
  generateRefreshSecret,
  hashRefreshSecret,
  buildRefreshToken,
  parseRefreshToken,
  secretMatchesHash,
} from "./refresh-token.js";

describe("refresh-token", () => {
  it("construye y parsea un token redondo sin pérdida", () => {
    const secret = generateRefreshSecret();
    const token = buildRefreshToken("session-123", secret);
    const parsed = parseRefreshToken(token);

    expect(parsed).toEqual({ sessionId: "session-123", secret });
  });

  it("rechaza tokens malformados (sin separador o vacíos)", () => {
    expect(parseRefreshToken("no-separator")).toBeNull();
    expect(parseRefreshToken(".secret-sin-sessionId")).toBeNull();
    expect(parseRefreshToken("session-id-sin-secret.")).toBeNull();
  });

  it("secretMatchesHash valida correctamente el secret contra su hash", () => {
    const secret = generateRefreshSecret();
    const hash = hashRefreshSecret(secret);

    expect(secretMatchesHash(secret, hash)).toBe(true);
    expect(secretMatchesHash("otro-secret-cualquiera", hash)).toBe(false);
  });

  it("genera secrets distintos en cada llamada", () => {
    const a = generateRefreshSecret();
    const b = generateRefreshSecret();
    expect(a).not.toBe(b);
  });
});
