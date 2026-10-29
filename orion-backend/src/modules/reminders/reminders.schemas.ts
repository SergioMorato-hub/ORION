import { z } from "zod/v4";

export const channelSchema = z.enum(["telegram", "whatsapp", "web"]);

export const createReminderSchema = z.object({
  title: z.string().min(1).max(300),
  taskId: z.string().min(1).max(64).optional(),
  remindAt: z.coerce.date(),
  channelPreference: channelSchema.optional(),
});
export type CreateReminderInput = z.infer<typeof createReminderSchema>;

export const updateReminderSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  remindAt: z.coerce.date().optional(),
  channelPreference: channelSchema.nullable().optional(),
});
export type UpdateReminderInput = z.infer<typeof updateReminderSchema>;

export const listRemindersQuerySchema = z.object({
  status: z.enum(["PENDING", "SENT", "FAILED", "CANCELLED"]).optional(),
});

export const reminderIdParamsSchema = z.object({ id: z.string().uuid() });
