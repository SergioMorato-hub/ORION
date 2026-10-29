import { z } from "zod/v4";

export const telegramUpdateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      message_id: z.number().int(),
      date: z.number().int().optional(),
      text: z.string().max(4096).optional(),
      from: z.object({ id: z.number().int() }).passthrough(),
      chat: z.object({
        id: z.number().int(),
        type: z.string(),
      }).passthrough(),
    })
    .passthrough()
    .optional(),
}).passthrough();

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;
