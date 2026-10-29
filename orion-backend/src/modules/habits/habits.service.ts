import { prisma } from "@/shared/database/prisma.js";
import { ConflictError, NotFoundError } from "@/shared/errors/app-error.js";
import { eventBus } from "@/shared/events/event-bus.js";
import { startOfDayInTimezone } from "@/shared/datetime/timezone.js";
import { calculateStreak } from "./streak.js";
import type { CreateHabitInput, UpdateHabitInput, LogHabitInput } from "./habits.schemas.js";

async function getOwnedHabitOrThrow(userId: string, habitId: string) {
  const habit = await prisma.habit.findUnique({ where: { id: habitId } });
  if (!habit || habit.userId !== userId) {
    throw new NotFoundError("Habit");
  }
  return habit;
}

async function resolveUserTimezone(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) throw new NotFoundError("User");
  return user.timezone;
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function listHabits(userId: string, active?: boolean) {
  return prisma.habit.findMany({
    where: { userId, active },
    orderBy: { createdAt: "desc" },
  });
}

export async function getHabit(userId: string, habitId: string) {
  return getOwnedHabitOrThrow(userId, habitId);
}

export async function createHabit(userId: string, input: CreateHabitInput) {
  if (input.id) {
    const existing = await prisma.habit.findUnique({ where: { id: input.id } });
    if (existing) {
      if (existing.userId !== userId) throw new ConflictError("RESOURCE_ID_CONFLICT", "El identificador de hábito ya está en uso.");
      return existing;
    }
  }
  return prisma.habit.create({
    data: { userId, ...input, startDate: input.startDate ?? new Date() },
  });
}

export async function updateHabit(userId: string, habitId: string, input: UpdateHabitInput) {
  await getOwnedHabitOrThrow(userId, habitId);
  return prisma.habit.update({ where: { id: habitId }, data: input });
}

export async function deleteHabit(userId: string, habitId: string) {
  await getOwnedHabitOrThrow(userId, habitId);
  await prisma.habit.delete({ where: { id: habitId } });
}

/**
 * Registra el cumplimiento de un hábito para un día. "Hoy" se resuelve en
 * el timezone del usuario cuando no se especifica `date` explícitamente
 * (ARCHITECTURE.md §18). Usa upsert porque HabitLog(habitId, date) es
 * UNIQUE — registrar el mismo día dos veces actualiza el valor, no duplica.
 */
export async function logHabit(userId: string, habitId: string, input: LogHabitInput) {
  await getOwnedHabitOrThrow(userId, habitId);

  let date = input.date;
  if (!date) {
    const timezone = await resolveUserTimezone(userId);
    date = startOfDayInTimezone(new Date(), timezone);
  }

  const log = await prisma.habitLog.upsert({
    where: { habitId_date: { habitId, date } },
    update: { completedAt: new Date(), value: input.value },
    create: { habitId, date, completedAt: new Date(), value: input.value },
  });

  eventBus.emit("habit.completed", userId, { habitId, date: toDateOnly(date) });
  return log;
}

export async function deleteHabitLog(userId: string, habitId: string, date: Date) {
  await getOwnedHabitOrThrow(userId, habitId);
  await prisma.habitLog.deleteMany({ where: { habitId, date } });
}

export async function listHabitLogs(userId: string, habitId: string, from?: Date, to?: Date) {
  await getOwnedHabitOrThrow(userId, habitId);
  return prisma.habitLog.findMany({
    where: { habitId, date: { gte: from, lte: to } },
    orderBy: { date: "desc" },
  });
}

export async function getHabitStreak(userId: string, habitId: string): Promise<number> {
  await getOwnedHabitOrThrow(userId, habitId);
  const timezone = await resolveUserTimezone(userId);
  const today = toDateOnly(startOfDayInTimezone(new Date(), timezone));

  const logs = await prisma.habitLog.findMany({ where: { habitId }, select: { date: true } });
  const loggedDates = logs.map((l: { date: Date }) => toDateOnly(l.date));

  return calculateStreak(loggedDates, today);
}