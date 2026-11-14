import { PrismaClient, TaskStatus, TaskPriority } from "@prisma/client";
import argon2 from "argon2";

const prisma = new PrismaClient();

const DEMO_IDS = {
  project: "00000000-0000-4000-8000-000000000001",
  tasks: [
    "00000000-0000-4000-8000-000000000011",
    "00000000-0000-4000-8000-000000000012",
    "00000000-0000-4000-8000-000000000013",
  ],
  habit: "00000000-0000-4000-8000-000000000021",
  conversation: "00000000-0000-4000-8000-000000000031",
  messages: [
    "00000000-0000-4000-8000-000000000041",
    "00000000-0000-4000-8000-000000000042",
  ],
} as const;

async function main() {
  const passwordHash = await argon2.hash("demo-password-123", { type: argon2.argon2id });

  const existingOrionUser = await prisma.user.findUnique({
    where: { email: "demo@orion.app" },
  });
  const legacyDemoUser = existingOrionUser
    ? null
    : await prisma.user.findUnique({ where: { email: "demo@momentum.app" } });
  const user = existingOrionUser ?? (legacyDemoUser
    ? await prisma.user.update({
        where: { id: legacyDemoUser.id },
        data: { email: "demo@orion.app" },
      })
    : await prisma.user.create({
        data: {
          email: "demo@orion.app",
          passwordHash,
          name: "Sergio (Demo)",
          timezone: "Europe/Madrid",
          locale: "es",
        },
      }));

  const project = await prisma.project.upsert({
    where: { id: DEMO_IDS.project },
    update: {},
    create: {
      id: DEMO_IDS.project,
      userId: user.id,
      name: "ORION",
      description: "Desarrollo del backend de ORION",
      color: "#6366F1",
    },
  });

  const tasks = [
    {
      id: DEMO_IDS.tasks[0],
      userId: user.id,
      projectId: project.id,
      title: "Terminar presupuesto",
      status: TaskStatus.TODO,
      priority: TaskPriority.HIGH,
      dueAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
      estimatedDuration: 60,
    },
    {
      id: DEMO_IDS.tasks[1],
      userId: user.id,
      title: "Llamar a Juan",
      status: TaskStatus.TODO,
      priority: TaskPriority.MEDIUM,
      dueAt: new Date(Date.now() + 1000 * 60 * 60 * 24),
      estimatedDuration: 15,
    },
    {
      id: DEMO_IDS.tasks[2],
      userId: user.id,
      title: "Revisar PRs pendientes",
      status: TaskStatus.COMPLETED,
      priority: TaskPriority.LOW,
      completedAt: new Date(),
    },
  ];
  for (const task of tasks) {
    await prisma.task.upsert({
      where: { id: task.id },
      update: {},
      create: task,
    });
  }

  await prisma.habit.upsert({
    where: { id: DEMO_IDS.habit },
    update: {},
    create: {
      id: DEMO_IDS.habit,
      userId: user.id,
      name: "Beber agua",
      frequency: "daily",
      target: 8,
      unit: "vasos",
      startDate: new Date(),
    },
  });

  const conversation = await prisma.conversation.upsert({
    where: { id: DEMO_IDS.conversation },
    update: {},
    create: { id: DEMO_IDS.conversation, userId: user.id, channel: "web", title: "Primera conversación" },
  });

  await prisma.message.createMany({
    skipDuplicates: true,
    data: [
      {
        id: DEMO_IDS.messages[0],
        conversationId: conversation.id,
        userId: user.id,
        externalMessageId: "orion-demo-seed:user",
        channel: "web",
        role: "user",
        content: "¿Qué tengo hoy?",
      },
      {
        id: DEMO_IDS.messages[1],
        conversationId: conversation.id,
        userId: user.id,
        externalMessageId: "orion-demo-seed:assistant",
        channel: "web",
        role: "assistant",
        content: "Hoy tienes 2 tareas pendientes: Terminar presupuesto y Llamar a Juan.",
      },
    ],
  });

  // eslint-disable-next-line no-console
  console.log(`Seed completado. Usuario demo: ${user.email} / demo-password-123`);
}

main()
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
