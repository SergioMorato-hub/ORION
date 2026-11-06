import {
  startOfLocalDateInTimezone,
  startOfNextLocalDateInTimezone,
} from "@/shared/datetime/timezone.js";

export type CalendarInterval = {
  id: string;
  title: string;
  startAt: Date | null;
  endAt: Date | null;
  kind?: "task" | "event";
};

export type TimeRange = {
  startAt: Date;
  endAt: Date;
};

export function taskCalendarEndAt(task: {
  dueAt: Date | null;
  endAt: Date | null;
  estimatedDuration: number | null;
}): Date | null {
  if (!task.dueAt) return null;
  if (task.endAt) return task.endAt;
  if (task.estimatedDuration === null) return null;
  if (!Number.isInteger(task.estimatedDuration) || task.estimatedDuration < 1 || task.estimatedDuration > 1440) {
    throw new RangeError("estimatedDuration must be an integer between 1 and 1440");
  }
  return new Date(task.dueAt.getTime() + task.estimatedDuration * 60_000);
}

export type CalendarConflict = {
  first: CalendarInterval;
  second: CalendarInterval;
};

type TimedInterval = CalendarInterval & { startAt: Date; endAt: Date };

function assertRange(range: TimeRange, description: string) {
  assertDate(range.startAt, `${description}.startAt`);
  assertDate(range.endAt, `${description}.endAt`);
  if (range.endAt <= range.startAt) {
    throw new RangeError(`${description}.endAt must be later than startAt`);
  }
}

function assertDate(value: Date, field: string) {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new RangeError(`${field} must be a valid date`);
  }
}

function timedInterval(item: CalendarInterval): TimedInterval | null {
  if (item.startAt === null && item.endAt === null) return null;
  if (item.startAt === null || item.endAt === null) {
    throw new RangeError("A timed calendar interval must have both startAt and endAt");
  }
  assertDate(item.startAt, `${item.id}.startAt`);
  assertDate(item.endAt, `${item.id}.endAt`);
  if (item.endAt <= item.startAt) {
    throw new RangeError(`${item.id}.endAt must be later than startAt`);
  }
  return { ...item, startAt: item.startAt, endAt: item.endAt };
}

function timedIntervals(items: CalendarInterval[]) {
  return items
    .map((item, index) => ({ item: timedInterval(item), index }))
    .filter((entry): entry is { item: TimedInterval; index: number } => entry.item !== null);
}

/**
 * Intervals are half-open: [startAt, endAt). Adjacent items do not conflict.
 * Items without either time are ignored; malformed timed intervals are rejected.
 */
export function findConflicts(items: CalendarInterval[]): CalendarConflict[] {
  const sorted = timedIntervals(items).sort((a, b) =>
    a.item.startAt.getTime() - b.item.startAt.getTime() || a.index - b.index,
  );
  const active: typeof sorted = [];
  const conflicts: CalendarConflict[] = [];

  for (const current of sorted) {
    for (let index = active.length - 1; index >= 0; index -= 1) {
      if (active[index]!.item.endAt <= current.item.startAt) active.splice(index, 1);
    }
    for (const previous of active) {
      conflicts.push({ first: previous.item, second: current.item });
    }
    active.push(current);
  }
  return conflicts;
}

export type IntervalLayout = {
  item: CalendarInterval;
  columnIndex: number;
  columnCount: number;
};

/**
 * Assigns overlapping items to side-by-side columns. Items in a cluster share
 * the cluster's column count, and a column is reusable as soon as it is free.
 */
export function layoutOverlappingIntervals(items: CalendarInterval[]): IntervalLayout[] {
  const sorted = timedIntervals(items).sort((a, b) =>
    a.item.startAt.getTime() - b.item.startAt.getTime() ||
    b.item.endAt.getTime() - a.item.endAt.getTime() ||
    a.index - b.index,
  );
  const result: IntervalLayout[] = [];
  let cluster: typeof sorted = [];
  let clusterEnd = Number.NEGATIVE_INFINITY;

  const layoutCluster = () => {
    if (!cluster.length) return;
    const columnEnds: number[] = [];
    const assignments: Array<{ item: CalendarInterval; columnIndex: number }> = [];
    for (const entry of cluster) {
      let columnIndex = columnEnds.findIndex((end) => end <= entry.item.startAt.getTime());
      if (columnIndex < 0) columnIndex = columnEnds.length;
      columnEnds[columnIndex] = entry.item.endAt.getTime();
      assignments.push({ item: entry.item, columnIndex });
    }
    for (const assignment of assignments) {
      result.push({ ...assignment, columnCount: columnEnds.length });
    }
    cluster = [];
    clusterEnd = Number.NEGATIVE_INFINITY;
  };

  for (const entry of sorted) {
    if (cluster.length && entry.item.startAt.getTime() >= clusterEnd) layoutCluster();
    cluster.push(entry);
    clusterEnd = Math.max(clusterEnd, entry.item.endAt.getTime());
  }
  layoutCluster();
  return result;
}

function mergeRanges(ranges: TimeRange[]): TimeRange[] {
  const sorted = ranges
    .map((range) => {
      assertRange(range, "Interval");
      return { startAt: new Date(range.startAt), endAt: new Date(range.endAt) };
    })
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const merged: TimeRange[] = [];

  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.startAt <= previous.endAt) {
      if (range.endAt > previous.endAt) previous.endAt = range.endAt;
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/** Subtracts timed busy intervals from one or more local work windows. */
export function calculateFreeSlots(workWindows: TimeRange[], busyItems: CalendarInterval[]): TimeRange[] {
  const windows = mergeRanges(workWindows);
  const busy = mergeRanges(timedIntervals(busyItems).map(({ item }) => ({
    startAt: item.startAt,
    endAt: item.endAt,
  })));
  const free: TimeRange[] = [];

  for (const window of windows) {
    let cursor = window.startAt.getTime();
    for (const block of busy) {
      if (block.endAt <= window.startAt || block.startAt >= window.endAt) continue;
      if (block.startAt.getTime() > cursor) {
        free.push({
          startAt: new Date(cursor),
          endAt: new Date(Math.min(block.startAt.getTime(), window.endAt.getTime())),
        });
      }
      cursor = Math.max(cursor, block.endAt.getTime());
      if (cursor >= window.endAt.getTime()) break;
    }
    if (cursor < window.endAt.getTime()) {
      free.push({ startAt: new Date(cursor), endAt: new Date(window.endAt) });
    }
  }
  return free;
}

/** Returns full occurrences intersecting [range.startAt, range.endAt). */
export function selectIntervalsInRange<T extends CalendarInterval>(items: T[], range: TimeRange): T[] {
  assertRange(range, "Range");
  return items.filter((item) => {
    const timed = timedInterval(item);
    return timed !== null && timed.startAt < range.endAt && timed.endAt > range.startAt;
  });
}

/** Resolves a user's local calendar date to a half-open UTC range. */
export function getLocalDayRange(date: string, timeZone: string): TimeRange {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new RangeError(`Invalid local date: ${date}`);
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new RangeError(`Invalid local date: ${date}`);
  }

  return {
    startAt: startOfLocalDateInTimezone(date, timeZone),
    endAt: startOfNextLocalDateInTimezone(date, timeZone),
  };
}
