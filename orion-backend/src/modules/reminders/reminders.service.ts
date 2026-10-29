import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError } from "@/shared/errors/app-error.js";
import type { CreateReminderInput, UpdateReminderInput } from "./reminders.schemas.js";

async function getOwnedReminderOrThrow(userId: string, reminderId: string) {
  const reminder = await prisma.reminder.findUnique({ where: { id: reminderId } });
  if (!reminder || reminder.userId !== userId) {
    throw new NotFoundError("Reminder");
  }
  return reminder;
}

async function assertTaskBelongsToUser(userId: string, taskId: string | null | undefined) {
  if (!taskId) return;
  const task = await prisma.task.findUnique({ where: { id: taskId } });
  if (!task || task.userId !== userId) throw new NotFoundError("Task");
}

export async function listReminders(userId: string, status?: "PENDING" | "SENT" | "FAILED" | "CANCELLED") {
  return prisma.reminder.findMany({ where: { userId, status }, orderBy: { remindAt: "asc" } });
}

export async function getReminder(userId: string, reminderId: string) {
  return getOwnedReminderOrThrow(userId, reminderId);
}

/**
 * Fase 4: solo persiste el Reminder. El disparo real hacia
 * Telegram/WhatsApp/Web (NotificationChannel) y el worker que lo procesa
 * en su remindAt llegan en Fase 5/6/7 (ROADMAP: "enviar recordatorios" es
 * un job en segundo plano, nunca síncrono en la petición HTTP).
 */
export async function createReminder(userId: string, input: CreateReminderInput) {
  await assertTaskBelongsToUser(userId, input.taskId);
  return prisma.reminder.create({ data: { userId, ...input } });
}

export async function updateReminder(userId: string, reminderId: string, input: UpdateReminderInput) {
  const existing = await getOwnedReminderOrThrow(userId, reminderId);
  if (existing.status !== "PENDING") {
    throw new NotFoundError("Reminder"); // un reminder ya enviado/cancelado no se edita
  }
  return prisma.reminder.update({ where: { id: reminderId }, data: input });
}

export async function cancelReminder(userId: string, reminderId: string) {
  await getOwnedReminderOrThrow(userId, reminderId);
  return prisma.reminder.update({ where: { id: reminderId }, data: { status: "CANCELLED" } });
}

export async function deleteReminder(userId: string, reminderId: string) {
  await getOwnedReminderOrThrow(userId, reminderId);
  await prisma.reminder.delete({ where: { id: reminderId } });
}
