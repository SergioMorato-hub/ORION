import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { AppError } from "@/shared/errors/app-error.js";
import { logger } from "@/shared/logging/logger.js";

interface ErrorBody {
  success: false;
  error: { code: string; message: string; details?: unknown };
}

function zodErrorBody(err: ZodError): ErrorBody {
  return {
    success: false,
    error: {
      code: "VALIDATION_ERROR",
      message: "Invalid request",
      details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    },
  };
}

/**
 * Handler global de errores. Garantiza que la API SIEMPRE responde
 * con el formato { success, error: { code, message } } de API.md,
 * nunca con una stacktrace cruda ni un 500 silencioso.
 */
export function errorHandler(
  error: FastifyError | AppError | ZodError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  if (error instanceof AppError) {
    if (error.statusCode >= 500) {
      request.log.error({ err: error }, "Unhandled application error");
    }
    const body: ErrorBody = {
      success: false,
      error: { code: error.code, message: error.message, details: error.details },
    };
    return reply.status(error.statusCode).send(body);
  }

  if (error instanceof ZodError) {
    return reply.status(422).send(zodErrorBody(error));
  }

  // fastify-type-provider-zod envuelve errores de validación aquí
  const maybeFastifyError = error as FastifyError;
  if (maybeFastifyError.validation) {
    return reply.status(422).send({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: maybeFastifyError.message,
        details: maybeFastifyError.validation,
      },
    } satisfies ErrorBody);
  }

  if (maybeFastifyError.statusCode && maybeFastifyError.statusCode >= 400 && maybeFastifyError.statusCode < 500) {
    return reply.status(maybeFastifyError.statusCode).send({
      success: false,
      error: {
        code: maybeFastifyError.code || "BAD_REQUEST",
        message: maybeFastifyError.statusCode === 400
          ? "Malformed request"
          : maybeFastifyError.statusCode === 429
            ? "Too many requests. Please wait a moment and try again."
            : "Request could not be processed",
      },
    } satisfies ErrorBody);
  }

  // Error no esperado: no filtrar detalles internos al cliente.
  const requestPath = request.url.split("?")[0] ?? request.url;
  const financeRoute =
    requestPath.startsWith("/api/finance") || request.routeOptions.url?.startsWith("/api/finance");
  logger.error(
    financeRoute
      ? { err: error, route: request.routeOptions.url ?? requestPath }
      : { err: error, url: request.url },
    "Unexpected error",
  );
  const body: ErrorBody = {
    success: false,
    error: { code: "INTERNAL_ERROR", message: "Something went wrong" },
  };
  return reply.status(500).send(body);
}
