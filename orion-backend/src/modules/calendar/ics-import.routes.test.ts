import Fastify from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "@/shared/middleware/error-handler.js";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  confirm: vi.fn(),
  undo: vi.fn(),
}));

vi.mock("./ics-import.application.service.js", () => ({
  previewCalendarIcsImport: mocks.preview,
  confirmCalendarIcsImport: mocks.confirm,
  undoCalendarIcsImport: mocks.undo,
}));

import { signAccessToken } from "@/modules/auth/jwt.js";
import { calendarRoutes } from "./calendar.routes.js";

async function buildTestApp() {
  const app = Fastify().withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  await app.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  });
  await app.register(rateLimit, { global: false });
  await app.register(calendarRoutes, { prefix: "/api/calendar" });
  return app;
}

function auth(userId = "user-1") {
  return { authorization: `Bearer ${signAccessToken(userId)}` };
}

function multipartPayload(filename = "campus.ics") {
  const boundary = "orion-ics-boundary";
  return {
    boundary,
    payload: [
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      "Content-Type: text/calendar",
      "",
      "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR",
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  };
}

describe("calendar ICS import routes", () => {
  afterEach(() => vi.clearAllMocks());

  it("requires authentication before accepting the uploaded ICS file", async () => {
    const app = await buildTestApp();
    const form = multipartPayload();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/calendars/calendar-1/import/preview",
      headers: { "content-type": `multipart/form-data; boundary=${form.boundary}` },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(401);
    expect(mocks.preview).not.toHaveBeenCalled();
    await app.close();
  });

  it("passes the authenticated owner and file to preview without accepting client analysis", async () => {
    mocks.preview.mockResolvedValue({ summary: { created: 0 } });
    const app = await buildTestApp();
    const form = multipartPayload();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/calendars/calendar-1/import/preview",
      headers: {
        ...auth("user-2"),
        "content-type": `multipart/form-data; boundary=${form.boundary}`,
      },
      payload: form.payload,
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(mocks.preview).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-2",
      calendarId: "calendar-1",
      fileName: "campus.ics",
      content: expect.any(Buffer),
    }));
    await app.close();
  });

  it("requires an ICS filename and an idempotency key before confirmation", async () => {
    const app = await buildTestApp();
    const form = multipartPayload("data.txt");
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/calendars/calendar-1/import",
      headers: {
        ...auth(),
        "content-type": `multipart/form-data; boundary=${form.boundary}`,
      },
      payload: form.payload,
    });

    expect(response.statusCode).toBe(422);
    expect(mocks.confirm).not.toHaveBeenCalled();
    await app.close();
  });

  it("recalculates confirmation from the uploaded file and requires an idempotency key", async () => {
    mocks.confirm.mockResolvedValue({ summary: { created: 1 } });
    const app = await buildTestApp();
    const form = multipartPayload();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/calendars/calendar-1/import",
      headers: {
        ...auth(),
        "idempotency-key": "44444444-4444-4444-8444-444444444444",
        "content-type": `multipart/form-data; boundary=${form.boundary}`,
      },
      payload: form.payload,
    });

    expect(response.statusCode, response.body).toBe(201);
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-1",
      calendarId: "calendar-1",
      idempotencyKey: "44444444-4444-4444-8444-444444444444",
      content: expect.any(Buffer),
    }));
    await app.close();
  });

  it("authenticates and validates undo requests before applying an owner-scoped undo", async () => {
    mocks.undo.mockResolvedValue({ removed: 1, restored: 0, skipped: 0, skippedEventIds: [] });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/calendars/calendar-1/import/44444444-4444-4444-8444-444444444444/undo",
      headers: auth("user-2"),
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(mocks.undo).toHaveBeenCalledWith({
      userId: "user-2",
      calendarId: "calendar-1",
      requestKey: "44444444-4444-4444-8444-444444444444",
    });
    await app.close();
  });

  it("limits ICS preview requests to six per authenticated user every fifteen minutes", async () => {
    mocks.preview.mockResolvedValue({ summary: { created: 0 } });
    const app = await buildTestApp();
    const form = multipartPayload();
    const headers = {
      ...auth("rate-limited-user"),
      "content-type": `multipart/form-data; boundary=${form.boundary}`,
    };
    const responses = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      responses.push(await app.inject({
        method: "POST",
        url: "/api/calendar/calendars/calendar-1/import/preview",
        headers,
        payload: form.payload,
      }));
    }

    expect(responses.slice(0, 6).every((response) => response.statusCode === 200)).toBe(true);
    expect(responses[6]?.statusCode).toBe(429);
    expect(mocks.preview).toHaveBeenCalledTimes(6);
    await app.close();
  });
});
