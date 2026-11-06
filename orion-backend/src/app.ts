import Fastify from "fastify";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import {
  serializerCompiler,
  validatorCompiler,
  jsonSchemaTransform,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";

import { env, isProduction } from "@/config/env.js";
import { logger } from "@/shared/logging/logger.js";
import { errorHandler } from "@/shared/middleware/error-handler.js";
import { healthRoutes } from "@/modules/health/health.routes.js";
import { authRoutes } from "@/modules/auth/auth.routes.js";
import { usersRoutes } from "@/modules/users/users.routes.js";
import { goalsRoutes } from "@/modules/goals/goals.routes.js";
import { habitsRoutes } from "@/modules/habits/habits.routes.js";
import { projectsRoutes } from "@/modules/projects/projects.routes.js";
import { remindersRoutes } from "@/modules/reminders/reminders.routes.js";
import { tasksRoutes } from "@/modules/tasks/tasks.routes.js";
import { telegramLinkRoutes } from "@/modules/integrations/telegram/telegram-link.routes.js";
import { assistantRoutes } from "@/modules/assistant/assistant.routes.js";
import { financeRoutes } from "@/modules/finance/finance.routes.js";
import { calendarRoutes } from "@/modules/calendar/calendar.routes.js";

/**
 * Construye (sin arrancar a escuchar) la instancia de Fastify.
 * Separado de server.ts para poder usarlo también desde tests
 * de integración con `app.inject()`.
 */
export async function buildApp() {
  const app = Fastify({
    loggerInstance: logger,
    disableRequestLogging: false,
    trustProxy: true,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  await app.register(helmet, { global: true });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(",").map((o) => o.trim()),
    credentials: true,
  });

  // Rate limit global conservador; endpoints sensibles (auth, webhooks,
  // assistant) aplican límites más estrictos en su propio módulo (SECURITY.md).
  await app.register(rateLimit, {
    max: 200,
    timeWindow: "1 minute",
  });
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 },
  });

  if (!isProduction) {
    await app.register(swagger, {
      openapi: {
        info: { title: "ORION API", version: "0.1.0" },
      },
      transform: jsonSchemaTransform,
    });
    await app.register(swaggerUi, { routePrefix: "/docs" });
  }

  await app.register(healthRoutes);
  await app.register(authRoutes, { prefix: "/api/auth" });
  await app.register(usersRoutes, { prefix: "/api" });
  await app.register(projectsRoutes, { prefix: "/api/projects" });
  await app.register(tasksRoutes, { prefix: "/api/tasks" });
  await app.register(habitsRoutes, { prefix: "/api/habits" });
  await app.register(goalsRoutes, { prefix: "/api/goals" });
  await app.register(remindersRoutes, { prefix: "/api/reminders" });
  await app.register(calendarRoutes, { prefix: "/api/calendar" });
  await app.register(assistantRoutes, { prefix: "/api/assistant" });
  await app.register(financeRoutes, { prefix: "/api/finance" });
  await app.register(telegramLinkRoutes, { prefix: "/api/integrations/telegram" });

  return app;
}
