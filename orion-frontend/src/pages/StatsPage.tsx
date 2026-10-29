import { useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Clock, ListTodo, type LucideIcon } from 'lucide-react';
import { useDb } from '../hooks/useDb';
import { addDays, todayISO, toISODate } from '../lib/date';
import { calcStreaks, completionRate } from '../lib/streaks';
import { WeeklyChart } from '../components/stats/WeeklyChart';
import { ProjectDistributionChart } from '../components/stats/ProjectDistributionChart';
import { TrendIndicator } from '../components/stats/TrendIndicator';
import { HabitHeatmap } from '../components/habits/HabitHeatmap';
import { ProgressBar } from '../components/common/ProgressBar';

const LETTERS = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];

function weekdayLabel(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return LETTERS[new Date(y, m - 1, d).getDay()];
}

function Kpi({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: number;
  tone?: 'alert';
}) {
  return (
    <div className="card p-4">
      <Icon size={16} className={tone === 'alert' ? 'text-rose-500' : 'text-zinc-400'} />
      <p className="mt-3 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">{label}</p>
    </div>
  );
}

export function StatsPage() {
  const { tasks, projects, habits, habitLogs } = useDb();
  const today = todayISO();

  const completedByDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tasks) {
      if (!t.completedAt) continue;
      const key = toISODate(new Date(t.completedAt));
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [tasks]);

  const dayCount = (offset: number) => completedByDay.get(addDays(today, -offset)) ?? 0;
  const sumRange = (from: number, to: number) => {
    let total = 0;
    for (let i = from; i <= to; i++) total += dayCount(i);
    return total;
  };

  const thisWeek = sumRange(0, 6);
  const prevWeek = sumRange(7, 13);
  const trend = prevWeek > 0 ? ((thisWeek - prevWeek) / prevWeek) * 100 : thisWeek > 0 ? 100 : 0;

  const weekly = Array.from({ length: 7 }, (_, i) => {
    const offset = 6 - i;
    return { label: weekdayLabel(addDays(today, -offset)), done: dayCount(offset) };
  });

  const active = tasks.filter((t) => t.status !== 'archived');
  const weekAgo = addDays(today, -6);
  const createdThisWeek = active.filter((t) => toISODate(new Date(t.createdAt)) >= weekAgo).length;
  const pending = active.filter((t) => t.status !== 'completed').length;
  const overdue = active.filter((t) => t.status !== 'completed' && t.dueDate !== null && t.dueDate < today).length;
  const completedTotal = tasks.filter((t) => t.status === 'completed').length;

  const orphanDone = tasks.filter((t) => t.status === 'completed' && t.projectId === null).length;
  const projectColors = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5', '--chart-6'];
  const projectData: { name: string; value: number; color: string }[] = projects
    .map((p, index) => ({
      name: p.name,
      value: tasks.filter((t) => t.status === 'completed' && t.projectId === p.id).length,
      color: `var(${projectColors[index % projectColors.length]})`,
    }))
    .filter((d) => d.value > 0);
  
  if (orphanDone > 0) {
    projectData.push({ name: 'Sin proyecto', value: orphanDone, color: 'var(--chart-neutral)' });
  }

  const habitStats = useMemo(
    () =>
      habits.map((h) => {
        const dates = new Set(habitLogs.filter((l) => l.habitId === h.id).map((l) => l.date));
        const { current } = calcStreaks(dates, today);
        return { habit: h, dates, current, rate: Math.round(completionRate(h, dates, today)) };
      }),
    [habits, habitLogs, today],
  );
  const bestHabit = [...habitStats].sort((a, b) => b.rate - a.rate)[0];

  const activity = useMemo(
    () => new Set<string>([...completedByDay.keys(), ...habitLogs.map((l) => l.date)]),
    [completedByDay, habitLogs],
  );

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Estadísticas</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Cómo ha sido tu semana y qué patrones se repiten.</p>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi icon={CheckCircle2} label="Completadas en total" value={completedTotal} />
        <Kpi icon={ListTodo} label="Creadas esta semana" value={createdThisWeek} />
        <Kpi icon={Clock} label="Pendientes" value={pending} />
        <Kpi icon={AlertTriangle} label="Vencidas" value={overdue} tone={overdue ? 'alert' : undefined} />
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="card min-w-0 p-4 sm:p-5 lg:col-span-3">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 className="font-semibold">Productividad semanal</h2>
              <p className="text-sm text-zinc-500">{thisWeek} tareas completadas en los últimos 7 días</p>
            </div>
            <TrendIndicator value={trend} />
          </div>
          <WeeklyChart data={weekly} />
        </section>

        <section className="card min-w-0 p-4 sm:p-5 lg:col-span-2">
          <h2 className="mb-4 font-semibold">Por proyecto</h2>
          <ProjectDistributionChart data={projectData} />
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-semibold">Hábitos</h2>
          {bestHabit && (
            <p className="mt-1 text-sm text-zinc-500">
              Mejor cumplimiento: <span className="font-medium text-zinc-800 dark:text-zinc-200">{bestHabit.habit.name}</span>
            </p>
          )}
          <ul className="mt-4 space-y-4">
            {habitStats.map(({ habit, current, rate, dates }) => (
              <li key={habit.id}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-medium">{habit.name}</span>
                  <span className="text-xs text-zinc-500 tabular-nums">
                    {rate}% · racha {current} · {dates.size} días
                  </span>
                </div>
                <ProgressBar value={rate} className="mt-2" />
              </li>
            ))}
          </ul>
        </section>

        <section className="card min-w-0 p-4 sm:p-5">
          <h2 className="font-semibold">Actividad de las últimas 12 semanas</h2>
          <p className="mb-4 text-sm text-zinc-500">Días con tareas completadas o hábitos registrados.</p>
          <HabitHeatmap dates={activity} />
          <div className="mt-4 text-xs text-zinc-500">{activity.size} días activos registrados</div>
        </section>
      </div>
    </div>
  );
}