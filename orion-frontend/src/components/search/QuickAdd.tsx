import { useRef, useState, type FormEvent } from 'react';
import { CalendarDays, Clock, Flag, Hash, Repeat, Target, FolderKanban } from 'lucide-react';
import { Modal } from '../common/Modal';
import { taskService } from '../../services/taskService';
import { makeId } from '../../services/db';
import { parseQuickAdd } from '../../lib/quickAddParser';
import { formatShortDate } from '../../lib/date';
import { cn } from '../../lib/utils';

type CreateKind = 'habit' | 'project' | 'goal';

const OTHER_KINDS: { value: CreateKind; label: string; icon: typeof Target }[] = [
  { value: 'habit', label: 'Hábito', icon: Repeat },
  { value: 'project', label: 'Proyecto', icon: FolderKanban },
  { value: 'goal', label: 'Objetivo', icon: Target },
];

interface Props {
  onClose: () => void;
  onSelectDetails: () => void;
  onSelectKind: (kind: CreateKind) => void;
}

export function QuickAdd({ onClose, onSelectDetails, onSelectKind }: Props) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [operationId] = useState(makeId);
  const parsed = parseQuickAdd(text);
  const hasHints = text.trim().length > 0;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      await taskService.create(parsed, operationId);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo crear la tarea.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal
      title="Añadir"
      onClose={onClose}
      closeDisabled={saving}
      footer={
        <>
          <button type="button" onClick={onSelectDetails} className="btn-ghost mr-auto" disabled={saving}>
            Más detalles
          </button>
          <button type="button" onClick={onClose} className="btn-ghost" disabled={saving}>
            Cancelar
          </button>
          <button type="submit" form="quick-add-form" disabled={!text.trim() || saving} className="btn-primary disabled:opacity-50">
            {saving ? 'Creando…' : 'Crear tarea'}
          </button>
        </>
      }
    >
      <div role="radiogroup" aria-label="Tipo de elemento" className="mb-4 grid grid-cols-4 gap-1 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800/60">
        <span role="radio" aria-checked className="flex items-center justify-center gap-1.5 rounded-lg bg-white py-2 text-xs font-medium shadow-sm dark:bg-zinc-700">
          Tarea
        </span>
        {OTHER_KINDS.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={false}
            onClick={() => onSelectKind(value)}
            className="flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium text-zinc-500 transition hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      <form id="quick-add-form" onSubmit={submit} className="space-y-4">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Preparar presentación mañana a las 10:00 #trabajo !alta"
          aria-label="Título de la tarea"
          className="input !py-3 text-base"
        />
        {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}

        {hasHints ? (
          <div className="flex flex-wrap gap-2 text-xs">
            <Chip icon={Flag} active={parsed.priority !== 'medium'} label={{ low: 'Baja', medium: 'Media', high: 'Alta', urgent: 'Urgente' }[parsed.priority]} />
            {parsed.dueDate && <Chip icon={CalendarDays} active label={formatShortDate(parsed.dueDate)} />}
            {parsed.dueTime && <Chip icon={Clock} active label={parsed.dueTime} />}
            {parsed.tags.map((tag) => (
              <Chip key={tag} icon={Hash} active label={tag} />
            ))}
            {!parsed.dueDate && <Chip icon={CalendarDays} active={false} label="Sin fecha · irá a la bandeja" />}
          </div>
        ) : (
          <p className="text-xs text-zinc-500">
            Usa <span className="font-medium">mañana</span>, <span className="font-medium">hoy</span>, <span className="font-medium">a las 10:00</span>,{' '}
            <span className="font-medium">#etiqueta</span> o <span className="font-medium">!urgente</span> para ir más rápido.
          </p>
        )}
      </form>
    </Modal>
  );
}

function Chip({ icon: Icon, label, active }: { icon: typeof Flag; label: string; active: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1',
        active ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300' : 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800',
      )}
    >
      <Icon size={12} />
      {label}
    </span>
  );
}