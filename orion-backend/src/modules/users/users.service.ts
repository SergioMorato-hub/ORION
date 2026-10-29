import { prisma } from "@/shared/database/prisma.js";
import { NotFoundError, ForbiddenError } from "@/shared/errors/app-error.js";
import { DEFAULT_DASHBOARD_LAYOUT, dashboardLayoutSchema, type DashboardLayout, type UpdateProfileInput } from "./users.schemas.js";

function toPublicUser(user: {
  id: string;
  email: string;
  name: string;
  timezone: string;
  locale: string;
  avatar: string | null;
  status: string;
  createdAt: Date;
  lastLoginAt: Date | null;
}) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    timezone: user.timezone,
    locale: user.locale,
    avatar: user.avatar,
    status: user.status,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

export async function getProfile(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError("User");
  return toPublicUser(user);
}

export async function updateProfile(userId: string, input: UpdateProfileInput) {
  const user = await prisma.user.update({ where: { id: userId }, data: input });
  return toPublicUser(user);
}

export async function listSessions(userId: string) {
  const sessions = await prisma.session.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { id: true, device: true, ip: true, userAgent: true, createdAt: true, expiresAt: true },
  });
  return sessions;
}

/**
 * SECURITY.md: toda query debe estar correctamente scoped por userId —
 * un usuario nunca puede revocar la sesión de otro usuario.
 */
export async function revokeSession(userId: string, sessionId: string): Promise<void> {
  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== userId) {
    // No distinguimos "no existe" de "no es tuya": evita filtrar existencia.
    throw new ForbiddenError("You do not have access to this session");
  }
  await prisma.session.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
}

export async function listExternalAccounts(userId: string) {
  return prisma.externalAccount.findMany({
    where: { userId },
    select: { id: true, provider: true, createdAt: true },
  });
}

export async function getWorkspace(userId: string) {
  const [tasks, projects, habits, goals] = await Promise.all([
    prisma.task.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } }),
    prisma.project.findMany({ where: { userId }, orderBy: { updatedAt: "desc" } }),
    prisma.habit.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: {
        logs: {
          orderBy: { date: "desc" },
          select: { date: true },
        },
      },
    }),
    prisma.goal.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      include: { links: { select: { habitId: true, taskId: true } } },
    }),
  ]);
  return { tasks, projects, habits, goals };
}

export async function getDashboardLayout(userId: string): Promise<DashboardLayout> {
  const preference = await prisma.userPreference.findUnique({
    where: { userId_key: { userId, key: "dashboard.layout" } },
    select: { value: true },
  });
  return preference ? dashboardLayoutSchema.parse(preference.value) : DEFAULT_DASHBOARD_LAYOUT;
}

export async function setDashboardLayout(userId: string, layout: DashboardLayout): Promise<DashboardLayout> {
  const validatedLayout = dashboardLayoutSchema.parse(layout);
  const preference = await prisma.userPreference.upsert({
    where: { userId_key: { userId, key: "dashboard.layout" } },
    create: { userId, key: "dashboard.layout", value: validatedLayout },
    update: { value: validatedLayout },
    select: { value: true },
  });
  return dashboardLayoutSchema.parse(preference.value);
}
