import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/shared/database/prisma.js";
import { ConflictError, NotFoundError, ValidationError } from "@/shared/errors/app-error.js";
import {
  classifyIcsImport,
  defaultIcsRecurrenceRange,
  ICS_UNDO_RETENTION_DAYS,
  MAX_ICS_FILE_BYTES,
  parseIcsCalendar,
  type IcsCalendarEvent,
  type IcsImportClassification,
  type ParseIcsOptions,
} from "./ics-import.service.js";

const confirmationResultSchema = z.object({
  importSourceId: z.string(),
  summary: z.object({
    created: z.number().int().nonnegative(),
    updated: z.number().int().nonnegative(),
    unchanged: z.number().int().nonnegative(),
    stale: z.number().int().nonnegative(),
    disappeared: z.number().int().nonnegative(),
    possibleDuplicates: z.number().int().nonnegative(),
  }),
  localEditConflicts: z.array(z.object({
    externalUid: z.string(),
    recurrenceKey: z.string(),
    fields: z.array(z.string()),
  })),
});

const undoEventSchema = z.object({
  id: z.string(),
  calendarId: z.string(),
  importSourceId: z.string(),
  externalUid: z.string().nullable(),
  title: z.string(),
  description: z.string().nullable(),
  location: z.string().nullable(),
  startAt: z.string(),
  endAt: z.string(),
  allDay: z.boolean(),
  recurrenceRule: z.string().nullable(),
  recurrenceKey: z.string(),
  recurrenceId: z.string().nullable(),
  sequence: z.number().int().nullable(),
  lastModified: z.string().nullable(),
  contentHash: z.string().nullable(),
  locallyEditedFields: z.array(z.string()),
  source: z.string(),
});

const undoOutcomeSchema = z.object({
  removed: z.number().int().nonnegative(),
  restored: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  skippedEventIds: z.array(z.string()),
});

const storedSnapshotSchema = z.object({
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
  result: confirmationResultSchema,
  undo: z.object({
    createdEventIds: z.array(z.string()).default([]),
    beforeEvents: z.array(undoEventSchema).default([]),
    afterEvents: z.array(undoEventSchema).default([]),
    completedAt: z.string().optional(),
    outcome: undoOutcomeSchema.optional(),
  }).passthrough(),
});

export type IcsConfirmationResult = z.infer<typeof confirmationResultSchema>;

type ImportRequest = {
  userId: string;
  calendarId: string;
  fileName: string;
  content: Buffer;
};

type ImportContext = {
  name: string;
  timezone: string;
  range: ParseIcsOptions;
  calendarName: string;
};

type StoredCalendarEvent = {
  id: string;
  calendarId: string;
  importSourceId: string | null;
  externalUid: string | null;
  title: string;
  description: string | null;
  location: string | null;
  startAt: Date;
  endAt: Date;
  allDay: boolean;
  recurrenceRule: string | null;
  recurrenceKey: string;
  recurrenceId: Date | null;
  sequence: number | null;
  lastModified: Date | null;
  contentHash: string | null;
  locallyEditedFields: string[];
  source: string;
};

type UndoEvent = Omit<StoredCalendarEvent, "startAt" | "endAt" | "recurrenceId" | "lastModified"> & {
  startAt: string;
  endAt: string;
  recurrenceId: string | null;
  lastModified: string | null;
};

function safeSourceName(fileName: string): string {
  const safe = fileName
    .replace(/[\\/]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 120);
  if (!safe || !safe.toLowerCase().endsWith(".ics")) {
    throw new ValidationError("El nombre del archivo debe terminar en .ics.");
  }
  return safe;
}

function requestHash(request: ImportRequest, sourceName: string): string {
  return createHash("sha256")
    .update(request.userId)
    .update("\0")
    .update(request.calendarId)
    .update("\0")
    .update(sourceName.toLowerCase())
    .update("\0")
    .update(request.content)
    .digest("hex");
}

function validateFile(request: ImportRequest): string {
  if (request.content.length === 0) throw new ValidationError("El fichero ICS está vacío.");
  if (request.content.length > MAX_ICS_FILE_BYTES) {
    throw new ValidationError(`El fichero ICS supera el límite máximo de ${MAX_ICS_FILE_BYTES} bytes.`);
  }
  return safeSourceName(request.fileName);
}

async function getImportContext(request: ImportRequest): Promise<ImportContext> {
  const name = validateFile(request);
  const [user, calendar] = await Promise.all([
    prisma.user.findUnique({
      where: { id: request.userId },
      select: { timezone: true },
    }),
    prisma.calendar.findFirst({
      where: { id: request.calendarId, userId: request.userId },
      select: { id: true, name: true },
    }),
  ]);
  if (!user) throw new NotFoundError("User");
  if (!calendar) throw new NotFoundError("Calendar");
  const range = {
    ...defaultIcsRecurrenceRange(new Date(), user.timezone),
    timezone: user.timezone,
  };
  return {
    name,
    timezone: user.timezone,
    range,
    calendarName: calendar.name,
  };
}

function toDomainEvent(event: StoredCalendarEvent): IcsCalendarEvent {
  return {
    id: event.id,
    externalUid: event.externalUid ?? "",
    recurrenceKey: event.recurrenceKey,
    recurrenceId: event.recurrenceId,
    sequence: event.sequence ?? 0,
    lastModified: event.lastModified,
    title: event.title,
    description: event.description,
    location: event.location,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    rrule: event.recurrenceRule,
    status: "confirmed",
    contentHash: event.contentHash ?? "",
  };
}

function mapExistingImported(rows: StoredCalendarEvent[]): IcsCalendarEvent[] {
  return rows.map(toDomainEvent);
}

function summarize(classification: IcsImportClassification) {
  return {
    created: classification.created.length,
    updated: classification.updated.length,
    unchanged: classification.unchanged.length,
    stale: classification.stale.length,
    disappeared: classification.disappeared.length,
    possibleDuplicates: classification.possibleDuplicates.length,
  };
}

function localEditConflicts(
  classification: IcsImportClassification,
  existing: StoredCalendarEvent[],
): IcsConfirmationResult["localEditConflicts"] {
  const existingByIdentity = new Map(
    existing.map((event) => [`${event.externalUid ?? ""}\u0000${event.recurrenceKey}`, event]),
  );
  return classification.updated.flatMap((incoming) => {
    const stored = existingByIdentity.get(`${incoming.externalUid}\u0000${incoming.recurrenceKey}`);
    const fields = stored?.locallyEditedFields ?? [];
    return fields.length
      ? [{ externalUid: incoming.externalUid, recurrenceKey: incoming.recurrenceKey, fields }]
      : [];
  });
}

async function getExistingRows(
  database: Pick<Prisma.TransactionClient, "calendarEvent">,
  calendarId: string,
  importSourceId: string | null,
  range: ParseIcsOptions,
): Promise<StoredCalendarEvent[]> {
  return database.calendarEvent.findMany({
    where: {
      calendarId,
      ...(importSourceId ? { importSourceId } : { importSourceId: null }),
      startAt: { lt: range.to },
      endAt: { gt: range.from },
    },
    select: {
      id: true,
      calendarId: true,
      importSourceId: true,
      externalUid: true,
      title: true,
      description: true,
      location: true,
      startAt: true,
      endAt: true,
      allDay: true,
      recurrenceRule: true,
      recurrenceKey: true,
      recurrenceId: true,
      sequence: true,
      lastModified: true,
      contentHash: true,
      locallyEditedFields: true,
      source: true,
    },
  });
}

function makeClassification(
  incoming: IcsCalendarEvent[],
  importedRows: StoredCalendarEvent[],
  calendarRows: StoredCalendarEvent[],
  range: ParseIcsOptions,
) {
  const existingImported = mapExistingImported(importedRows);
  return {
    existingImported,
    classification: classifyIcsImport({
      incoming,
      existingImported,
      existingCalendar: calendarRows.map((event) => ({
        id: event.id,
        title: event.title,
        startAt: event.startAt,
        endAt: event.endAt,
        source: event.source,
      })),
      range,
    }),
  };
}

async function loadCurrentClassification(
  database: Pick<Prisma.TransactionClient, "calendarEvent">,
  request: ImportRequest,
  context: ImportContext,
  importSourceId: string | null,
  incoming: IcsCalendarEvent[],
) {
  const [importedRows, calendarRows] = await Promise.all([
    importSourceId
      ? getExistingRows(database, request.calendarId, importSourceId, context.range)
      : Promise.resolve([]),
    getExistingRows(database, request.calendarId, null, context.range),
  ]);
  const { existingImported, classification } = makeClassification(
    incoming,
    importedRows,
    calendarRows,
    context.range,
  );
  return { importedRows, classification, existingImported };
}

function parseUploadedFile(request: ImportRequest, context: ImportContext) {
  const parsed = parseIcsCalendar(request.content.toString("utf8"), {
    timezone: context.timezone,
    from: context.range.from,
    to: context.range.to,
  });
  return parsed;
}

export async function previewCalendarIcsImport(request: ImportRequest) {
  const context = await getImportContext(request);
  const parsed = parseUploadedFile(request, context);
  const importSource = await prisma.calendarImportSource.findUnique({
    where: {
      userId_calendarId_name: {
        userId: request.userId,
        calendarId: request.calendarId,
        name: context.name,
      },
    },
    select: { id: true },
  });
  const { importedRows, classification } = await loadCurrentClassification(
    prisma,
    request,
    context,
    importSource?.id ?? null,
    parsed.events,
  );
  return {
    source: { name: context.name, calendarName: context.calendarName },
    range: context.range,
    errors: parsed.errors,
    warnings: parsed.warnings,
    summary: summarize(classification),
    eventsToCreate: classification.created,
    eventsToUpdate: classification.updated,
    unchanged: classification.unchanged,
    stale: classification.stale,
    disappeared: classification.disappeared,
    possibleDuplicates: classification.possibleDuplicates,
    localEditConflicts: localEditConflicts(classification, importedRows),
  };
}

function hasImportErrors(errors: Array<{ reason: string; externalUid: string | null }>): void {
  if (errors.length) {
    throw new ValidationError(
      "No se puede confirmar la importación porque el archivo contiene eventos inválidos.",
      { errors },
    );
  }
}

function updateData(
  incoming: IcsCalendarEvent,
  existing: StoredCalendarEvent,
): Prisma.CalendarEventUpdateManyMutationInput {
  const locallyEdited = new Set(existing.locallyEditedFields);
  return {
    title: locallyEdited.has("title") ? existing.title : incoming.title,
    startAt: locallyEdited.has("startAt") ? existing.startAt : incoming.startAt,
    endAt: locallyEdited.has("endAt") ? existing.endAt : incoming.endAt,
    allDay: locallyEdited.has("allDay") ? existing.allDay : incoming.allDay,
    description: locallyEdited.has("description") ? existing.description : incoming.description,
    location: locallyEdited.has("location") ? existing.location : incoming.location,
    recurrenceRule: incoming.rrule,
    recurrenceId: incoming.recurrenceId,
    sequence: incoming.sequence,
    lastModified: incoming.lastModified,
    contentHash: incoming.contentHash,
  };
}

function createData(
  event: IcsCalendarEvent,
  request: ImportRequest,
  importSourceId: string,
): Prisma.CalendarEventUncheckedCreateInput {
  return {
    id: randomUUID(),
    calendarId: request.calendarId,
    userId: request.userId,
    importSourceId,
    externalUid: event.externalUid,
    recurrenceKey: event.recurrenceKey,
    recurrenceId: event.recurrenceId,
    title: event.title,
    description: event.description,
    location: event.location,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    recurrenceRule: event.rrule,
    source: "external",
    sequence: event.sequence,
    lastModified: event.lastModified,
    contentHash: event.contentHash,
  };
}

function snapshotUndo(
  importedRows: StoredCalendarEvent[],
  classification: IcsImportClassification,
): Prisma.InputJsonObject {
  const updatedKeys = new Set(classification.updated.map(
    (event) => `${event.externalUid}\u0000${event.recurrenceKey}`,
  ));
  return {
    createdEventIds: [],
    beforeEvents: importedRows
      .filter((event) => updatedKeys.has(`${event.externalUid ?? ""}\u0000${event.recurrenceKey}`))
      .map(toUndoEvent),
  };
}

function toUndoEvent(event: StoredCalendarEvent): UndoEvent {
  return {
    ...event,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt.toISOString(),
    recurrenceId: event.recurrenceId?.toISOString() ?? null,
    lastModified: event.lastModified?.toISOString() ?? null,
  };
}

function createdUndoEvent(
  event: IcsCalendarEvent,
  request: ImportRequest,
  importSourceId: string,
  id: string,
): UndoEvent {
  return toUndoEvent({
    id,
    calendarId: request.calendarId,
    importSourceId,
    externalUid: event.externalUid,
    title: event.title,
    description: event.description,
    location: event.location,
    startAt: event.startAt,
    endAt: event.endAt,
    allDay: event.allDay,
    recurrenceRule: event.rrule,
    recurrenceKey: event.recurrenceKey,
    recurrenceId: event.recurrenceId,
    sequence: event.sequence,
    lastModified: event.lastModified,
    contentHash: event.contentHash,
    locallyEditedFields: [],
    source: "external",
  });
}

function updatedUndoEvent(event: IcsCalendarEvent, existing: StoredCalendarEvent): UndoEvent {
  const locallyEdited = new Set(existing.locallyEditedFields);
  return toUndoEvent({
    ...existing,
    title: locallyEdited.has("title") ? existing.title : event.title,
    startAt: locallyEdited.has("startAt") ? existing.startAt : event.startAt,
    endAt: locallyEdited.has("endAt") ? existing.endAt : event.endAt,
    allDay: locallyEdited.has("allDay") ? existing.allDay : event.allDay,
    description: event.description,
    location: event.location,
    recurrenceRule: event.rrule,
    recurrenceId: event.recurrenceId,
    sequence: event.sequence,
    lastModified: event.lastModified,
    contentHash: event.contentHash,
  });
}

function undoEventWhere(event: UndoEvent, userId: string) {
  return {
    id: event.id,
    userId,
    calendarId: event.calendarId,
    importSourceId: event.importSourceId,
    externalUid: event.externalUid,
    title: event.title,
    description: event.description,
    location: event.location,
    startAt: new Date(event.startAt),
    endAt: new Date(event.endAt),
    allDay: event.allDay,
    recurrenceRule: event.recurrenceRule,
    recurrenceKey: event.recurrenceKey,
    recurrenceId: event.recurrenceId ? new Date(event.recurrenceId) : null,
    sequence: event.sequence,
    lastModified: event.lastModified ? new Date(event.lastModified) : null,
    contentHash: event.contentHash,
    locallyEditedFields: { equals: event.locallyEditedFields },
  };
}

function matchesUndoEvent(current: StoredCalendarEvent | null, expected: UndoEvent): boolean {
  if (!current) return false;
  const serialized = toUndoEvent(current);
  return Object.keys(expected).every((key) => (
    JSON.stringify(serialized[key as keyof UndoEvent]) === JSON.stringify(expected[key as keyof UndoEvent])
  ));
}

function restoredEventData(event: UndoEvent): Prisma.CalendarEventUpdateManyMutationInput {
  return {
    title: event.title,
    description: event.description,
    location: event.location,
    startAt: new Date(event.startAt),
    endAt: new Date(event.endAt),
    allDay: event.allDay,
    recurrenceRule: event.recurrenceRule,
    recurrenceId: event.recurrenceId ? new Date(event.recurrenceId) : null,
    sequence: event.sequence,
    lastModified: event.lastModified ? new Date(event.lastModified) : null,
    contentHash: event.contentHash,
    locallyEditedFields: { set: event.locallyEditedFields },
  };
}

function parseStoredSnapshot(payload: Prisma.JsonValue, expectedHash: string): IcsConfirmationResult {
  const stored = storedSnapshotSchema.safeParse(payload);
  if (!stored.success) {
    throw new Error("El snapshot de idempotencia de ICS tiene un formato inválido.", { cause: stored.error });
  }
  if (stored.data.requestHash !== expectedHash) {
    throw new ConflictError("IDEMPOTENCY_KEY_REUSED", "La clave de idempotencia ya se utilizó con otro archivo.");
  }
  return stored.data.result;
}

export async function confirmCalendarIcsImport(
  request: ImportRequest & { idempotencyKey: string; now?: Date },
): Promise<IcsConfirmationResult> {
  const context = await getImportContext(request);
  const parsed = parseUploadedFile(request, context);
  hasImportErrors(parsed.errors);
  const now = request.now ?? new Date();
  const hash = requestHash(request, context.name);

  const applyImport = () => prisma.$transaction(async (transaction) => {
    const sourceWhere = {
      userId_calendarId_name: {
        userId: request.userId,
        calendarId: request.calendarId,
        name: context.name,
      },
    };
    const existingSource = await transaction.calendarImportSource.findUnique({
      where: sourceWhere,
      select: { id: true },
    });
    const existingSnapshot = existingSource
      ? await transaction.calendarImportSnapshot.findUnique({
        where: {
          userId_importSourceId_requestKey: {
            userId: request.userId,
            importSourceId: existingSource.id,
            requestKey: request.idempotencyKey,
          },
        },
        select: { payload: true },
      })
      : null;
    if (existingSnapshot) return parseStoredSnapshot(existingSnapshot.payload, hash);

    const importSource = await transaction.calendarImportSource.upsert({
      where: sourceWhere,
      create: {
        id: randomUUID(),
        userId: request.userId,
        calendarId: request.calendarId,
        name: context.name,
      },
      update: { lastImportedAt: now },
      select: { id: true },
    });
    const snapshotWhere = {
      userId_importSourceId_requestKey: {
        userId: request.userId,
        importSourceId: importSource.id,
        requestKey: request.idempotencyKey,
      },
    };
    const previousSnapshot = await transaction.calendarImportSnapshot.findUnique({
      where: snapshotWhere,
      select: { payload: true },
    });
    if (previousSnapshot) return parseStoredSnapshot(previousSnapshot.payload, hash);

    const { importedRows, classification, existingImported } = await loadCurrentClassification(
      transaction,
      request,
      context,
      importSource.id,
      parsed.events,
    );
    const conflicts = localEditConflicts(classification, importedRows);
    const createdEventIds: string[] = [];
    const afterEvents: UndoEvent[] = [];

    for (const event of classification.created) {
      const created = await transaction.calendarEvent.create({
        data: createData(event, request, importSource.id),
        select: { id: true },
      });
      createdEventIds.push(created.id);
      afterEvents.push(createdUndoEvent(event, request, importSource.id, created.id));
    }

    for (const event of classification.updated) {
      const existing = existingImported.find((item) =>
        item.externalUid === event.externalUid && item.recurrenceKey === event.recurrenceKey,
      );
      if (!existing?.id) throw new ConflictError("ICS_EVENT_CHANGED", "Un evento cambió durante la importación. Vuelve a analizar el archivo.");
      const stored = importedRows.find((item) => item.id === existing.id);
      if (!stored) throw new ConflictError("ICS_EVENT_CHANGED", "Un evento cambió durante la importación. Vuelve a analizar el archivo.");
      const updated = await transaction.calendarEvent.updateMany({
        where: {
          id: stored.id,
          calendarId: request.calendarId,
          importSourceId: importSource.id,
          title: stored.title,
          startAt: stored.startAt,
          endAt: stored.endAt,
          allDay: stored.allDay,
          locallyEditedFields: { equals: stored.locallyEditedFields },
        },
        data: updateData(event, stored),
      });
      if (updated.count !== 1) {
        throw new ConflictError("ICS_EVENT_CHANGED", "Un evento cambió durante la importación. Vuelve a analizar el archivo.");
      }
      afterEvents.push(updatedUndoEvent(event, stored));
    }

    const result: IcsConfirmationResult = {
      importSourceId: importSource.id,
      summary: summarize(classification),
      localEditConflicts: conflicts,
    };
    await transaction.calendarImportSnapshot.create({
      data: {
        id: randomUUID(),
        userId: request.userId,
        importSourceId: importSource.id,
        requestKey: request.idempotencyKey,
        expiresAt: new Date(now.getTime() + ICS_UNDO_RETENTION_DAYS * 86_400_000),
        payload: {
          requestHash: hash,
          result,
          undo: {
            ...snapshotUndo(importedRows, classification),
            createdEventIds,
            afterEvents,
          },
        },
      },
    });
    return result;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await applyImport();
    } catch (error) {
      const retryableRace = error instanceof Prisma.PrismaClientKnownRequestError
        && (error.code === "P2002" || error.code === "P2034");
      if (!retryableRace) throw error;

      const source = await prisma.calendarImportSource.findUnique({
        where: {
          userId_calendarId_name: {
            userId: request.userId,
            calendarId: request.calendarId,
            name: context.name,
          },
        },
        select: { id: true },
      });
      if (source) {
        const snapshot = await prisma.calendarImportSnapshot.findUnique({
          where: {
            userId_importSourceId_requestKey: {
              userId: request.userId,
              importSourceId: source.id,
              requestKey: request.idempotencyKey,
            },
          },
          select: { payload: true },
        });
        if (snapshot) return parseStoredSnapshot(snapshot.payload, hash);
      }

      if (attempt === 2) {
        throw new ConflictError(
          "ICS_IMPORT_CONCURRENT_MODIFICATION",
          "Otra importación modificó estos eventos simultáneamente. Vuelve a intentarlo.",
        );
      }
    }
  }
  throw new Error("La importación ICS agotó los reintentos sin resultado.");
}

export async function undoCalendarIcsImport(request: {
  userId: string;
  calendarId: string;
  requestKey: string;
  now?: Date;
}) {
  const now = request.now ?? new Date();
  return prisma.$transaction(async (transaction) => {
    const snapshot = await transaction.calendarImportSnapshot.findFirst({
      where: {
        userId: request.userId,
        requestKey: request.requestKey,
        importSource: { userId: request.userId, calendarId: request.calendarId },
      },
      select: { id: true, expiresAt: true, payload: true },
    });
    if (!snapshot) throw new NotFoundError("ICS import snapshot");

    const parsedSnapshot = storedSnapshotSchema.safeParse(snapshot.payload);
    if (!parsedSnapshot.success) {
      throw new Error("El snapshot de deshacer de ICS tiene un formato inválido.", { cause: parsedSnapshot.error });
    }
    const undo = parsedSnapshot.data.undo;
    if (undo.completedAt && undo.outcome) return undo.outcome;
    if (snapshot.expiresAt <= now) {
      throw new ConflictError("ICS_UNDO_EXPIRED", "El plazo de 30 días para deshacer esta importación ha terminado.");
    }

    const beforeById = new Map(undo.beforeEvents.map((event) => [event.id, event]));
    const createdIds = new Set(undo.createdEventIds);
    const result = { removed: 0, restored: 0, skipped: 0, skippedEventIds: [] as string[] };

    for (const expected of undo.afterEvents) {
      const current = await transaction.calendarEvent.findFirst({
        where: {
          id: expected.id,
          userId: request.userId,
          calendarId: request.calendarId,
          importSourceId: expected.importSourceId,
        },
        select: {
          id: true,
          calendarId: true,
          importSourceId: true,
          externalUid: true,
          title: true,
          description: true,
          location: true,
          startAt: true,
          endAt: true,
          allDay: true,
          recurrenceRule: true,
          recurrenceKey: true,
          recurrenceId: true,
          sequence: true,
          lastModified: true,
          contentHash: true,
          locallyEditedFields: true,
          source: true,
        },
      });

      if (!matchesUndoEvent(current, expected)) {
        result.skippedEventIds.push(expected.id);
        result.skipped += 1;
        continue;
      }

      if (createdIds.has(expected.id)) {
        const deleted = await transaction.calendarEvent.deleteMany({
          where: undoEventWhere(expected, request.userId),
        });
        if (deleted.count !== 1) {
          result.skippedEventIds.push(expected.id);
          result.skipped += 1;
        } else {
          result.removed += 1;
        }
        continue;
      }

      const before = beforeById.get(expected.id);
      if (!before) {
        result.skippedEventIds.push(expected.id);
        result.skipped += 1;
        continue;
      }
      const restored = await transaction.calendarEvent.updateMany({
        where: undoEventWhere(expected, request.userId),
        data: restoredEventData(before),
      });
      if (restored.count !== 1) {
        result.skippedEventIds.push(expected.id);
        result.skipped += 1;
      } else {
        result.restored += 1;
      }
    }

    await transaction.calendarImportSnapshot.update({
      where: { id: snapshot.id },
      data: {
        payload: {
          ...parsedSnapshot.data,
          undo: {
            ...undo,
            completedAt: now.toISOString(),
            outcome: result,
          },
        },
      },
    });
    return result;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function cleanupExpiredIcsImportSnapshots(now = new Date()): Promise<number> {
  const deleted = await prisma.calendarImportSnapshot.deleteMany({
    where: { expiresAt: { lte: now } },
  });
  return deleted.count;
}
