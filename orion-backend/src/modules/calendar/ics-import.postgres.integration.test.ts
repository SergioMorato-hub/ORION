import Fastify from "fastify";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { signAccessToken } from "@/modules/auth/jwt.js";
import { calendarRoutes } from "./calendar.routes.js";
import { errorHandler } from "@/shared/middleware/error-handler.js";
import { prisma } from "@/shared/database/prisma.js";

const TEST_DATABASE_NAME = "orion_ics_test";
const TEST_DATABASE_USER = "orion_ics_test";
const TEST_DATABASE_PORT = "55432";
const postgresDescribe = process.env.ICS_TEST_DATABASE_URL ? describe.sequential : describe.skip;

type TestUser = { id: string; calendarId: string };
type ImportResult = {
  importSourceId: string;
  summary: {
    created: number;
    updated: number;
    unchanged: number;
    stale: number;
    disappeared: number;
    possibleDuplicates: number;
  };
  localEditConflicts: Array<{ externalUid: string; recurrenceKey: string; fields: string[] }>;
};
type UndoResult = {
  removed: number;
  restored: number;
  skipped: number;
  skippedEventIds: string[];
};

const idempotencyKey = () => randomUUID();
const dayStamp = (date: Date, hour: number) => (
  `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}T${String(hour).padStart(2, "0")}0000Z`
);
const dayAtOffset = (offset: number) => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
};

function vevent(uid: string, title: string, day: Date, description = "fixture", hour = 9) {
  const start = new Date(day);
  start.setUTCHours(hour, 0, 0, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1_000);
  return [
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTART:${dayStamp(start, hour)}`,
    `DTEND:${dayStamp(end, hour + 1)}`,
    `SUMMARY:${title}`,
    `DESCRIPTION:${description}`,
    "END:VEVENT",
  ].join("\r\n");
}

function calendarFile(...events: string[]) {
  return Buffer.from([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ORION//PostgreSQL integration test//EN",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n"));
}

function multipartBody(file: Buffer) {
  const boundary = `orion-${randomUUID()}`;
  const header = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="integration.ics"\r\nContent-Type: text/calendar\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    boundary,
    payload: Buffer.concat([header, file, footer]),
  };
}

function authorization(userId: string) {
  return { authorization: `Bearer ${signAccessToken(userId)}` };
}

async function postImport(user: TestUser, file: Buffer, key = idempotencyKey()) {
  const form = multipartBody(file);
  const response = await app.inject({
    method: "POST",
    url: `/api/calendar/calendars/${user.calendarId}/import`,
    headers: {
      ...authorization(user.id),
      "idempotency-key": key,
      "content-type": `multipart/form-data; boundary=${form.boundary}`,
    },
    payload: form.payload,
  });
  return {
    response,
    data: response.json() as { success: boolean; data?: ImportResult; error?: { code: string } },
    key,
  };
}

async function readIdentityColumn(userId: string, externalUid: string, recurrenceKey?: string) {
  return prisma.calendarEvent.findMany({
    where: {
      userId,
      externalUid,
      ...(recurrenceKey === undefined ? {} : { recurrenceKey }),
    },
    orderBy: { recurrenceKey: "asc" },
  });
}

let app: Awaited<ReturnType<typeof buildTestApp>>;
let users: TestUser[] = [];

async function buildTestApp() {
  const server = Fastify().withTypeProvider<ZodTypeProvider>();
  server.setValidatorCompiler(validatorCompiler);
  server.setSerializerCompiler(serializerCompiler);
  server.setErrorHandler(errorHandler);
  await server.register(multipart, {
    limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 1 },
  });
  await server.register(rateLimit, { global: false });
  await server.register(calendarRoutes, { prefix: "/api/calendar" });
  return server;
}

function assertDedicatedTestTarget() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("ICS PostgreSQL integration tests require NODE_ENV=test.");
  }
  const configured = process.env.DATABASE_URL;
  if (!configured) throw new Error("ICS PostgreSQL integration tests require DATABASE_URL.");
  const url = new URL(configured);
  if (
    url.hostname !== "127.0.0.1"
    || url.port !== TEST_DATABASE_PORT
    || url.pathname !== `/${TEST_DATABASE_NAME}`
    || decodeURIComponent(url.username) !== TEST_DATABASE_USER
  ) {
    throw new Error(
      `Refusing database access: integration tests only run against ${TEST_DATABASE_USER}@127.0.0.1:${TEST_DATABASE_PORT}/${TEST_DATABASE_NAME}.`,
    );
  }
}

postgresDescribe("ICS import PostgreSQL integration", () => {
  beforeAll(async () => {
    assertDedicatedTestTarget();
    const identity = await prisma.$queryRaw<Array<{ databaseName: string; databaseUser: string }>>`
      SELECT current_database() AS "databaseName", current_user AS "databaseUser"
    `;
    if (
      identity[0]?.databaseName !== TEST_DATABASE_NAME
      || identity[0]?.databaseUser !== TEST_DATABASE_USER
    ) {
      throw new Error("Refusing PostgreSQL integration tests because the server database identity did not match the test target.");
    }

    app = await buildTestApp();
  }, 30_000);

  beforeEach(async () => {
    users = [];
    for (const suffix of ["a", "b"]) {
      const id = randomUUID();
      const user = await prisma.user.create({
        data: {
          id,
          email: `ics-${suffix}-${id}@integration.invalid`,
          name: `ICS integration ${suffix.toUpperCase()}`,
          passwordHash: "not-used-by-integration-tests",
          timezone: "UTC",
        },
        select: { id: true },
      });
      const calendar = await prisma.calendar.create({
        data: { id: randomUUID(), userId: user.id, name: "Integration calendar" },
        select: { id: true },
      });
      users.push({ id: user.id, calendarId: calendar.id });
    }
  });

  afterEach(async () => {
    const calendarIds = users.map((user) => user.calendarId);
    const userIds = users.map((user) => user.id);
    if (calendarIds.length) {
      await prisma.calendar.deleteMany({ where: { id: { in: calendarIds } } });
    }
    if (userIds.length) await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    users = [];
  });

  afterAll(async () => {
    await app?.close();
    await prisma.$disconnect();
  });

  it("imports a file twice as created once, then unchanged, and verifies database constraints with SQL", async () => {
    const owner = users[0]!;
    const file = calendarFile(vevent("twice@example.invalid", "One event", dayAtOffset(2)));
    const first = await postImport(owner, file);
    expect(first.response.statusCode, first.response.body).toBe(201);
    expect(first.data.data?.summary.created).toBe(1);

    const second = await postImport(owner, file);
    expect(second.response.statusCode, second.response.body).toBe(201);
    expect(second.data.data?.summary).toMatchObject({
      created: 0,
      updated: 0,
      unchanged: 1,
    });
    expect(await prisma.calendarEvent.count({
      where: { userId: owner.id, externalUid: "twice@example.invalid" },
    })).toBe(1);

    const indexes = await prisma.$queryRaw<Array<{ indexName: string; indexDefinition: string }>>`
      SELECT indexname AS "indexName", indexdef AS "indexDefinition"
      FROM pg_indexes
      WHERE schemaname = current_schema()
        AND tablename = 'calendar_events'
        AND indexname = 'calendar_events_import_identity_key'
    `;
    expect(indexes).toHaveLength(1);
    for (const column of ["userId", "importSourceId", "externalUid", "recurrenceKey"]) {
      expect(indexes[0]!.indexDefinition).toContain(`"${column}"`);
    }

    const column = await prisma.$queryRaw<Array<{ isNullable: string }>>`
      SELECT is_nullable AS "isNullable"
      FROM information_schema.columns
      WHERE table_schema = current_schema()
        AND table_name = 'calendar_events'
        AND column_name = 'recurrenceKey'
    `;
    expect(column).toEqual([{ isNullable: "NO" }]);
  });

  it("serializes simultaneous imports without duplicate rows or an unhandled server error", async () => {
    const owner = users[0]!;
    const file = calendarFile(vevent("parallel@example.invalid", "Concurrent", dayAtOffset(3)));
    const [first, second] = await Promise.all([
      postImport(owner, file),
      postImport(owner, file),
    ]);

    for (const result of [first, second]) {
      expect(result.response.statusCode, result.response.body).not.toBe(500);
      expect(result.response.statusCode, result.response.body).toBe(201);
      expect(result.data.success).toBe(true);
    }
    const summaries = [first.data.data!.summary, second.data.data!.summary];
    expect(summaries.reduce((sum, item) => sum + item.created, 0)).toBe(1);
    expect(summaries.reduce((sum, item) => sum + item.unchanged, 0)).toBe(1);
    expect(await prisma.calendarEvent.count({
      where: { userId: owner.id, externalUid: "parallel@example.invalid" },
    })).toBe(1);
  });

  it("expands EXDATE and a moved RECURRENCE-ID to one row per original occurrence", async () => {
    const owner = users[0]!;
    const firstDay = dayAtOffset(4);
    const excludedDay = new Date(firstDay);
    excludedDay.setUTCDate(excludedDay.getUTCDate() + 1);
    const movedOriginalDay = new Date(firstDay);
    movedOriginalDay.setUTCDate(movedOriginalDay.getUTCDate() + 2);
    const movedToDay = new Date(firstDay);
    movedToDay.setUTCDate(movedToDay.getUTCDate() + 4);
    const file = calendarFile(
      [
        "BEGIN:VEVENT",
        "UID:series@example.invalid",
        `DTSTART:${dayStamp(firstDay, 9)}`,
        `DTEND:${dayStamp(firstDay, 10)}`,
        "RRULE:FREQ=DAILY;COUNT=3",
        `EXDATE:${dayStamp(excludedDay, 9)}`,
        "SUMMARY:Recurring class",
        "END:VEVENT",
      ].join("\r\n"),
      [
        "BEGIN:VEVENT",
        "UID:series@example.invalid",
        `RECURRENCE-ID:${dayStamp(movedOriginalDay, 9)}`,
        `DTSTART:${dayStamp(movedToDay, 11)}`,
        `DTEND:${dayStamp(movedToDay, 12)}`,
        "SUMMARY:Moved class",
        "END:VEVENT",
      ].join("\r\n"),
    );

    const imported = await postImport(owner, file);
    expect(imported.response.statusCode, imported.response.body).toBe(201);

    const rows = await readIdentityColumn(owner.id, "series@example.invalid");
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => row.recurrenceKey)).size).toBe(2);
    expect(rows.some((row) => row.recurrenceKey === new Date(excludedDay.setUTCHours(9, 0, 0, 0)).toISOString())).toBe(false);
    expect(rows.find((row) => row.recurrenceId !== null)).toMatchObject({
      recurrenceId: new Date(movedOriginalDay.setUTCHours(9, 0, 0, 0)),
      startAt: new Date(movedToDay.setUTCHours(11, 0, 0, 0)),
      title: "Moved class",
    });
  });

  it("updates an existing occurrence when the same source is reimported with a changed version", async () => {
    const owner = users[0]!;
    const eventDay = dayAtOffset(5);
    const first = await postImport(owner, calendarFile(
      vevent("versioned@example.invalid", "Original title", eventDay, "v1"),
    ));
    expect(first.response.statusCode, first.response.body).toBe(201);

    const second = await postImport(owner, calendarFile(
      vevent("versioned@example.invalid", "Updated title", eventDay, "v2"),
    ));
    expect(second.response.statusCode, second.response.body).toBe(201);
    expect(second.data.data?.summary).toMatchObject({ created: 0, updated: 1 });
    const rows = await readIdentityColumn(owner.id, "versioned@example.invalid");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe("Updated title");
    expect(rows[0]?.description).toBe("v2");
  });

  it("preserves a locally edited field and reports it during reimport", async () => {
    const owner = users[0]!;
    const eventDay = dayAtOffset(6);
    const first = await postImport(owner, calendarFile(
      vevent("local-edit@example.invalid", "Imported title", eventDay, "v1"),
    ));
    expect(first.response.statusCode, first.response.body).toBe(201);
    const [importedEvent] = await readIdentityColumn(owner.id, "local-edit@example.invalid");
    const localEdit = await app.inject({
      method: "PATCH",
      url: `/api/calendar/events/${importedEvent!.id}`,
      headers: authorization(owner.id),
      payload: { title: "My local title" },
    });
    expect(localEdit.statusCode, localEdit.body).toBe(200);

    const second = await postImport(owner, calendarFile(
      vevent("local-edit@example.invalid", "Incoming title", eventDay, "v2"),
    ));
    expect(second.response.statusCode, second.response.body).toBe(201);
    expect(second.data.data?.summary.updated).toBe(1);
    expect(second.data.data?.localEditConflicts).toContainEqual({
      externalUid: "local-edit@example.invalid",
      recurrenceKey: "",
      fields: ["title"],
    });
    const [stored] = await readIdentityColumn(owner.id, "local-edit@example.invalid");
    expect(stored?.title).toBe("My local title");
    expect(stored?.description).toBe("v2");
  });

  it("undoes eligible imports, retains later edits, and leaves manually created events untouched", async () => {
    const owner = users[0]!;
    const day = dayAtOffset(7);
    const first = await postImport(owner, calendarFile(
      vevent("undo-edited@example.invalid", "Original", day, "before"),
      vevent("undo-restored@example.invalid", "Restore me", day, "before", 13),
    ));
    expect(first.response.statusCode, first.response.body).toBe(201);

    const changed = await postImport(owner, calendarFile(
      vevent("undo-edited@example.invalid", "Incoming edit", day, "after"),
      vevent("undo-restored@example.invalid", "Restore me", day, "after", 13),
      vevent("undo-created@example.invalid", "Remove me", day, "new", 15),
    ));
    expect(changed.response.statusCode, changed.response.body).toBe(201);
    const [locallyEdited] = await readIdentityColumn(owner.id, "undo-edited@example.invalid");
    const edit = await app.inject({
      method: "PATCH",
      url: `/api/calendar/events/${locallyEdited!.id}`,
      headers: authorization(owner.id),
      payload: { title: "Edited after import" },
    });
    expect(edit.statusCode, edit.body).toBe(200);

    const manualEvent = await app.inject({
      method: "POST",
      url: "/api/calendar/events",
      headers: authorization(owner.id),
      payload: {
        id: randomUUID(),
        calendarId: owner.calendarId,
        title: "Manual event",
        startAt: new Date(day.getTime() + 18 * 60 * 60 * 1_000).toISOString(),
        endAt: new Date(day.getTime() + 19 * 60 * 60 * 1_000).toISOString(),
      },
    });
    expect(manualEvent.statusCode, manualEvent.body).toBe(201);
    const manualId = (manualEvent.json() as { data: { id: string } }).data.id;

    const undo = await app.inject({
      method: "POST",
      url: `/api/calendar/calendars/${owner.calendarId}/import/${changed.key}/undo`,
      headers: authorization(owner.id),
    });
    expect(undo.statusCode, undo.body).toBe(200);
    expect((undo.json() as { data: UndoResult }).data).toMatchObject({
      removed: 1,
      restored: 1,
      skipped: 1,
    });
    expect(await prisma.calendarEvent.findUnique({ where: { id: manualId } })).not.toBeNull();
    expect(await readIdentityColumn(owner.id, "undo-created@example.invalid")).toHaveLength(0);

    const [kept] = await readIdentityColumn(owner.id, "undo-edited@example.invalid");
    const [restored] = await readIdentityColumn(owner.id, "undo-restored@example.invalid");
    expect(kept?.title).toBe("Edited after import");
    expect(kept?.description).toBe("after");
    expect(restored?.description).toBe("before");
  });

  it("does not expose or undo another user's import", async () => {
    const owner = users[0]!;
    const other = users[1]!;
    const file = calendarFile(vevent("private@example.invalid", "Private event", dayAtOffset(8)));
    const imported = await postImport(owner, file);
    expect(imported.response.statusCode, imported.response.body).toBe(201);

    const dayStart = dayAtOffset(0);
    const visible = await app.inject({
      method: "GET",
      url: `/api/calendar/events?from=${encodeURIComponent(dayStart.toISOString())}&to=${encodeURIComponent(new Date(dayStart.getTime() + 10 * 86_400_000).toISOString())}`,
      headers: authorization(other.id),
    });
    expect(visible.statusCode, visible.body).toBe(200);
    expect((visible.json() as { data: Array<{ title: string }> }).data).toEqual([]);

    const undo = await app.inject({
      method: "POST",
      url: `/api/calendar/calendars/${owner.calendarId}/import/${imported.key}/undo`,
      headers: authorization(other.id),
    });
    expect(undo.statusCode).toBe(404);
    expect(await prisma.calendarEvent.count({
      where: { userId: owner.id, externalUid: "private@example.invalid" },
    })).toBe(1);
  });
});
