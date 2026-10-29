import { randomBytes, createHash } from "node:crypto";
import { prisma } from "@/shared/database/prisma.js";
import { AppError, ConflictError, UnauthorizedError, NotFoundError } from "@/shared/errors/app-error.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { logger } from "@/shared/logging/logger.js";
import { env, isProduction } from "@/config/env.js";
import { hashPassword, verifyPassword } from "./password.js";
import { signAccessToken } from "./jwt.js";
import {
  buildRefreshToken,
  generateRefreshSecret,
  hashRefreshSecret,
  parseRefreshToken,
  secretMatchesHash,
} from "./refresh-token.js";
import type { RegisterInput, LoginInput } from "./auth.schemas.js";

export interface RequestContext {
  ip?: string;
  userAgent?: string;
  device?: string;
}

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  user: { id: string; email: string; name: string; timezone: string; locale: string };
}

function refreshExpiryDate(): Date {
  return new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
}

async function createSessionWithRefreshToken(userId: string, ctx: RequestContext) {
  const secret = generateRefreshSecret();
  const session = await prisma.session.create({
    data: {
      userId,
      tokenHash: hashRefreshSecret(secret),
      device: ctx.device,
      ip: ctx.ip,
      userAgent: ctx.userAgent,
      expiresAt: refreshExpiryDate(),
    },
  });
  return buildRefreshToken(session.id, secret);
}

function toAuthUser(user: { id: string; email: string; name: string; timezone: string; locale: string }) {
  return { id: user.id, email: user.email, name: user.name, timezone: user.timezone, locale: user.locale };
}

export async function register(input: RegisterInput, ctx: RequestContext): Promise<AuthResult> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw new ConflictError("AUTH_EMAIL_TAKEN", "An account with this email already exists");
  }

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      name: input.name,
      timezone: input.timezone,
      locale: input.locale,
    },
  });

  const refreshToken = await createSessionWithRefreshToken(user.id, ctx);
  const accessToken = signAccessToken(user.id);

  eventBus.emit("user.registered", user.id, { email: user.email });

  return { accessToken, refreshToken, user: toAuthUser(user) };
}

export async function login(input: LoginInput, ctx: RequestContext): Promise<AuthResult> {
  const user = await prisma.user.findUnique({ where: { email: input.email } });
  if (!user) {
    throw new UnauthorizedError("Invalid email or password");
  }
  if (user.status !== "active") {
    throw new UnauthorizedError("This account is not active");
  }

  const validPassword = await verifyPassword(user.passwordHash, input.password);
  if (!validPassword) {
    throw new UnauthorizedError("Invalid email or password");
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });

  const refreshToken = await createSessionWithRefreshToken(user.id, ctx);
  const accessToken = signAccessToken(user.id);

  eventBus.emit("user.login", user.id, {});

  return { accessToken, refreshToken, user: toAuthUser(user) };
}

/**
 * Refresh token rotation (SECURITY.md): cada uso del refresh token lo
 * invalida y emite uno nuevo. Si llega un secret que ya no coincide con
 * el hash almacenado para esa sesión (reuso de un token ya rotado, o
 * token robado), se revoca la sesión entera como señal de posible robo.
 */
export async function refresh(rawToken: string, ctx: RequestContext): Promise<AuthResult> {
  const parsed = parseRefreshToken(rawToken);
  if (!parsed) {
    throw new UnauthorizedError("Malformed refresh token");
  }

  const session = await prisma.session.findUnique({ where: { id: parsed.sessionId } });
  if (!session || session.revokedAt || session.expiresAt < new Date()) {
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  if (!secretMatchesHash(parsed.secret, session.tokenHash)) {
    // Posible reuso de un token ya rotado o robado: revocar por seguridad.
    await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    logger.warn({ sessionId: session.id, userId: session.userId }, "Refresh token reuse detected — session revoked");
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  const user = await prisma.user.findUnique({ where: { id: session.userId } });
  if (!user || user.status !== "active") {
    throw new UnauthorizedError("Invalid or expired refresh token");
  }

  const newSecret = generateRefreshSecret();
  await prisma.session.update({
    where: { id: session.id },
    data: {
      tokenHash: hashRefreshSecret(newSecret),
      expiresAt: refreshExpiryDate(),
      ip: ctx.ip ?? session.ip,
      userAgent: ctx.userAgent ?? session.userAgent,
      device: ctx.device ?? session.device,
    },
  });

  const newRefreshToken = buildRefreshToken(session.id, newSecret);
  const accessToken = signAccessToken(user.id);

  return { accessToken, refreshToken: newRefreshToken, user: toAuthUser(user) };
}

export async function logout(rawToken: string): Promise<void> {
  const parsed = parseRefreshToken(rawToken);
  if (!parsed) return; // logout es idempotente; un token malformado no es un error del cliente aquí

  await prisma.session.updateMany({
    where: { id: parsed.sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hora

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { email } });
  // No revelar si el email existe o no (evita enumeración de usuarios).
  if (!user) return;

  const secret = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(secret).digest("hex");

  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash, expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
  });

  // Fase 3: todavía no hay envío de email (eso llega con NotificationChannel,
  // ver ASSISTANT.md/INTEGRATIONS.md). Se loguea para poder probar el flujo
  // en desarrollo; en producción este log no debe tratarse como canal de entrega.
  if (!isProduction) {
    logger.info({ userId: user.id, resetToken: `${user.id}.${secret}` }, "Password reset token generated (dev only)");
  } else {
    logger.info({ userId: user.id }, "Password reset token generated");
  }
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const separatorIndex = rawToken.indexOf(".");
  if (separatorIndex <= 0) {
    throw new UnauthorizedError("Invalid or expired reset token");
  }
  const userId = rawToken.slice(0, separatorIndex);
  const secret = rawToken.slice(separatorIndex + 1);
  const tokenHash = createHash("sha256").update(secret).digest("hex");

  const resetToken = await prisma.passwordResetToken.findFirst({
    where: { userId, tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
  });
  if (!resetToken) {
    throw new UnauthorizedError("Invalid or expired reset token");
  }

  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: resetToken.id }, data: { usedAt: new Date() } }),
    // Revocar todas las sesiones activas: un cambio de contraseña debe cerrar
    // cualquier sesión que pudiera estar comprometida.
    prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError("User");

  const validPassword = await verifyPassword(user.passwordHash, currentPassword);
  if (!validPassword) {
    throw new AppError("AUTH_INVALID_CURRENT_PASSWORD", "Current password is incorrect", 401);
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
}
