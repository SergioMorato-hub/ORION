import { Monitor, Moon, Sun } from 'lucide-react';
import type { ThemeMode } from '../../hooks/useTheme';
import { cn } from '../../lib/utils';

const OPTIONS = [
  { value: 'day', label: 'Día', icon: Sun },
  { value: 'night', label: 'Noche', icon: Moon },
  { value: 'auto', label: 'Automático', icon: Monitor },
] as const;

interface Props {
  mode: ThemeMode;
  onChange: (mode: ThemeMode) => void;
}

export function ThemeSwitcher({ mode, onChange }: Props) {
  return (
    <div role="radiogroup" aria-label="Tema" className="theme-switcher">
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
            'theme-switcher__option',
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