import { z } from "zod/v4";

export const createHabitSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  frequency: z.string().min(1).max(120), // ej. "daily", "4x/week" — ver DATABASE.md
  target: z.number().positive().optional(),
  unit: z.string().max(40).optional(),
  startDate: z.coerce.date().optional(),
  preferredTime: z.string().max(20).nullable().optional(), // "HH:MM"
  icon: z.string().max(40).optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});
export type CreateHabitInput = z.infer<typeof createHabitSchema>;

export const updateHabitSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).nullable().optional(),
  frequency: z.string().min(1).max(120).optional(),
  target: z.number().positive().nullable().optional(),
  unit: z.string().max(40).nullable().optional(),
  active: z.boolean().optional(),
  preferredTime: z.string().max(20).nullable().optional(),
  icon: z.string().max(40).optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});
export type UpdateHabitInput = z.infer<typeof updateHabitSchema>;

export const listHabitsQuerySchema = z.object({
  active: z.coerce.boolean().optional(),
});

export const habitIdParamsSchema = z.object({ id: z.string().min(1).max(64) });

export const logHabitSchema = z.object({
  date: z.coerce.date().optional(), // por defecto, hoy (en timezone del usuario)
  value: z.number().optional(), // para hábitos cuantificables, ej. "6 vasos"
});
export type LogHabitInput = z.infer<typeof logHabitSchema>;

export const listHabitLogsQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
