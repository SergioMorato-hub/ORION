import Fastify from "fastify";
import { serializerCompiler, validatorCompiler } from "fastify-type-provider-zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorHandler } from "@/shared/middleware/error-handler.js";

const mocks = vi.hoisted(() => ({
  calendarFindMany: vi.fn(),
  calendarFindUnique: vi.fn(),
  calendarCreate: vi.fn(),
  eventFindMany: vi.fn(),
  eventFindUnique: vi.fn(),
  eventCreate: vi.fn(),
  eventUpdateMany: vi.fn(),
  eventDelete: vi.fn(),
  taskFindMany: vi.fn(),
}));

vi.mock("@/config/env.js", () => ({
  env: {
    JWT_ACCESS_SECRET: "test-access-secret-for-calendar-routes",
    JWT_ACCESS_TTL: "15m",
    LOG_LEVEL: "silent",
  },
  isProduction: false,
}));
vi.mock("@/shared/database/prisma.js", () => ({
  prisma: {
    calendar: {
      findMany: mocks.calendarFindMany,
      findUnique: mocks.calendarFindUnique,
      create: mocks.calendarCreate,
    },
    calendarEvent: {
      findMany: mocks.eventFindMany,
      findUnique: mocks.eventFindUnique,
      create: mocks.eventCreate,
      updateMany: mocks.eventUpdateMany,
      delete: mocks.eventDelete,
    },
    task: { findMany: mocks.taskFindMany },
  },
}));

import { signAccessToken } from "@/modules/auth/jwt.js";
import { calendarRoutes } from "./calendar.routes.js";

const calendarId = "9ebaf6a2-f1b9-4bf1-9c3d-bd97ffaf00dc";

async function buildTestApp() {
  const app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  await app.register(calendarRoutes, { prefix: "/api/calendar" });
  return app;
}

function auth(userId = "user-1") {
  return { authorization: `Bearer ${signAccessToken(userId)}` };
}

describe("calendar routes", () => {
  afterEach(() => {
    vi.clearAllMocks();
    mocks.calendarFindMany.mockResolvedValue([]);
    mocks.calendarFindUnique.mockResolvedValue({ id: calendarId, userId: "user-1", provider: "internal", name: "Personal" });
    mocks.calendarCreate.mockResolvedValue({ id: calendarId, userId: "user-1", provider: "internal", name: "Personal" });
    mocks.eventFindMany.mockResolvedValue([]);
    mocks.eventFindUnique.mockResolvedValue(null);
    mocks.eventCreate.mockResolvedValue({});
    mocks.eventUpdateMany.mockResolvedValue({ count: 1 });
    mocks.eventDelete.mockResolvedValue({});
    mocks.taskFindMany.mockResolvedValue([]);
  });

  it("requires authentication", async () => {
    const app = await buildTestApp();
    const response = await app.inject({ method: "GET", url: "/api/calendar/calendars" });

    expect(response.statusCode).toBe(401);
    expect(mocks.calendarFindMany).not.toHaveBeenCalled();
    await app.close();
  });

  it("lists only calendars belonging to the authenticated user", async () => {
    const app = await buildTestApp();
    await app.inject({ method: "GET", url: "/api/calendar/calendars", headers: auth("user-2") });

    expect(mocks.calendarFindMany).toHaveBeenCalledWith({
      where: { userId: "user-2" },
      orderBy: { name: "asc" },
    });
    await app.close();
  });

  it("queries events intersecting a validated range for the authenticated user", async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/calendar/events?from=2026-11-02T00:00:00.000Z&to=2026-11-03T00:00:00.000Z",
      headers: auth(),
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.eventFindMany).toHaveBeenCalledWith({
      where: {
        calendar: { userId: "user-1" },
        startAt: { lt: new Date("2026-11-03T00:00:00.000Z") },
        endAt: { gt: new Date("2026-11-02T00:00:00.000Z") },
      },
      orderBy: [{ startAt: "asc" }, { id: "asc" }],
    });
    await app.close();
  });

  it("rejects invalid and overly broad date ranges", async () => {
    const app = await buildTestApp();
    const invalid = await app.inject({
      method: "GET",
      url: "/api/calendar/events?from=2026-11-03T00:00:00.000Z&to=2026-11-02T00:00:00.000Z",
      headers: auth(),
    });
    const overlyBroad = await app.inject({
      method: "GET",
      url: "/api/calendar/conflicts?from=2026-01-01T00:00:00.000Z&to=2027-01-04T00:00:00.000Z",
      headers: auth(),
    });

    expect(invalid.statusCode).toBe(422);
    expect(overlyBroad.statusCode).toBe(422);
    expect(mocks.eventFindMany).not.toHaveBeenCalled();
    await app.close();
  });

  it("rejects range timestamps that omit their timezone", async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/calendar/events?from=2026-11-02T00:00:00&to=2026-11-03T00:00:00",
      headers: auth(),
    });

    expect(response.statusCode, response.body).toBe(422);
    expect(mocks.eventFindMany).not.toHaveBeenCalled();
    await app.close();
  });

  it("returns real task/event conflicts and excludes all-day calendar events", async () => {
    mocks.eventFindMany.mockResolvedValue([
      {
        id: "event-id",
        title: "Reunión",
        startAt: new Date("2026-11-02T10:00:00Z"),
        endAt: new Date("2026-11-02T11:00:00Z"),
        allDay: false,
      },
    ]);
    mocks.taskFindMany.mockResolvedValue([
      {
        id: "task-id",
        title: "Preparar agenda",
        dueAt: new Date("2026-11-02T10:30:00Z"),
        endAt: null,
        estimatedDuration: 60,
      },
    ]);
    const app = await buildTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/api/calendar/conflicts?from=2026-11-02T00:00:00.000Z&to=2026-11-03T00:00:00.000Z",
      headers: auth(),
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.conflictCount).toBe(1);
    expect(response.json().data.conflicts[0].first.kind).toBe("event");
    expect(response.json().data.conflicts[0].second.kind).toBe("task");
    expect(mocks.eventFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ calendar: { userId: "user-1" }, allDay: false }),
    }));
    expect(mocks.taskFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: "user-1",
        status: { in: ["TODO", "IN_PROGRESS"] },
        dueAt: { lt: new Date("2026-11-03T00:00:00.000Z"), not: null },
        OR: expect.arrayContaining([
          { endAt: { gt: new Date("2026-11-02T00:00:00.000Z") } },
          {
            endAt: null,
            estimatedDuration: { gt: 0 },
            dueAt: { gt: new Date("2026-11-01T00:00:00.000Z") },
          },
        ]),
      }),
    }));
    await app.close();
  });

  it("does not create an event in another user's calendar", async () => {
    mocks.calendarFindUnique.mockResolvedValue({ id: calendarId, userId: "other-user" });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/events",
      headers: auth(),
      payload: {
        id: "event-id",
        calendarId,
        title: "Private event",
        startAt: "2026-11-02T10:00:00.000Z",
        endAt: "2026-11-02T11:00:00.000Z",
      },
    });

    expect(response.statusCode).toBe(404);
    expect(mocks.eventCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it("requires a stable client id so event creation retries cannot duplicate rows", async () => {
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/events",
      headers: auth(),
      payload: {
        calendarId,
        title: "Retry-safe event",
        startAt: "2026-11-02T10:00:00.000Z",
        endAt: "2026-11-02T11:00:00.000Z",
      },
    });

    expect(response.statusCode).toBe(422);
    expect(mocks.eventCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it("creates an event with an idempotent client id in an owned calendar", async () => {
    mocks.eventCreate.mockResolvedValue({
      id: "event-id",
      calendarId,
      title: "Review",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/events",
      headers: auth(),
      payload: {
        id: "event-id",
        calendarId,
        title: "Review",
        startAt: "2026-11-02T10:00:00.000Z",
        endAt: "2026-11-02T11:00:00.000Z",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(mocks.eventCreate).toHaveBeenCalledWith({
      data: {
        id: "event-id",
        calendarId,
        title: "Review",
        startAt: new Date("2026-11-02T10:00:00.000Z"),
        endAt: new Date("2026-11-02T11:00:00.000Z"),
        allDay: false,
      },
    });
    await app.close();
  });

  it("returns an existing event when the same client id is retried", async () => {
    const existing = {
      id: "event-id",
      calendarId,
      title: "Review",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    };
    mocks.eventFindUnique.mockResolvedValue(existing);
    const app = await buildTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/api/calendar/events",
      headers: auth(),
      payload: {
        id: "event-id",
        calendarId,
        title: "Review",
        startAt: "2026-11-02T10:00:00.000Z",
        endAt: "2026-11-02T11:00:00.000Z",
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.id).toBe("event-id");
    expect(mocks.eventCreate).not.toHaveBeenCalled();
    await app.close();
  });

  it("does not allow updating an event through another user's calendar", async () => {
    mocks.eventFindUnique.mockResolvedValue({
      id: "event-id",
      calendarId,
      title: "Private event",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
    });
    mocks.calendarFindUnique.mockResolvedValue({ id: calendarId, userId: "other-user" });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "PATCH",
      url: "/api/calendar/events/event-id",
      headers: auth(),
      payload: { title: "Changed" },
    });

    expect(response.statusCode).toBe(404);
    expect(mocks.eventUpdateMany).not.toHaveBeenCalled();
    await app.close();
  });

  it("uses compare-and-swap when updating an event to prevent silent cross-device overwrites", async () => {
    const existing = {
      id: "event-id",
      calendarId,
      title: "Review",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    };
    mocks.eventFindUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce({
      ...existing,
      title: "Updated review",
    });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "PATCH",
      url: "/api/calendar/events/event-id",
      headers: auth(),
      payload: { title: "Updated review" },
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "event-id",
        calendarId,
        title: "Review",
        startAt: existing.startAt,
        endAt: existing.endAt,
        allDay: false,
      },
      data: { title: "Updated review" },
    });
    await app.close();
  });

  it("tracks locally edited fields for imported events in the shared calendar service path", async () => {
    const existing = {
      id: "imported-event",
      calendarId,
      importSourceId: "ics-source",
      locallyEditedFields: ["startAt"],
      title: "Original",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    };
    mocks.eventFindUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce({
      ...existing,
      title: "Edited title",
      locallyEditedFields: ["startAt", "title"],
    });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "PATCH",
      url: "/api/calendar/events/imported-event",
      headers: auth(),
      payload: { title: "Edited title" },
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        title: "Edited title",
        locallyEditedFields: { set: ["startAt", "title"] },
      },
    }));
    await app.close();
  });

  it("allows editing imported event descriptions and locations without losing ICS protection", async () => {
    const existing = {
      id: "imported-event",
      calendarId,
      importSourceId: "ics-source",
      locallyEditedFields: [],
      title: "Original",
      description: "Original description",
      location: "Original location",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    };
    mocks.eventFindUnique.mockResolvedValueOnce(existing).mockResolvedValueOnce({
      ...existing,
      description: "My notes",
      location: "Room 2",
      locallyEditedFields: ["description", "location"],
    });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "PATCH",
      url: "/api/calendar/events/imported-event",
      headers: auth(),
      payload: { description: "My notes", location: "Room 2" },
    });

    expect(response.statusCode).toBe(200);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: {
        description: "My notes",
        location: "Room 2",
        locallyEditedFields: { set: ["description", "location"] },
      },
    }));
    await app.close();
  });

  it("returns a conflict instead of overwriting an event changed by another device", async () => {
    mocks.eventFindUnique.mockResolvedValue({
      id: "event-id",
      calendarId,
      title: "Review",
      startAt: new Date("2026-11-02T10:00:00Z"),
      endAt: new Date("2026-11-02T11:00:00Z"),
      allDay: false,
    });
    mocks.eventUpdateMany.mockResolvedValue({ count: 0 });
    const app = await buildTestApp();
    const response = await app.inject({
      method: "PATCH",
      url: "/api/calendar/events/event-id",
      headers: auth(),
      payload: { title: "Stale edit" },
    });

    expect(response.statusCode).toBe(409);
    expect(mocks.eventUpdateMany).toHaveBeenCalledOnce();
    await app.close();
  });
});
