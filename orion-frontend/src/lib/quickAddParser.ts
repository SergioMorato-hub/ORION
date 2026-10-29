import { addDays, todayISO } from './date';
import type { NewTaskInput, Priority } from '../types';

const PRIORITY_WORDS: Record<string, Priority> = {
  urgente: 'urgent',
  alta: 'high',
  media: 'medium',
  baja: 'low',
};

// Ejemplo: "Preparar presentación mañana a las 10:00 #trabajo !alta"
export function parseQuickAdd(raw: string): NewTaskInput {
  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let dueEndTime: string | null = null;
  let priority: Priority = 'medium';
  const tags: string[] = [];
  let text = ` ${raw.trim()} `;

  text = text.replace(/\s#([\p{L}\d_-]+)/gu, (_, tag: string) => {
    tags.push(tag.toLowerCase());
    return ' ';
  });

  text = text.replace(/\s!(\p{L}+)/gu, (match, word: string) => {
    const p = PRIORITY_WORDS[word.toLowerCase()];
    if (!p) return match;
    priority = p;
    return ' ';
  });

  text = text.replace(/\s(?:a\s+las\s+)?(\d{1,2}):(\d{2})\b/i, (_, h: string, m: string) => {
    dueTime = `${h.padStart(2, '0')}:${m}`;
    return ' ';
  });

  text = text.replace(/\s(pasado\s+mañana|mañana|hoy)\b/i, (_, word: string) => {
    const key = word.toLowerCase();
    const offset = key.startsWith('pasado') ? 2 : key === 'mañana' ? 1 : 0;
    dueDate = addDays(todayISO(), offset);
    return ' ';
  });

  const title = text.replace(/\s+/g, ' ').trim() || raw.trim();

  return {
    title,
    description: null,
    dueDate,
    dueTime,
    dueEndTime,
    priority,
    projectId: null,
    tags,
    estimateMin: null,
    subtasks: [],
  };
}