import type { Prisma } from "@prisma/client";
import { ValidationError } from "@/shared/errors/app-error.js";
import { ConflictError } from "@/shared/errors/app-error.js";
import { localDateTimeToInstant, startOfDayInTimezone } from "@/shared/datetime/timezone.js";

const weekdayNumber: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

export type CreateRecurringTaskInput = {
  idempotencyKey?: string;
  title: string;
  startDate: string;
  weekdays: Array<keyof typeof weekdayNumber>;
  startTime: string;
  endTime: string;
  timezone: string;
  description?: string;
  projectId?: string;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
} & (
  | { recurrenceWeeks: number; endDate?: never }
  | { endDate: string; recurrenceWeeks?: never }
);

export function recurringTaskOccurrences(input: CreateRecurringTaskInput) {
  if (input.endTime <= input.startTime) {
    throw new ValidationError("La hora de finalización debe ser posterior a la de inicio.");
  }
  const start = new Date(`${input.startDate}T00:00:00.000Z`);
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== input.startDate) {
    throw new ValidationError("La fecha de inicio recurrente no es válida.");
  }
  let dayCount: number;
  let endExclusiveDate: string;
  if (input.endDate !== undefined) {
    const end = new Date(`${input.endDate}T00:00:00.000Z`);
    if (!Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== input.endDate) {
      throw new ValidationError("La fecha final recurrente no es válida.");
    }
    dayCount = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
    if (dayCount < 1 || dayCount > 366) {
      throw new ValidationError("La duración recurrente debe estar entre 1 y 366 días.");
    }
    const endExclusive = new Date(end.getTime());
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    endExclusiveDate = endExclusive.toISOString().slice(0, 10);
  } else {
    if (!Number.isInteger(input.recurrenceWeeks) || input.recurrenceWeeks < 1 || input.recurrenceWeeks > 52) {
      throw new ValidationError("La duración recurrente debe ser de 1 a 52 semanas.");
    }
    dayCount = input.recurrenceWeeks * 7;
    const endExclusive = new Date(start.getTime());
    endExclusive.setUTCDate(endExclusive.getUTCDate() + dayCount);
    endExclusiveDate = endExclusive.toISOString().slice(0, 10);
  }
  const selectedWeekdays = new Set(input.weekdays.map((weekday) => weekdayNumber[weekday]));
  if (!selectedWeekdays.size || [...selectedWeekdays].some((day) => day === undefined)) {
    throw new ValidationError("Selecciona al menos un día válido para la recurrencia.");
  }

  const occurrences: Array<{ dueAt: Date; endAt: Date }> = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    const date = new Date(start.getTime());
    date.setUTCDate(date.getUTCDate() + offset);
    if (!selectedWeekdays.has(date.getUTCDay())) continue;
    const localDate = date.toISOString().slice(0, 10);
    const dueAt = localDateTimeToInstant(localDate, input.startTime, input.timezone);
    const endAt = localDateTimeToInstant(localDate, input.endTime, input.timezone);
    if (!dueAt || !endAt) {
      throw new ValidationError(`El horario local ${localDate} ${input.startTime}–${input.endTime} no existe por el cambio horario.`);
    }
    if (endAt <= dueAt) throw new ValidationError("La hora de finalización debe ser posterior a la de inicio.");
    occurrences.push({ dueAt, endAt });
  }
  if (!occurrences.length) {
    throw new ValidationError("La recurrencia no contiene ninguna fecha de ejecución.");
  }
  const finalIncludedDate = new Date(`${endExclusiveDate}T00:00:00.000Z`);
  finalIncludedDate.setUTCDate(finalIncludedDate.getUTCDate() - 1);
  return {
    occurrences,
    start: startOfDayInTimezone(new Date(`${input.startDate}T12:00:00.000Z`), input.timezone),
    endExclusive: startOfDayInTimezone(new Date(`${endExclusiveDate}T12:00:00.000Z`), input.timezone),
    finalIncludedDate: finalIncludedDate.toISOString().slice(0, 10),
    endExclusiveDate,
  };
}

export async function createRecurringTaskInTransaction(
  tx: Pick<Prisma.TransactionClient, "recurringRule" | "task" | "project">,
  userId: string,
  input: CreateRecurringTaskInput,
) {
  if (input.idempotencyKey) {
    const existingRule = await tx.recurringRule.findUnique({ where: { id: input.idempotencyKey } });
    if (existingRule) {
      const existingTasks = await tx.task.findMany({
        where: { userId, recurringRuleId: existingRule.id },
        orderBy: { dueAt: "asc" },
      });
      if (!existingTasks.length) {
        throw new ConflictError("RECURRING_REQUEST_CONFLICT", "La clave de recurrencia ya está asociada a otra cuenta.");
      }
      return { rule: existingRule, tasks: existingTasks };
    }
  }
  const { occurrences, start, endExclusive, finalIncludedDate, endExclusiveDate } = recurringTaskOccurrences(input);
  if (input.projectId) {
    const project = await tx.project.findUnique({ where: { id: input.projectId } });
    if (!project || project.userId !== userId) {
      throw new ValidationError("El proyecto seleccionado no existe.");
    }
  }
  const weekdays = [...new Set(input.weekdays)].sort((a, b) => weekdayNumber[a]! - weekdayNumber[b]!);
  const rule = await tx.recurringRule.create({
    data: {
      ...(input.idempotencyKey ? { id: input.idempotencyKey } : {}),
      rrule: `FREQ=WEEKLY;BYDAY=${weekdays.join(",")};UNTIL=${finalIncludedDate.replaceAll("-", "")}`,
      humanReadable: input.recurrenceWeeks
        ? `Cada ${weekdays.join(", ")} de ${input.startTime} a ${input.endTime}, durante ${input.recurrenceWeeks} semanas`
        : `Cada ${weekdays.join(", ")} de ${input.startTime} a ${input.endTime}, hasta ${finalIncludedDate}`,
      timezone: input.timezone,
      startDate: start,
      endDate: endExclusive,
    },
  });
  const createdTasks = [];
  for (const occurrence of occurrences) {
    createdTasks.push(await tx.task.create({
      data: {
        userId,
        title: input.title,
        description: input.description,
        projectId: input.projectId,
        priority: input.priority,
        dueAt: occurrence.dueAt,
        endAt: occurrence.endAt,
        estimatedDuration: (occurrence.endAt.getTime() - occurrence.dueAt.getTime()) / 60_000,
        recurringRuleId: rule.id,
      },
    }));
  }
  if (createdTasks.length !== occurrences.length) {
    throw new Error("Recurring task creation did not persist all calculated occurrences");
  }
  return { rule, tasks: createdTasks };
}
