import { cn } from '../../lib/utils';

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80 dark:bg-zinc-800', className)}
    >
      <div
        className="progress-bar-fill h-full rounded-full bg-indigo-600"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}