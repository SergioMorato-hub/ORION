import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

export function TrendIndicator({ value }: { value: number }) {
  if (Math.round(value) === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-zinc-500">
        <Minus size={13} />
        Sin cambios
      </span>
    );
  }
  const up = value > 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={`inline-flex items-center gap-1 text-xs font-medium ${
        up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
      }`}
    >
      <Icon size={14} />
      {Math.abs(Math.round(value))}% vs semana anterior
    </span>
  );
}