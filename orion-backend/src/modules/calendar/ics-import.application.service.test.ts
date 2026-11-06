import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  userFindUnique: vi.fn(),
  calendarFindFirst: vi.fn(),
  sourceFindUnique: vi.fn(),
  eventFindMany: vi.fn(),
  eventFindFirst: vi.fn(),
  sourceUpsert: vi.fn(),
  eventCreate: vi.fn(),
  eventUpdateMany: vi.fn(),
  eventDeleteMany: vi.fn(),
  snapshotFindUnique: vi.fn(),
  snapshotFindFirst: vi.fn(),
  snapshotCreate: vi.fn(),
  snapshotUpdate: vi.fn(),
  snapshotDeleteMany: vi.fn(),
  transaction: vi.fn(),
  tx: {} as Record<string, unknown>,
}));

vi.mock("@/shared/database/prisma.js", () => ({
  prisma: {
    user: { findUnique: mocks.userFindUnique },
    calendar: { findFirst: mocks.calendarFindFirst },
    calendarImportSource: {
      findUnique: mocks.sourceFindUnique,
      upsert: mocks.sourceUpsert,
    },
    calendarEvent: { findMany: mocks.eventFindMany },
    calendarImportSnapshot: {
      findUnique: mocks.snapshotFindUnique,
      findFirst: mocks.snapshotFindFirst,
      create: mocks.snapshotCreate,
      update: mocks.snapshotUpdate,
      deleteMany: mocks.snapshotDeleteMany,
    },
    $transaction: mocks.transaction,
  },
}));

import {
  confirmCalendarIcsImport,
  previewCalendarIcsImport,
  undoCalendarIcsImport,
} from "./ics-import.application.service.js";
import { parseIcsCalendar } from "./ics-import.service.js";

const calendarId = "calendar-owned";
const from = new Date("2026-11-01T00:00:00.000Z");
const to = new Date("2026-11-10T00:00:00.000Z");
const file = Buffer.from([
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:class@example",
  "DTSTART;TZID=Europe/Madrid:20261102T090000",
  "DTEND;TZID=Europe/Madrid:20261102T100000",
  "SUMMARY:Clase",
  "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n"));

describe("ICS import application service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.userFindUnique.mockResolvedValue({ timezone: "Europe/Madrid" });
    mocks.calendarFindFirst.mockResolvedValue({ id: calendarId, name: "Personal" });
    mocks.sourceFindUnique.mockResolvedValue(null);
    mocks.eventFindMany.mockResolvedValue([]);
    mocks.sourceUpsert.mockResolvedValue({ id: "source-1" });
    mocks.eventCreate.mockResolvedValue({});
    mocks.eventUpdateMany.mockResolvedValue({ count: 1 });
    mocks.eventFindFirst.mockResolvedValue(null);
    mocks.eventDeleteMany.mockResolvedValue({ count: 1 });
    mocks.snapshotFindUnique.mockResolvedValue(null);
    mocks.snapshotFindFirst.mockResolvedValue(null);
    mocks.snapshotCreate.mockResolvedValue({});
    mocks.snapshotUpdate.mockResolvedValue({});
    mocks.snapshotDeleteMany.mockResolvedValue({ count: 2 });
    mocks.tx = {
      calendarImportSource: {
        findUnique: mocks.sourceFindUnique,
        upsert: mocks.sourceUpsert,
      },
      calendarEvent: {
        findMany: mocks.eventFindMany,
        create: mocks.eventCreate,
        updateMany: mocks.eventUpdateMany,
        findFirst: mocks.eventFindFirst,
        deleteMany: mocks.eventDeleteMany,
      },
      calendarImportSnapshot: {
        findUnique: mocks.snapshotFindUnique,
        findFirst: mocks.snapshotFindFirst,
        create: mocks.snapshotCreate,
        update: mocks.snapshotUpdate,
        deleteMany: mocks.snapshotDeleteMany,
      },
    };
    mocks.transaction.mockImplementation(async (callback: (tx: typeof mocks.tx) => Promise<unknown>) =>
      callback(mocks.tx));
  });

  it("previews only for an owned calendar and reports normalized changes without writing", async () => {
    const result = await previewCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
    });

    expect(result.summary.created).toBe(1);
    expect(result.eventsToCreate[0]).toMatchObject({
      externalUid: "class@example",
      title: "Clase",
      recurrenceKey: "",
    });
    expect(mocks.calendarFindFirst).toHaveBeenCalledWith({
      where: { id: calendarId, userId: "user-1" },
      select: { id: true, name: true },
    });
    expect(mocks.eventCreate).not.toHaveBeenCalled();
    expect(mocks.sourceUpsert).not.toHaveBeenCalled();
  });

  it("rejects foreign calendars without reading or writing their calendar events", async () => {
    mocks.calendarFindFirst.mockResolvedValue(null);

    await expect(previewCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
    })).rejects.toMatchObject({ statusCode: 404 });

    expect(mocks.eventFindMany).not.toHaveBeenCalled();
    expect(mocks.sourceUpsert).not.toHaveBeenCalled();
  });

  it("rejects confirmation if any event in the uploaded file is invalid, without partial writes", async () => {
    const invalid = Buffer.from([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:invalid@example",
      "DTSTART:20261102T100000Z",
      "DTEND:20261102T090000Z",
      "SUMMARY:Intervalo inválido",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n"));

    await expect(confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: invalid,
      idempotencyKey: "11111111-1111-4111-8111-111111111111",
    })).rejects.toMatchObject({ statusCode: 422 });

    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("creates imported occurrences and a bounded undo snapshot in one transaction", async () => {
    const result = await confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
      idempotencyKey: "22222222-2222-4222-8222-222222222222",
      now: new Date("2026-11-02T00:00:00.000Z"),
    });

    expect(result.summary.created).toBe(1);
    expect(mocks.transaction).toHaveBeenCalledOnce();
    expect(mocks.sourceUpsert).toHaveBeenCalledOnce();
    expect(mocks.eventCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        calendarId,
        importSourceId: "source-1",
        userId: "user-1",
        externalUid: "class@example",
        recurrenceKey: "",
        title: "Clase",
      }),
    }));
    expect(mocks.snapshotCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        userId: "user-1",
        importSourceId: "source-1",
        requestKey: "22222222-2222-4222-8222-222222222222",
        expiresAt: new Date("2026-12-02T00:00:00.000Z"),
      }),
    }));
  });

  it("preserves locally edited fields while updating other imported fields and reports the conflict", async () => {
    const stored = {
      id: "stored-event",
      externalUid: "class@example",
      calendarId,
      importSourceId: "source-1",
      title: "Título anterior",
      description: null,
      location: null,
      startAt: new Date("2026-11-02T07:00:00.000Z"),
      endAt: new Date("2026-11-02T08:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      recurrenceKey: "",
      recurrenceId: null,
      sequence: 0,
      lastModified: null,
      contentHash: "old-hash",
      locallyEditedFields: ["startAt"],
      source: "external",
    };
    mocks.sourceFindUnique.mockResolvedValue({ id: "source-1" });
    mocks.eventFindMany
      .mockResolvedValueOnce([stored])
      .mockResolvedValueOnce([]);

    const result = await confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
      idempotencyKey: "55555555-5555-4555-8555-555555555555",
    });

    expect(result.summary.updated).toBe(1);
    expect(result.localEditConflicts).toEqual([{
      externalUid: "class@example",
      recurrenceKey: "",
      fields: ["startAt"],
    }]);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "stored-event" }),
      data: expect.objectContaining({
        title: "Clase",
        startAt: stored.startAt,
        endAt: new Date("2026-11-02T09:00:00.000Z"),
      }),
    }));
    expect(mocks.snapshotCreate).toHaveBeenCalledOnce();
  });

  it("preserves locally edited descriptions and locations on a subsequent ICS import", async () => {
    const stored = {
      id: "stored-event",
      externalUid: "class@example",
      calendarId,
      importSourceId: "source-1",
      title: "Clase",
      description: "My notes",
      location: "Office",
      startAt: new Date("2026-11-02T08:00:00.000Z"),
      endAt: new Date("2026-11-02T09:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      recurrenceKey: "",
      recurrenceId: null,
      sequence: 0,
      lastModified: null,
      contentHash: "old-hash",
      locallyEditedFields: ["description", "location"],
      source: "external",
    };
    const changedFile = Buffer.from(file.toString().replace(
      "SUMMARY:Clase",
      "SUMMARY:Clase\r\nDESCRIPTION:Updated from ICS\r\nLOCATION:Classroom",
    ));
    mocks.sourceFindUnique.mockResolvedValue({ id: "source-1" });
    mocks.eventFindMany.mockResolvedValueOnce([stored]).mockResolvedValueOnce([]);

    const result = await confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: changedFile,
      idempotencyKey: "66666666-6666-4666-8666-666666666666",
    });

    expect(result.localEditConflicts).toEqual([{
      externalUid: "class@example",
      recurrenceKey: "",
      fields: ["description", "location"],
    }]);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        description: "My notes",
        location: "Office",
      }),
    }));
  });

  it("uses the last imported details until a user locally edits them", async () => {
    const stored = {
      id: "stored-event",
      externalUid: "class@example",
      calendarId,
      importSourceId: "source-1",
      title: "Clase",
      description: "My notes",
      location: "Office",
      startAt: new Date("2026-11-02T08:00:00.000Z"),
      endAt: new Date("2026-11-02T09:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      recurrenceKey: "",
      recurrenceId: null,
      sequence: 0,
      lastModified: null,
      contentHash: "old-hash",
      locallyEditedFields: [],
      source: "external",
    };
    const changedFile = Buffer.from(file.toString().replace(
      "SUMMARY:Clase",
      "SUMMARY:Clase\r\nDESCRIPTION:Updated from ICS\r\nLOCATION:Classroom",
    ));
    mocks.sourceFindUnique.mockResolvedValue({ id: "source-1" });
    mocks.eventFindMany.mockResolvedValueOnce([stored]).mockResolvedValueOnce([]);

    const result = await confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: changedFile,
      idempotencyKey: "77777777-7777-4777-8777-777777777777",
    });

    expect(result.localEditConflicts).toEqual([]);
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        description: "Updated from ICS",
        location: "Classroom",
      }),
    }));
  });

  it("returns the saved result for a retry with the same idempotency key and rejects key reuse for another file", async () => {
    const hash = createHash("sha256")
      .update("user-1")
      .update("\0")
      .update(calendarId)
      .update("\0")
      .update("campus.ics")
      .update("\0")
      .update(file)
      .digest("hex");
    const result = {
      importSourceId: "source-1",
      summary: { created: 1, updated: 0, unchanged: 0, stale: 0, disappeared: 0, possibleDuplicates: 0 },
      localEditConflicts: [],
    };
    mocks.sourceFindUnique.mockResolvedValue({ id: "source-1" });
    mocks.snapshotFindUnique.mockResolvedValue({
      payload: {
        requestHash: hash,
        result,
        undo: {},
      },
    });

    await expect(confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
    })).resolves.toMatchObject(result);

    mocks.snapshotFindUnique.mockResolvedValue({
      payload: {
        requestHash: "a".repeat(64),
        result,
        undo: {},
      },
    });
    await expect(confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
      idempotencyKey: "33333333-3333-4333-8333-333333333333",
    })).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("retries a concurrent unique-key race and returns the committed import classification", async () => {
    const incoming = parseIcsCalendar(file.toString("utf8"), {
      timezone: "Europe/Madrid",
      from,
      to,
    }).events[0]!;
    const uniqueViolation = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      { code: "P2002", clientVersion: "test" },
    );
    mocks.transaction
      .mockRejectedValueOnce(uniqueViolation)
      .mockImplementationOnce(async (callback: (tx: typeof mocks.tx) => Promise<unknown>) => callback(mocks.tx));
    mocks.sourceFindUnique.mockResolvedValue({ id: "source-1" });
    mocks.eventFindMany
      .mockResolvedValueOnce([{
        id: "committed-event",
        calendarId,
        importSourceId: "source-1",
        externalUid: "class@example",
        title: "Clase",
        description: null,
        location: null,
        startAt: incoming.startAt,
        endAt: incoming.endAt,
        allDay: false,
        recurrenceRule: incoming.rrule,
        recurrenceKey: incoming.recurrenceKey,
        recurrenceId: incoming.recurrenceId,
        sequence: incoming.sequence,
        lastModified: incoming.lastModified,
        contentHash: incoming.contentHash,
        locallyEditedFields: [],
        source: "external",
      }])
      .mockResolvedValueOnce([]);

    await expect(confirmCalendarIcsImport({
      userId: "user-1",
      calendarId,
      fileName: "campus.ics",
      content: file,
      idempotencyKey: "66666666-6666-4666-8666-666666666666",
    })).resolves.toMatchObject({
      summary: { created: 0, updated: 0, unchanged: 1 },
    });
    expect(mocks.transaction).toHaveBeenCalledTimes(2);
    expect(mocks.eventCreate).not.toHaveBeenCalled();
  });

  it("undoes only unchanged events and restores the snapshot atomically", async () => {
    const now = new Date("2026-11-03T00:00:00.000Z");
    const imported = {
      id: "created-event",
      calendarId,
      importSourceId: "source-1",
      externalUid: "class@example",
      recurrenceKey: "",
      recurrenceId: null,
      title: "Clase",
      description: null,
      location: null,
      startAt: new Date("2026-11-02T08:00:00.000Z"),
      endAt: new Date("2026-11-02T09:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      sequence: 0,
      lastModified: null,
      contentHash: "content-hash",
      locallyEditedFields: [],
      source: "external",
    };
    mocks.snapshotFindFirst.mockResolvedValue({
      id: "snapshot-1",
      expiresAt: new Date("2026-12-02T00:00:00.000Z"),
      payload: {
        requestHash: "a".repeat(64),
        result: {
          importSourceId: "source-1",
          summary: { created: 1, updated: 0, unchanged: 0, stale: 0, disappeared: 0, possibleDuplicates: 0 },
          localEditConflicts: [],
        },
        undo: {
          createdEventIds: [imported.id],
          beforeEvents: [],
          afterEvents: [{ ...imported, startAt: imported.startAt.toISOString(), endAt: imported.endAt.toISOString() }],
        },
      },
    });
    mocks.eventFindFirst.mockResolvedValue(imported);

    await expect(undoCalendarIcsImport({
      userId: "user-1",
      calendarId,
      requestKey: "22222222-2222-4222-8222-222222222222",
      now,
    })).resolves.toEqual({ removed: 1, restored: 0, skipped: 0, skippedEventIds: [] });

    expect(mocks.snapshotFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        userId: "user-1",
        requestKey: "22222222-2222-4222-8222-222222222222",
        importSource: { calendarId, userId: "user-1" },
      }),
    }));
    expect(mocks.eventDeleteMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: imported.id, userId: "user-1", calendarId }),
    }));
    expect(mocks.snapshotUpdate).toHaveBeenCalledOnce();
  });

  it("does not undo an event edited after import and reports it as skipped", async () => {
    const stored = {
      id: "created-event",
      calendarId,
      importSourceId: "source-1",
      externalUid: "class@example",
      recurrenceKey: "",
      recurrenceId: null,
      title: "Clase",
      description: null,
      location: null,
      startAt: new Date("2026-11-02T08:00:00.000Z"),
      endAt: new Date("2026-11-02T09:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      sequence: 0,
      lastModified: null,
      contentHash: "content-hash",
      locallyEditedFields: [],
      source: "external",
    };
    mocks.snapshotFindFirst.mockResolvedValue({
      id: "snapshot-1",
      expiresAt: new Date("2026-12-02T00:00:00.000Z"),
      payload: {
        requestHash: "a".repeat(64),
        result: {
          importSourceId: "source-1",
          summary: { created: 1, updated: 0, unchanged: 0, stale: 0, disappeared: 0, possibleDuplicates: 0 },
          localEditConflicts: [],
        },
        undo: {
          createdEventIds: [stored.id],
          beforeEvents: [],
          afterEvents: [{ ...stored, startAt: stored.startAt.toISOString(), endAt: stored.endAt.toISOString() }],
        },
      },
    });
    mocks.eventFindFirst.mockResolvedValue({ ...stored, title: "Editado por mí" });

    await expect(undoCalendarIcsImport({
      userId: "user-1",
      calendarId,
      requestKey: "22222222-2222-4222-8222-222222222222",
    })).resolves.toEqual({
      removed: 0,
      restored: 0,
      skipped: 1,
      skippedEventIds: [stored.id],
    });
    expect(mocks.eventDeleteMany).not.toHaveBeenCalled();
  });

  it("restores before-images for unchanged updates", async () => {
    const before = {
      id: "updated-event",
      calendarId,
      importSourceId: "source-1",
      externalUid: "class@example",
      recurrenceKey: "",
      recurrenceId: null,
      title: "Título anterior",
      description: "Antes",
      location: null,
      startAt: new Date("2026-11-02T07:00:00.000Z"),
      endAt: new Date("2026-11-02T08:00:00.000Z"),
      allDay: false,
      recurrenceRule: null,
      sequence: 0,
      lastModified: null,
      contentHash: "old-hash",
      locallyEditedFields: [],
      source: "external",
    };
    const after = {
      ...before,
      title: "Título actualizado",
      description: "Después",
      startAt: new Date("2026-11-02T08:00:00.000Z"),
      endAt: new Date("2026-11-02T09:00:00.000Z"),
      contentHash: "new-hash",
    };
    const serialize = (event: typeof before) => ({
      ...event,
      startAt: event.startAt.toISOString(),
      endAt: event.endAt.toISOString(),
    });
    mocks.snapshotFindFirst.mockResolvedValue({
      id: "snapshot-1",
      expiresAt: new Date("2026-12-02T00:00:00.000Z"),
      payload: {
        requestHash: "a".repeat(64),
        result: {
          importSourceId: "source-1",
          summary: { created: 0, updated: 1, unchanged: 0, stale: 0, disappeared: 0, possibleDuplicates: 0 },
          localEditConflicts: [],
        },
        undo: {
          createdEventIds: [],
          beforeEvents: [serialize(before)],
          afterEvents: [serialize(after)],
        },
      },
    });
    mocks.eventFindFirst.mockResolvedValue(after);

    await expect(undoCalendarIcsImport({
      userId: "user-1",
      calendarId,
      requestKey: "22222222-2222-4222-8222-222222222222",
    })).resolves.toEqual({ removed: 0, restored: 1, skipped: 0, skippedEventIds: [] });
    expect(mocks.eventUpdateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: before.id }),
      data: expect.objectContaining({
        title: before.title,
        startAt: before.startAt,
        endAt: before.endAt,
        contentHash: before.contentHash,
      }),
    }));
    expect(mocks.eventDeleteMany).not.toHaveBeenCalled();
  });

  it("deletes only expired undo snapshots during retention cleanup", async () => {
    const { cleanupExpiredIcsImportSnapshots } = await import("./ics-import.application.service.js");
    const now = new Date("2026-12-03T00:00:00.000Z");

    await expect(cleanupExpiredIcsImportSnapshots(now)).resolves.toBe(2);
    expect(mocks.snapshotDeleteMany).toHaveBeenCalledWith({
      where: { expiresAt: { lte: now } },
    });
  });
});
