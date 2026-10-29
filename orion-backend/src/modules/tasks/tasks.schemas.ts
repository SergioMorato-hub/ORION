import { z } from "zod/v4";

export const taskStatusSchema = z.enum(["TODO", "IN_PROGRESS", "COMPLETED", "ARCHIVED"]);
export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]);
const subtaskSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(300),
  done: z.boolean(),
});

export const createTaskSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  title: z.string().min(1).max(300),
  description: z.string().max(5000).nullable().optional(),
  projectId: z.string().min(1).max(64).nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueAt: z.coerce.date().nullable().optional(),
  endAt: z.coerce.date().nullable().optional(),
  estimatedDuration: z.number().int().positive().max(24 * 60).nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  subtasks: z.array(subtaskSchema).max(100).optional(),
}).refine((task) => !task.endAt || Boolean(task.dueAt && task.endAt > task.dueAt), {
  message: "La hora de finalización debe ser posterior a la de inicio.",
  path: ["endAt"],
});
export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export const createRecurringTaskSchema = z.object({
  idempotencyKey: z.string().min(1).max(64).optional(),
  title: z.string().trim().min(1).max(300),
  description: z.string().max(5000).optional(),
  projectId: z.string().min(1).max(64).optional(),
  priority: taskPrioritySchema.optional(),
  startDate: z.string().date(),
  endDate: z.string().date(),
  weekdays: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).min(1).max(7),
  startTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  endTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
}).strict();

export const updateTaskSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  description: z.string().max(5000).nullable().optional(),
  projectId: z.string().min(1).max(64).nullable().optional(),
  status: taskStatusSchema.optional(),
  priority: taskPrioritySchema.optional(),
  dueAt: z.coerce.date().nullable().optional(),
  endAt: z.coerce.date().nullable().optional(),
  estimatedDuration: z.number().int().positive().max(24 * 60).nullable().optional(),
  completedAt: z.coerce.date().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  subtasks: z.array(subtaskSchema).max(100).optional(),
}).refine((task) =>
  task.dueAt === undefined || task.endAt === undefined || task.dueAt === null ||
  task.endAt === null || task.endAt > task.dueAt,
{
  message: "La hora de finalización debe ser posterior a la de inicio.",
  path: ["endAt"],
});
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

export const listTasksQuerySchema = z.object({
  status: taskStatusSchema.optional(),
  projectId: z.string().min(1).max(64).optional(),
  dueBefore: z.coerce.date().optional(),
  dueAfter: z.coerce.date().optional(),
});
export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;

export const taskIdParamsSchema = z.object({ id: z.string().min(1).max(64) });

export const bulkDeleteTasksSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  confirm: z.boolean().optional().default(false),
});
