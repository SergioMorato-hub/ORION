export const ACCENTS = {
  indigo: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#6366f1' },
  emerald: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#10b981' },
  amber: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#f59e0b' },
  rose: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#f43f5e' },
  sky: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#0ea5e9' },
  violet: { dot: 'bg-[var(--accent)]', text: 'text-[var(--accent)]', soft: 'bg-[var(--accent-dim)]', hex: '#8b5cf6' },
} as const;

export type AccentKey = keyof typeof ACCENTS;
export const ACCENT_KEYS = Object.keys(ACCENTS) as AccentKey[];

export function accentOf(key: string) {
  return ACCENTS[key as AccentKey] ?? ACCENTS.indigo;
}