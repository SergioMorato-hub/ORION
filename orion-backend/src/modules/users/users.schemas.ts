import { z } from "zod/v4";

// Allow-list explícita de campos editables (SECURITY.md: protección
// contra mass assignment — nunca se hace spread directo del body).
export const updateProfileSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  timezone: z.string().optional(),
  locale: z.string().optional(),
  avatar: z.string().url().nullable().optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const sessionIdParamsSchema = z.object({
  id: z.string().uuid(),
});

export const dashboardWidgetIds = [
  "agenda",
  "habits",
  "pepper",
  "priorities",
  "tasks",
  "projects",
  "weekly",
] as const;

export const dashboardLayoutSchema = z.object({
  order: z.array(z.enum(dashboardWidgetIds)).length(dashboardWidgetIds.length)
    .refine((order) => new Set(order).size === dashboardWidgetIds.length),
  sizes: z.object({
    agenda: z.enum(["normal", "wide"]),
    habits: z.enum(["normal", "wide"]),
    pepper: z.enum(["normal", "wide"]),
    priorities: z.enum(["normal", "wide"]),
    tasks: z.enum(["normal", "wide"]),
    projects: z.enum(["normal", "wide"]),
    weekly: z.enum(["normal", "wide"]),
  }).strict(),
  iosStyle: z.boolean(),
}).strict();
export type DashboardLayout = z.infer<typeof dashboardLayoutSchema>;

export const DEFAULT_DASHBOARD_LAYOUT: DashboardLayout = {
  order: ["agenda", "pepper", "priorities", "habits", "tasks", "projects", "weekly"],
  sizes: {
    agenda: "normal",
    habits: "normal",
    pepper: "normal",
    priorities: "normal",
    tasks: "normal",
    projects: "normal",
    weekly: "normal",
  },
  iosStyle: false,
};
