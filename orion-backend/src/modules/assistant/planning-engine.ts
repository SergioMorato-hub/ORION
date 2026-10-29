export type PlanningTask = {
  id: string;
  title: string;
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueAt: Date | null;
  estimatedDuration: number | null;
};

export type PlanningWindow = { startAt: Date; endAt: Date };
export type BusyBlock = { startAt: Date; endAt: Date };

export type PlannedTask = PlanningTask & { startAt: Date; endAt: Date };

const priorityOrder: Record<PlanningTask["priority"], number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  URGENT: 4,
};

export function planTasks(
  tasks: PlanningTask[],
  availability: PlanningWindow[],
  busyBlocks: BusyBlock[],
  breakMinutes = 5,
): { scheduled: PlannedTask[]; unscheduled: PlanningTask[] } {
  if (!Number.isInteger(breakMinutes) || breakMinutes < 0 || breakMinutes > 120) {
    throw new Error("breakMinutes must be an integer between 0 and 120");
  }

  const windows = [...availability]
    .filter((window) => window.startAt < window.endAt)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const blocks = busyBlocks
    .filter((block) => block.startAt < block.endAt)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const orderedTasks = [...tasks].sort((a, b) =>
    (a.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) -
      (b.dueAt?.getTime() ?? Number.MAX_SAFE_INTEGER) ||
    priorityOrder[b.priority] - priorityOrder[a.priority],
  );
  const scheduled: PlannedTask[] = [];
  const unscheduled: PlanningTask[] = [];

  for (const task of orderedTasks) {
    const duration = task.estimatedDuration ?? 30;
    if (!Number.isInteger(duration) || duration < 1 || duration > 1440) {
      unscheduled.push(task);
      continue;
    }

    let placement: PlannedTask | undefined;
    const enforceDeadline =
      task.dueAt !== null &&
      windows.length > 0 &&
      task.dueAt >= windows[0]!.startAt;
    for (const window of windows) {
      let cursor = new Date(window.startAt);
      while (cursor.getTime() + duration * 60_000 <= window.endAt.getTime()) {
        const endAt = new Date(cursor.getTime() + duration * 60_000);
        const conflict = blocks.find((block) => cursor < block.endAt && endAt > block.startAt);
        if (conflict) {
          cursor = new Date(Math.max(cursor.getTime(), conflict.endAt.getTime()));
          continue;
        }
        if (enforceDeadline && task.dueAt && endAt > task.dueAt) break;
        placement = { ...task, startAt: cursor, endAt };
        blocks.push({ startAt: cursor, endAt: new Date(endAt.getTime() + breakMinutes * 60_000) });
        blocks.sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
        break;
      }
      if (placement) break;
    }
    if (placement) scheduled.push(placement);
    else unscheduled.push(task);
  }

  return { scheduled, unscheduled };
}
