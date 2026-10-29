import { z } from "zod/v4";

export const goalStatusSchema = z.enum(["active", "completed", "abandoned"]);

export const createGoalSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  title: z.string().min(1).max(200),
  description: z.string().max(2000).optional(),
  targetValue: z.number().optional(),
  currentValue: z.number().optional(),
  unit: z.string().max(40).optional(),
  deadline: z.coerce.date().optional(),
  habitId: z.string().min(1).max(64).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});
export type CreateGoalInput = z.infer<typeof createGoalSchema>;

export const updateGoalSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  targetValue: z.number().nullable().optional(),
  currentValue: z.number().nullable().optional(),
  unit: z.string().max(40).nullable().optional(),
  deadline: z.coerce.date().nullable().optional(),
  status: goalStatusSchema.optional(),
  habitId: z.string().min(1).max(64).nullable().optional(),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
});
export type UpdateGoalInput = z.infer<typeof updateGoalSchema>;

export const listGoalsQuerySchema = z.object({
  status: goalStatusSchema.optional(),
});

export const goalIdParamsSchema = z.object({ id: z.string().min(1).max(64) });

export const linkGoalSchema = z
  .object({
    taskId: z.string().min(1).max(64).optional(),
    habitId: z.string().min(1).max(64).optional(),
  })
  .refine((v) => Boolean(v.taskId) !== Boolean(v.habitId), {
    message: "Provide exactly one of taskId or habitId",
  });
export type LinkGoalInput = z.infer<typeof linkGoalSchema>;
