import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../../hooks/useTheme';
import { cn } from '../../lib/utils';

const OPTIONS = [
  { value: 'light', label: 'Claro', icon: Sun },
  { value: 'dark', label: 'Oscuro', icon: Moon },
  { value: 'system', label: 'Sistema', icon: Monitor },
] as const;

interface Props {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}

export function ThemeSwitcher({ mode, onChange }: Props) {
  return (
    <div role="radiogroup" aria-label="Tema" className="flex rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-1">
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={mode === value}
          aria-label={label}
          title={label}
          onClick={() => onChange(value)}
          className={cn(
            'grid h-7 w-7 place-items-center rounded-md transition-colors sm:w-8',
            mode === value
              ? 'bg-[var(--accent-dim)] text-[var(--accent)] shadow-sm'
              : 'text-[var(--text-dim)] hover:text-[var(--text)]',
          )}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}