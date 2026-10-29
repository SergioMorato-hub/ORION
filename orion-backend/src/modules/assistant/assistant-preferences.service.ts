import { z } from "zod/v4";
import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError } from "@/shared/errors/app-error.js";

export const assistantPreferenceKeys = [
  "assistant.response_style",
  "assistant.default_task_duration",
  "assistant.preferred_workout_time",
  "assistant.prefers_morning_work",
] as const;

export const assistantPreferenceKeySchema = z.enum(assistantPreferenceKeys);
export type AssistantPreferenceKey = z.infer<typeof assistantPreferenceKeySchema>;

export const assistantPreferenceSchemas = {
  "assistant.response_style": z.string().trim().min(1).max(80),
  "assistant.default_task_duration": z.number().int().min(1).max(1440),
  "assistant.preferred_workout_time": z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  "assistant.prefers_morning_work": z.boolean(),
} as const;

export function assistantPreferenceValueSchema(key: AssistantPreferenceKey) {
  return assistantPreferenceSchemas[key];
}

export async function listAssistantPreferences(userId: string) {
  const rows = await prisma.userPreference.findMany({
    where: { userId, key: { in: [...assistantPreferenceKeys] } },
    orderBy: { updatedAt: "desc" },
    select: { key: true, value: true, updatedAt: true },
  });

  return rows.map((row) => {
    const key = assistantPreferenceKeySchema.parse(row.key);
    return {
      key,
      value: assistantPreferenceSchemas[key].parse(row.value),
      updatedAt: row.updatedAt,
    };
  });
}

export async function setAssistantPreference(
  userId: string,
  key: AssistantPreferenceKey,
  value: unknown,
) {
  const validatedValue = assistantPreferenceSchemas[key].parse(value);
  return prisma.userPreference.upsert({
    where: { userId_key: { userId, key } },
    create: { userId, key, value: validatedValue },
    update: { value: validatedValue },
    select: { key: true, value: true, updatedAt: true },
  });
}

export async function deleteAssistantPreference(userId: string, key: AssistantPreferenceKey) {
  const result = await prisma.userPreference.deleteMany({ where: { userId, key } });
  if (result.count === 0) throw new NotFoundError("Assistant preference");
}
