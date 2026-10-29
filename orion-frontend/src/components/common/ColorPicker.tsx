import { ACCENT_KEYS, accentOf } from '../../lib/accents';
import { cn } from '../../lib/utils';

interface Props {
  value: string;
  onChange: (value: string) => void;
}

export function ColorPicker({ value, onChange }: Props) {
  return (
    <div className="flex gap-2.5">
      {ACCENT_KEYS.map((key) => {
        const accent = accentOf(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onChange(key)}
            aria-label={key}
            aria-pressed={value === key}
            style={{ backgroundColor: accent.hex }}
            className={cn(
              'h-7 w-7 rounded-full ring-offset-2 ring-offset-[var(--bg)] transition',
              value === key && 'ring-2 ring-[var(--text)]',
            )}
          />
        );
      })}
    </div>
  );
}