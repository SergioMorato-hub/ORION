import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import {
  registerSchema,
  loginSchema,
  refreshSchema,
  logoutSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from "./auth.schemas.js";
import * as authService from "./auth.service.js";
import { ok } from "@/shared/validation/response.js";
import { authenticate } from "@/shared/middleware/authenticate.js";
import type { RequestContext } from "./auth.service.js";

function contextFrom(request: { ip: string; headers: Record<string, unknown> }): RequestContext {
  return {
    ip: request.ip,
    userAgent: typeof request.headers["user-agent"] === "string" ? (request.headers["user-agent"] as string) : undefined,
  };
}

/**
 * Rate limiting específico y más estricto que el global, para los
 * endpoints más sensibles a abuso (SECURITY.md §30).
 */
const strictAuthRateLimit = { max: 10, timeWindow: "1 minute" };

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    "/register",
    {
      config: { rateLimit: strictAuthRateLimit },
      schema: { body: registerSchema },
    },
    async (request, reply) => {
      const result = await authService.register(request.body, contextFrom(request));
      return reply.status(201).send(ok(result));
    },
  );

  app.post(
    "/login",
    { config: { rateLimit: strictAuthRateLimit }, schema: { body: loginSchema } },
    async (request) => {
      const result = await authService.login(request.body, contextFrom(request));
      return ok(result);
    },
  );

  app.post("/refresh", { schema: { body: refreshSchema } }, async (request) => {
    const result = await authService.refresh(request.body.refreshToken, contextFrom(request));
    return ok(result);
  });

  app.post("/logout", { schema: { body: logoutSchema } }, async (request, reply) => {
    await authService.logout(request.body.refreshToken);
    return reply.status(204).send();
  });

  app.post(
    "/password/forgot",
    { config: { rateLimit: strictAuthRateLimit }, schema: { body: forgotPasswordSchema } },
    async (request) => {
      await authService.requestPasswordReset(request.body.email);
      // Respuesta siempre genérica, exista o no el email (evita enumeración).
      return ok({ message: "If an account exists for this email, a reset link has been generated." });
    },
  );

  app.post(
    "/password/reset",
    { config: { rateLimit: strictAuthRateLimit }, schema: { body: resetPasswordSchema } },
    async (request) => {
      await authService.resetPassword(request.body.token, request.body.newPassword);
      return ok({ message: "Password updated successfully." });
    },
  );

  app.post(
    "/password/change",
    { preHandler: authenticate, schema: { body: changePasswordSchema } },
    async (request) => {
      await authService.changePassword(request.userId!, request.body.currentPassword, request.body.newPassword);
      return ok({ message: "Password updated successfully." });
    },
  );
};
