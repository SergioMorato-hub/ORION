import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { FastifyRequest } from "fastify";
import { authenticate } from "@/shared/middleware/authenticate.js";
import { ValidationError } from "@/shared/errors/app-error.js";
import { ok } from "@/shared/validation/response.js";
import {
  calendarImportParamsSchema,
  calendarImportUndoParamsSchema,
  calendarEventIdParamsSchema,
  calendarRangeQuerySchema,
  createCalendarEventSchema,
  createCalendarSchema,
  updateCalendarEventSchema,
} from "./calendar.schemas.js";
import * as calendarService from "./calendar.service.js";
import {
  confirmCalendarIcsImport,
  previewCalendarIcsImport,
  undoCalendarIcsImport,
} from "./ics-import.application.service.js";
import { MAX_ICS_FILE_BYTES } from "./ics-import.service.js";

const ICS_ENDPOINT_MAX_BYTES = 8 * 1024 * 1024;
const ICS_RATE_LIMIT = {
  max: 6,
  timeWindow: "15 minutes",
  hook: "preHandler" as const,
  keyGenerator: (request: FastifyRequest) => request.userId ?? request.ip,
};
const ICS_MIME_TYPES = new Set(["text/calendar", "application/octet-stream", "text/plain"]);

async function readIcsUpload(request: FastifyRequest) {
  const file = await request.file();
  if (!file) throw new ValidationError("Adjunta un fichero .ics para importar.");
  if (!file.filename.toLowerCase().endsWith(".ics") || !ICS_MIME_TYPES.has(file.mimetype.toLowerCase())) {
    throw new ValidationError("El fichero debe ser un calendario ICS válido.");
  }

  let content: Buffer;
  try {
    content = await file.toBuffer();
  } catch (error) {
    if (
      typeof error === "object"
      && error !== null
      && "code" in error
      && error.code === "FST_REQ_FILE_TOO_LARGE"
    ) {
      throw new ValidationError(`El fichero ICS supera el límite máximo de ${ICS_ENDPOINT_MAX_BYTES} bytes.`);
    }
    throw error;
  }
  if (content.length > ICS_ENDPOINT_MAX_BYTES || content.length > MAX_ICS_FILE_BYTES) {
    throw new ValidationError(`El fichero ICS supera el límite máximo de ${ICS_ENDPOINT_MAX_BYTES} bytes.`);
  }
  return { fileName: file.filename, content };
}

export const calendarRoutes: FastifyPluginAsyncZod = async (app) => {
  app.addHook("preHandler", authenticate);

  app.get("/calendars", async (request) => {
    return ok(await calendarService.listCalendars(request.userId!));
  });

  app.post("/calendars", { schema: { body: createCalendarSchema } }, async (request, reply) => {
    const calendar = await calendarService.createCalendar(request.userId!, request.body);
    return reply.status(201).send(ok(calendar));
  });

  app.get("/events", { schema: { querystring: calendarRangeQuerySchema } }, async (request) => {
    return ok(await calendarService.listCalendarEvents(request.userId!, request.query));
  });

  app.get("/conflicts", { schema: { querystring: calendarRangeQuerySchema } }, async (request) => {
    return ok(await calendarService.listCalendarConflicts(request.userId!, request.query));
  });

  app.post(
    "/calendars/:calendarId/import/preview",
    {
      schema: { params: calendarImportParamsSchema },
      config: { rateLimit: ICS_RATE_LIMIT },
      logLevel: "silent",
    },
    async (request) => {
      const upload = await readIcsUpload(request);
      return ok(await previewCalendarIcsImport({
        userId: request.userId!,
        calendarId: request.params.calendarId,
        ...upload,
      }));
    },
  );

  app.post(
    "/calendars/:calendarId/import",
    {
      schema: { params: calendarImportParamsSchema },
      config: { rateLimit: ICS_RATE_LIMIT },
      logLevel: "silent",
    },
    async (request, reply) => {
      const idempotencyKey = request.headers["idempotency-key"];
      if (typeof idempotencyKey !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
        throw new ValidationError("La confirmación requiere una cabecera Idempotency-Key UUID.");
      }
      const upload = await readIcsUpload(request);
      const result = await confirmCalendarIcsImport({
        userId: request.userId!,
        calendarId: request.params.calendarId,
        idempotencyKey,
        ...upload,
      });
      return reply.status(201).send(ok(result));
    },
  );

  app.post(
    "/calendars/:calendarId/import/:requestKey/undo",
    {
      schema: { params: calendarImportUndoParamsSchema },
      config: { rateLimit: ICS_RATE_LIMIT },
      logLevel: "silent",
    },
    async (request) => {
      return ok(await undoCalendarIcsImport({
        userId: request.userId!,
        calendarId: request.params.calendarId,
        requestKey: request.params.requestKey,
      }));
    },
  );

  app.post("/events", { schema: { body: createCalendarEventSchema } }, async (request, reply) => {
    const event = await calendarService.createCalendarEvent(request.userId!, request.body);
    return reply.status(201).send(ok(event));
  });

  app.patch(
    "/events/:id",
    { schema: { params: calendarEventIdParamsSchema, body: updateCalendarEventSchema } },
    async (request) => {
      const event = await calendarService.updateCalendarEvent(
        request.userId!,
        request.params.id,
        request.body,
      );
      return ok(event);
    },
  );

  app.delete("/events/:id", { schema: { params: calendarEventIdParamsSchema } }, async (request, reply) => {
    await calendarService.deleteCalendarEvent(request.userId!, request.params.id);
    return reply.status(204).send();
  });
};
