import type { FastifyReply, FastifyRequest } from "fastify";
import { verifyAccessToken } from "@/modules/auth/jwt.js";
import { UnauthorizedError } from "@/shared/errors/app-error.js";

/**
 * SECURITY.md: toda query de aplicación debe ir scoped por userId extraído
 * del token verificado — nunca confiar en un userId que venga del cliente.
 * Este decorator añade `request.userId` tras validar el access token.
 */
declare module "fastify" {
  interface FastifyRequest {
    userId?: string;
  }
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  const header = request.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new UnauthorizedError("Missing bearer token");
  }

  const token = header.slice("Bearer ".length).trim();
  const payload = verifyAccessToken(token); // lanza UnauthorizedError si es inválido/expirado

  request.userId = payload.sub;
}
