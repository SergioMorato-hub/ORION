import type { Prisma } from "@prisma/client";
import { getTimezoneOffsetMinutes, startOfDayInTimezone, startOfNextDayInTimezone } from "@/shared/datetime/timezone.js";
import { createLLMProvider } from "./provider-factory.js";
import {
  interpretAssistantFollowUp,
  interpretMessage,
  type AssistantIntent,
} from "./intent-parser.js";
import type { AssistantInterpretationContext } from "./intent-parser.js";
import type { LLMProvider } from "./llm-provider.js";
import { runAdaptiveAssistantCycle, type AdaptiveStepResult } from "./adaptive-cycle.js";
import { planTasks } from "./planning-engine.js";
import {
  completeTaskInTransaction,
  createTaskInTransaction,
  deleteTaskInTransaction,
  updateTaskInTransaction,
} from "@/modules/tasks/tasks.service.js";
import { createRecurringTaskInTransaction } from "@/modules/tasks/recurring-tasks.service.js";
import { ConflictError, ValidationError } from "@/shared/errors/app-error.js";
import {
  conflictSummary,
  findNextFreeCalendarSlot,
  formatCalendarSlot,
  getCalendarConflictsForPeriod,
} from "./calendar-assistant.service.js";
import { taskCalendarEndAt } from "@/shared/calendar/calendar-domain.js";
import { startOfLocalDateInTimezone } from "@/shared/datetime/timezone.js";

export type AssistantDomainEvent =
  | { name: "task.created"; data: { taskId: string; title: string } }
  | { name: "task.updated"; data: { taskId: string } }
  | { name: "task.completed"; data: { taskId: string; title: string } }
  | { name: "task.deleted"; data: { taskId: string } }
  | { name: "habit.completed"; data: { habitId: string; date: string } };

type AssistantExecutionResult = {
  response: string;
  createdTask?: { id: string; title: string };
  events?: AssistantDomainEvent[];
  writeEvidence?: Array<{ entity: "project" | "habit"; id: string; name: string }>;
  scheduleEvidence?: Array<{ taskId: string; dueAt: Date; endAt: Date }>;
};

export async function interpretAssistantMessage(
  message: string,
  provider?: LLMProvider,
  context?: AssistantInterpretationContext,
): Promise<AssistantIntent> {
  const activeProvider = provider ?? createLLMProvider();
  return interpretMessage(message, activeProvider, context);
}

export async function continueAssistantTurn(
  originalMessage: string,
  initialIntent: AssistantIntent,
  context: AssistantInterpretationContext,
  execute: (intent: AssistantIntent) => Promise<AdaptiveStepResult>,
  provider?: LLMProvider,
  logger?: (error: unknown, stage: "tool_execution" | "follow_up_planning") => void,
  startedAt?: number,
) {
  const activeProvider = provider ?? createLLMProvider();
  return runAdaptiveAssistantCycle({
    originalMessage,
    initialIntent,
    context,
    execute,
    logger,
    startedAt,
    adaptive: initialIntent.type !== "execute_plan",
    planNext: (previous, signal) => interpretAssistantFollowUp(
      originalMessage,
      { ...context, signal },
      previous,
      activeProvider,
    ),
  });
}

export async function executeAssistantIntent(
  tx: Prisma.TransactionClient,
  userId: string,
  intent: AssistantIntent,
  now = new Date(),
  originalMessage = "",
): Promise<AssistantExecutionResult> {
  if (intent.type === "text") return { response: intent.text };
  if (intent.type === "ask_clarification") return { response: intent.input.question };
  if (intent.type === "cancel_pending_operation") return { response: "He cancelado la operación pendiente." };
  if (intent.type === "unknown") {
    return { response: "Puedo ayudarte con tareas, proyectos, hábitos y la planificación del día." };
  }
  if (intent.type === "execute_plan") {
    const results = [];
    const events: AssistantDomainEvent[] = [];
    const writeEvidence: NonNullable<AssistantExecutionResult["writeEvidence"]> = [];
    const scheduleEvidence: NonNullable<AssistantExecutionResult["scheduleEvidence"]> = [];
    for (const step of intent.input.steps) {
      const result = await executeAssistantIntent(tx, userId, step, now, originalMessage);
      results.push(result.response);
      events.push(...(result.events ?? []));
      writeEvidence.push(...(result.writeEvidence ?? []));
      scheduleEvidence.push(...(result.scheduleEvidence ?? []));
    }
    return { response: results.join("\n"), events, writeEvidence, scheduleEvidence };
  }

  if (intent.type === "create_task") {
    const task = await createTaskInTransaction(tx, userId, {
        title: intent.input.title,
        description: intent.input.description,
        priority: intent.input.priority,
        dueAt: intent.input.dueAt ? new Date(intent.input.dueAt) : undefined,
        endAt: intent.input.endAt ? new Date(intent.input.endAt) : undefined,
        estimatedDuration: intent.input.estimatedDuration,
    });
    return {
      response: `He añadido la tarea «${task.title}».`,
      createdTask: { id: task.id, title: task.title },
      events: [{ name: "task.created", data: { taskId: task.id, title: task.title } }],
    };
  }

  const user = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  if (!user) throw new Error("Telegram account is not linked to an active user");

  if (intent.type === "get_calendar_conflicts") {
    const period = intent.input.period ?? "week";
    const result = await getCalendarConflictsForPeriod(
      tx,
      userId,
      now,
      user.timezone,
      period,
      intent.input.date,
    );
    if (!result.conflicts.length) {
      return { response: period === "week" ? "No hay solapes esta semana." : "No hay solapes ese día." };
    }
    const lines = conflictSummary(result.conflicts, user.timezone);
    const periodLabel = period === "week"
      ? `la semana del ${new Intl.DateTimeFormat("es-ES", {
        timeZone: user.timezone,
        dateStyle: "long",
      }).format(result.from)}`
      : new Intl.DateTimeFormat("es-ES", {
        timeZone: user.timezone,
        dateStyle: "long",
      }).format(result.from);
    return {
      response: `He encontrado ${result.conflicts.length} ${result.conflicts.length === 1 ? "solape" : "solapes"} en ${periodLabel}:\n${lines.join("\n")}${result.conflicts.length > lines.length ? `\n… y ${result.conflicts.length - lines.length} más.` : ""}`,
    };
  }

  if (intent.type === "find_free_slot") {
    const todayDate = new Intl.DateTimeFormat("en-CA", {
      timeZone: user.timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const requestedDate = intent.input.date ?? todayDate;
    if (requestedDate < todayDate) {
      return { response: "Esa fecha ya pasó. Indica hoy o una fecha futura para buscar disponibilidad." };
    }
    const dayStart = startOfLocalDateInTimezone(requestedDate, user.timezone);
    const from = requestedDate === todayDate && now > dayStart ? now : dayStart;
    const result = await findNextFreeCalendarSlot(
      tx,
      userId,
      user.timezone,
      from,
      intent.input.durationMinutes,
    );
    if (!result.hasWorkingHours) {
      return { response: "No encuentro horario de trabajo configurado en los próximos 14 días. Configúralo primero en disponibilidad." };
    }
    if (!result.slot) {
      return { response: `No encuentro un hueco de ${intent.input.durationMinutes} minutos en los próximos 14 días con el horario configurado.` };
    }
    return { response: `El primer hueco disponible de ${intent.input.durationMinutes} minutos es ${formatCalendarSlot(result.slot, user.timezone)}.` };
  }

  if (intent.type === "reschedule_task_to_next_free_slot") {
    const matches = await tx.task.findMany({
      where: {
        userId,
        title: intent.input.taskTitle,
        status: { in: ["TODO", "IN_PROGRESS"] },
      },
      take: 2,
      select: {
        id: true,
        title: true,
        dueAt: true,
        endAt: true,
        estimatedDuration: true,
        status: true,
        updatedAt: true,
      },
    });
    if (!matches.length) return { response: `No encuentro la tarea pendiente «${intent.input.taskTitle}».` };
    if (matches.length > 1) return { response: "Hay varias tareas con ese título. ¿Puedes indicar cuál quieres mover?" };
    const task = matches[0]!;
    const existingEndAt = taskCalendarEndAt(task);
    const durationMinutes = task.dueAt && existingEndAt
      ? Math.round((existingEndAt.getTime() - task.dueAt.getTime()) / 60_000)
      : task.estimatedDuration;
    if (!durationMinutes || durationMinutes < 1 || durationMinutes > 1440) {
      return { response: `«${task.title}» no tiene una duración programada. Indícame cuánto dura antes de moverla.` };
    }
    const from = task.dueAt && existingEndAt && existingEndAt > now ? existingEndAt : now;
    const result = await findNextFreeCalendarSlot(
      tx,
      userId,
      user.timezone,
      from,
      durationMinutes,
      task.id,
    );
    if (!result.hasWorkingHours) {
      return { response: "No puedo moverla: no hay horario de trabajo configurado en los próximos 14 días." };
    }
    if (!result.slot) {
      return { response: `No encuentro un hueco de ${durationMinutes} minutos para «${task.title}» en los próximos 14 días.` };
    }
    const updated = await tx.task.updateMany({
      where: {
        id: task.id,
        userId,
        status: task.status,
        dueAt: task.dueAt,
        endAt: task.endAt,
        estimatedDuration: task.estimatedDuration,
        updatedAt: task.updatedAt,
      },
      data: { dueAt: result.slot.startAt, endAt: result.slot.endAt },
    });
    if (updated.count !== 1) {
      throw new ConflictError("TASK_MODIFIED", "La tarea cambió en otro dispositivo. Actualiza el calendario e inténtalo de nuevo.");
    }
    return {
      response: `He movido «${task.title}» al próximo hueco libre: ${formatCalendarSlot(result.slot, user.timezone)}.`,
      events: [{ name: "task.updated", data: { taskId: task.id } }],
      scheduleEvidence: [{ taskId: task.id, dueAt: result.slot.startAt, endAt: result.slot.endAt }],
    };
  }

  if (intent.type === "create_recurring_task") {
    if (intent.input.timezone !== user.timezone) {
      throw new ValidationError("La zona horaria de la tarea recurrente debe coincidir con la configurada para tu cuenta.");
    }
    const { endDate, recurrenceWeeks, ...recurringFields } = intent.input;
    const result = await createRecurringTaskInTransaction(
      tx,
      userId,
      endDate
        ? { ...recurringFields, endDate }
        : { ...recurringFields, recurrenceWeeks: recurrenceWeeks! },
    );
    const firstTask = result.tasks[0]!;
    return {
      response: `He creado la tarea recurrente «${firstTask.title}» con ${result.tasks.length} ocurrencias.`,
      createdTask: { id: firstTask.id, title: firstTask.title },
      events: result.tasks.map((task) => ({
        name: "task.created" as const,
        data: { taskId: task.id, title: task.title },
      })),
    };
  }

  if (intent.type === "create_project") {
    const project = await tx.project.create({
      data: { userId, name: intent.input.name, description: intent.input.description },
      select: { id: true, name: true },
    });
    return {
      response: `He creado el proyecto «${project.name}».`,
      writeEvidence: [{ entity: "project", id: project.id, name: project.name }],
    };
  }

  if (intent.type === "list_projects") {
    const projects = await tx.project.findMany({
      where: { userId, status: intent.input.status },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { name: true, status: true },
    });
    if (!projects.length) return { response: "No tienes proyectos." };
    return { response: `Tus proyectos:\n${projects.map((project) => `• ${project.name} (${project.status})`).join("\n")}` };
  }

  if (intent.type === "list_habits") {
    const habits = await tx.habit.findMany({
      where: { userId, active: true },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { name: true, frequency: true, target: true, unit: true, preferredTime: true },
    });
    if (!habits.length) return { response: "No tienes hábitos activos." };
    return {
      response: `Tus hábitos activos:\n${habits.map((habit) =>
        `• ${habit.name} (${habit.frequency}${habit.target ? `, objetivo ${habit.target}${habit.unit ? ` ${habit.unit}` : ""}` : ""}${habit.preferredTime ? `, a las ${habit.preferredTime}` : ""})`,
      ).join("\n")}`,
    };
  }

  if (intent.type === "create_habit") {
    const habit = await tx.habit.create({
      data: {
        userId,
        name: intent.input.name,
        description: intent.input.description,
        frequency: intent.input.frequency,
        startDate: now,
        target: intent.input.target,
        unit: intent.input.unit,
        preferredTime: intent.input.preferredTime,
      },
      select: { id: true, name: true },
    });
    return {
      response: `He creado el hábito «${habit.name}».`,
      writeEvidence: [{ entity: "habit", id: habit.id, name: habit.name }],
    };
  }

  if (intent.type === "complete_habit") {
    const matches = await tx.habit.findMany({
      where: { userId, name: intent.input.habitName, active: true },
      take: 2,
      select: { id: true, name: true },
    });
    if (!matches.length) return { response: `No encuentro el hábito «${intent.input.habitName}».` };
    if (matches.length > 1) return { response: "Hay varios hábitos con ese nombre. ¿Cuál quieres completar?" };

    const date = startOfDayInTimezone(now, user.timezone);
    await tx.habitLog.upsert({
      where: { habitId_date: { habitId: matches[0]!.id, date } },
      update: { completedAt: now, value: intent.input.value },
      create: { habitId: matches[0]!.id, date, completedAt: now, value: intent.input.value },
    });
    return {
      response: `He registrado «${matches[0]!.name}» como completado hoy.`,
      events: [{ name: "habit.completed", data: { habitId: matches[0]!.id, date: date.toISOString().slice(0, 10) } }],
    };
  }

  if (intent.type === "get_statistics") {
    const [pending, completed, overdue] = await Promise.all([
      tx.task.count({ where: { userId, status: { in: ["TODO", "IN_PROGRESS"] } } }),
      tx.task.count({ where: { userId, status: "COMPLETED" } }),
      tx.task.count({
        where: {
          userId,
          status: { in: ["TODO", "IN_PROGRESS"] },
          dueAt: { lt: startOfDayInTimezone(now, user.timezone) },
        },
      }),
    ]);
    return { response: `Resumen: ${pending} tareas pendientes, ${completed} completadas y ${overdue} vencidas.` };
  }

  if (intent.type === "get_schedule" || intent.type === "plan_day") {
    const selectedDay = intent.input.date
      ? new Date(`${intent.input.date}T12:00:00.000Z`)
      : now;
    if (intent.input.date && selectedDay.toISOString().slice(0, 10) !== intent.input.date) {
      return { response: "La fecha indicada no es válida." };
    }
    const dayStart = startOfDayInTimezone(selectedDay, user.timezone);
    const nextDay = startOfNextDayInTimezone(selectedDay, user.timezone);
    const formatTime = (date: Date) => new Intl.DateTimeFormat("es-ES", {
      timeZone: user.timezone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);

    if (intent.type === "get_schedule") {
      const [tasks, calendars] = await Promise.all([
        tx.task.findMany({
          where: { userId, dueAt: { gte: dayStart, lt: nextDay }, status: { in: ["TODO", "IN_PROGRESS"] } },
          orderBy: { dueAt: "asc" },
          select: { title: true, dueAt: true, endAt: true },
        }),
        tx.calendar.findMany({
          where: { userId },
          select: {
            events: {
              where: { startAt: { lt: nextDay }, endAt: { gt: dayStart } },
              orderBy: { startAt: "asc" },
              select: { title: true, startAt: true, endAt: true },
            },
          },
        }),
      ]);
      const entries = [
        ...calendars.flatMap((calendar) => calendar.events.map((event) =>
          `• ${formatTime(event.startAt)}–${formatTime(event.endAt)} ${event.title}`,
        )),
        ...tasks.map((task) =>
          `• ${task.dueAt ? formatTime(task.dueAt) : "Sin hora"}${task.endAt ? `–${formatTime(task.endAt)}` : ""} ${task.title}`,
        ),
      ];
      return { response: entries.length ? `Agenda:\n${entries.join("\n")}` : "No hay eventos ni tareas programados para ese día." };
    }

    const weekday = new Intl.DateTimeFormat("en-US", { timeZone: user.timezone, weekday: "short" })
      .format(dayStart);
    const dayOfWeek = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);
    const [rules, calendars, tasks] = await Promise.all([
      tx.availabilityRule.findMany({ where: { userId, dayOfWeek } }),
      tx.calendar.findMany({
        where: { userId },
        select: {
          events: {
            where: { startAt: { lt: nextDay }, endAt: { gt: dayStart } },
            select: { startAt: true, endAt: true },
          },
        },
      }),
      tx.task.findMany({
        where: {
          userId,
          status: { in: ["TODO", "IN_PROGRESS"] },
          OR: [{ dueAt: null }, { dueAt: { lt: nextDay } }],
        },
        orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
        take: 50,
        select: { id: true, title: true, priority: true, dueAt: true, estimatedDuration: true },
      }),
    ]);
    const localTime = (time: string) => {
      const [hour, minute] = time.split(":").map(Number);
      const localParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: user.timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(dayStart).reduce<Record<string, string>>((parts, part) => {
        if (part.type !== "literal") parts[part.type] = part.value;
        return parts;
      }, {});
      const localAsUtc = Date.UTC(Number(localParts.year), Number(localParts.month) - 1, Number(localParts.day), hour, minute);
      const candidate = new Date(localAsUtc);
      return new Date(localAsUtc - getTimezoneOffsetMinutes(candidate, user.timezone) * 60_000);
    };
    const working = rules.filter((rule) => rule.type === "working").map((rule) => ({
      startAt: localTime(rule.startTime),
      endAt: localTime(rule.endTime),
    }));
    if (!working.length) {
      return { response: "No puedo planificar el día: primero configura tu horario disponible." };
    }
    const busy = [
      ...rules.filter((rule) => rule.type !== "working").map((rule) => ({
        startAt: localTime(rule.startTime),
        endAt: localTime(rule.endTime),
      })),
      ...calendars.flatMap((calendar) => calendar.events.map(({ startAt, endAt }) => ({ startAt, endAt }))),
    ];
    const plan = planTasks(tasks.map((task) => ({
      ...task,
      dueAt: task.dueAt && task.dueAt >= dayStart &&
        task.dueAt < new Date(dayStart.getTime() + 60_000)
          ? new Date(nextDay.getTime() - 1)
          : task.dueAt,
    })), working, busy);
    const scheduled = plan.scheduled.map((task) =>
      `• ${formatTime(task.startAt)}–${formatTime(task.endAt)} ${task.title}`,
    );
    const unscheduled = plan.unscheduled.map((task) => `• ${task.title}`);
    return {
      response: [
        scheduled.length ? `Plan del día:\n${scheduled.join("\n")}` : "No hay tareas que quepan en el horario disponible.",
        unscheduled.length ? `Sin hueco disponible:\n${unscheduled.join("\n")}` : "",
      ].filter(Boolean).join("\n"),
    };
  }

  const where: Prisma.TaskWhereInput = { userId };
  if (intent.type === "list_today_tasks") {
    where.status = { in: ["TODO", "IN_PROGRESS"] };
    where.dueAt = {
      gte: startOfDayInTimezone(now, user.timezone),
      lt: startOfNextDayInTimezone(now, user.timezone),
    };
  } else if (intent.type === "list_overdue_tasks") {
    where.status = { in: ["TODO", "IN_PROGRESS"] };
    where.dueAt = { lt: startOfDayInTimezone(now, user.timezone) };
  } else if (intent.type === "list_tasks") {
    where.status = intent.input.status ?? { in: ["TODO", "IN_PROGRESS"] };
  } else if (
    intent.type === "update_task" ||
    intent.type === "complete_task" ||
    intent.type === "delete_task" ||
    intent.type === "reschedule_task"
  ) {
    const matches = await tx.task.findMany({
      where: { userId, title: intent.input.taskTitle, status: { not: "ARCHIVED" } },
      take: 2,
      select: { id: true, title: true },
    });
    if (!matches.length) return { response: `No encuentro la tarea «${intent.input.taskTitle}».` };
    if (matches.length > 1) return { response: "Hay varias tareas con ese título. ¿Puedes indicar cuál?" };
    const task = matches[0]!;
    if (intent.type === "delete_task") {
      const explicitlyConfirmed =
        /\bconfirmo\s+(?:(?:que)\s+)?(?:eliminar?|borrar?|borres?|elimines?)\b/i.test(originalMessage) &&
        originalMessage.toLocaleLowerCase("es").includes(task.title.toLocaleLowerCase("es"));
      if (!explicitlyConfirmed) {
        return { response: `Para eliminar «${task.title}», responde «confirmo eliminar ${task.title}».` };
      }
      await deleteTaskInTransaction(tx, userId, task.id);
      return {
        response: `He eliminado la tarea «${task.title}».`,
        events: [{ name: "task.deleted", data: { taskId: task.id } }],
      };
    }
    if (intent.type === "complete_task") {
      const completed = await completeTaskInTransaction(tx, userId, task.id, now);
      return {
        response: `He completado «${task.title}».`,
        events: [{ name: "task.completed", data: { taskId: completed.id, title: completed.title } }],
      };
    }
    if (intent.type === "reschedule_task") {
      const updated = await updateTaskInTransaction(tx, userId, task.id, { dueAt: new Date(intent.input.dueAt) });
      return {
        response: `He cambiado la fecha de «${task.title}».`,
        events: [{ name: "task.updated", data: { taskId: updated.id } }],
      };
    }
    const { taskTitle: _taskTitle, dueAt, endAt, ...input } = intent.input;
    const updated = await updateTaskInTransaction(tx, userId, task.id, {
      ...input,
      ...(dueAt === undefined ? {} : { dueAt: dueAt ? new Date(dueAt) : null }),
      ...(endAt === undefined ? {} : { endAt: endAt ? new Date(endAt) : null }),
    });
    return {
      response: `He actualizado «${task.title}».`,
      events: [{ name: "task.updated", data: { taskId: updated.id } }],
    };
  } else {
    return { response: "No he podido interpretar una acción admitida." };
  }

  const tasks = await tx.task.findMany({
    where,
    orderBy: [{ dueAt: "asc" }, { priority: "desc" }],
    take: intent.type === "list_tasks" ? (intent.input.limit ?? 10) : 10,
    select: { title: true, dueAt: true },
  });
  if (!tasks.length) return { response: "No tienes tareas pendientes." };

  const taskList = tasks
    .map((task) => {
      const due = task.dueAt
        ? ` (${new Intl.DateTimeFormat("es-ES", {
            dateStyle: "short",
            timeStyle: "short",
            timeZone: user.timezone,
          }).format(task.dueAt)})`
        : "";
      return `• ${task.title}${due}`;
    })
    .join("\n");
  return { response: `Estas son tus tareas:\n${taskList}` };
}

export async function executeAndVerifyAssistantIntent(
  tx: Prisma.TransactionClient,
  userId: string,
  intent: AssistantIntent,
  now = new Date(),
  originalMessage = "",
): Promise<AssistantExecutionResult> {
  const result = await executeAssistantIntent(tx, userId, intent, now, originalMessage);
  const taskEvents = (result.events ?? []).filter((event) =>
    event.name === "task.created" ||
    event.name === "task.updated" ||
    event.name === "task.completed" ||
    event.name === "task.deleted",
  );
  if (taskEvents.length) {
    const taskIds = taskEvents.map((event) => event.data.taskId);
    const persistedTasks = await tx.task.findMany({
      where: { userId, id: { in: taskIds } },
      select: {
        id: true,
        title: true,
        status: true,
        dueAt: true,
        endAt: true,
        priority: true,
        description: true,
        estimatedDuration: true,
      },
    });
    const persistedIds = new Set(persistedTasks.map((task) => task.id));
    for (const event of taskEvents) {
      if (event.name === "task.deleted") {
        if (persistedIds.has(event.data.taskId)) {
          throw new Error("Task deletion could not be verified");
        }
        continue;
      }
      const persisted = persistedTasks.find((task) => task.id === event.data.taskId);
      if (!persisted) throw new Error("Task write could not be verified");
      if (event.name === "task.created" && persisted.title !== event.data.title) {
        throw new Error("Created task title could not be verified");
      }
      if (intent.type === "create_task" && event.name === "task.created") {
        const input = intent.input;
        if (
          (input.dueAt !== undefined && persisted.dueAt?.getTime() !== new Date(input.dueAt).getTime()) ||
          (input.endAt !== undefined && persisted.endAt?.getTime() !== new Date(input.endAt).getTime())
        ) {
          throw new Error("Created task schedule could not be verified");
        }
      }
      if (event.name === "task.completed" && persisted.status !== "COMPLETED") {
        throw new Error("Task completion could not be verified");
      }
      if (intent.type === "reschedule_task" && persisted.dueAt?.getTime() !== new Date(intent.input.dueAt).getTime()) {
        throw new Error("Task rescheduling could not be verified");
      }
      if (intent.type === "update_task") {
        const input = intent.input;
        if (
          (input.title !== undefined && persisted.title !== input.title) ||
          (input.description !== undefined && persisted.description !== input.description) ||
          (input.priority !== undefined && persisted.priority !== input.priority) ||
          (input.estimatedDuration !== undefined && persisted.estimatedDuration !== input.estimatedDuration) ||
          (input.dueAt !== undefined &&
            (input.dueAt === null ? persisted.dueAt !== null : persisted.dueAt?.getTime() !== new Date(input.dueAt).getTime())) ||
          (input.endAt !== undefined &&
            (input.endAt === null ? persisted.endAt !== null : persisted.endAt?.getTime() !== new Date(input.endAt).getTime()))
        ) {
          throw new Error("Task update could not be verified");
        }
      }
    }
  }

  for (const evidence of result.writeEvidence ?? []) {
    const persisted = evidence.entity === "project"
      ? await tx.project.findFirst({ where: { id: evidence.id, userId }, select: { id: true, name: true } })
      : await tx.habit.findFirst({ where: { id: evidence.id, userId }, select: { id: true, name: true } });
    if (!persisted || persisted.name !== evidence.name) {
      throw new Error(`${evidence.entity} write could not be verified`);
    }
  }

  for (const evidence of result.scheduleEvidence ?? []) {
    const persisted = await tx.task.findFirst({
      where: { id: evidence.taskId, userId },
      select: { dueAt: true, endAt: true },
    });
    if (!persisted || persisted.dueAt?.getTime() !== evidence.dueAt.getTime() ||
      persisted.endAt?.getTime() !== evidence.endAt.getTime()) {
      throw new Error("Task rescheduling could not be verified");
    }
  }

  for (const event of result.events ?? []) {
    if (event.name !== "habit.completed") continue;
    const log = await tx.habitLog.findFirst({
      where: { habitId: event.data.habitId, date: new Date(event.data.date) },
      select: { id: true },
    });
    if (!log) throw new Error("Habit completion could not be verified");
  }
  return result;
}
