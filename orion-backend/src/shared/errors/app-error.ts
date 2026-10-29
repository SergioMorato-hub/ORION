/**
 * Error base de dominio. Todo error "esperado" (not found, validación,
 * no autorizado, conflicto...) debe ser o extender AppError, para que
 * el error handler global (ver middleware/error-handler.ts) lo traduzca
 * al formato consistente de API.md:
 *   { success: false, error: { code, message } }
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(code: string, message: string, statusCode = 400, details?: unknown) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, code = `${resource.toUpperCase()}_NOT_FOUND`) {
    super(code, `${resource} not found`, 404);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super("VALIDATION_ERROR", message, 422, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super("UNAUTHORIZED", message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have access to this resource") {
    super("FORBIDDEN", message, 403);
  }
}

export class ConflictError extends AppError {
  constructor(code: string, message: string, details?: unknown) {
    super(code, message, 409, details);
  }
}

/**
 * Caso especial de 409 descrito en API.md: acciones destructivas/ambiguas
 * que requieren que el cliente reenvíe la petición con `confirm: true`.
 */
export class ConfirmationRequiredError extends ConflictError {
  constructor(message: string, impact?: unknown) {
    super("CONFIRMATION_REQUIRED", message, impact);
  }
}

export class RateLimitedError extends AppError {
  constructor(message = "Too many requests") {
    super("RATE_LIMITED", message, 429);
  }
}
