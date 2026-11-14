import { useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderKanban, ListChecks, Repeat, Search, Target, type LucideIcon } from 'lucide-react';
import { useDb } from '../../hooks/useDb';
import { DialogLayer } from '../common/DialogLayer';

interface Item {
  id: string;
  label: string;
  hint: string;
  to: string;
}
interface Section {
  title: string;
  icon: LucideIcon;
  items: Item[];
}

interface Props {
  onClose: () => void;
}

export function CommandPalette({ onClose }: Props) {
  const { tasks, projects, habits, goals } = useDb();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const titleId = useId();
  const q = query.trim().toLowerCase();
  const match = (value: string) => !q || value.toLowerCase().includes(q);

  const sections: Section[] = [
    {
      title: 'Tareas',
      icon: ListChecks,
      items: tasks
        .filter((t) => t.status !== 'archived' && (match(t.title) || t.tags.some((tag) => tag.includes(q))))
        .slice(0, 5)
        .map((t) => ({ id: t.id, label: t.title, hint: t.dueDate ?? 'Sin fecha', to: '/tareas' })),
    },
    {
      title: 'Proyectos',
      icon: FolderKanban,
      items: projects
        .filter((p) => match(p.name))
        .map((p) => ({ id: p.id, label: p.name, hint: p.description, to: '/proyectos' })),
    },
    {
      title: 'Hábitos',
      icon: Repeat,
      items: habits
        .filter((h) => match(h.name))
        .map((h) => ({ id: h.id, label: h.name, hint: h.frequency === 'daily' ? 'Diario' : `${h.target}/semana`, to: '/habitos' })),
    },
    {
      title: 'Objetivos',
      icon: Target,
      items: goals
        .filter((g) => match(g.title))
        .map((g) => ({ id: g.id, label: g.title, hint: `${g.current}/${g.target} ${g.unit}`, to: '/objetivos' })),
    },
  ].filter((s) => s.items.length > 0);
  const results = sections.flatMap((section) => section.items);

  const go = (item: Item) => {
    navigate(item.to);
    onClose();
  };

  return (
    <DialogLayer
      titleId={titleId}
      onClose={onClose}
      backdropClassName="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[var(--overlay)] px-3 py-[max(2rem,12vh)] backdrop-blur-sm sm:px-4"
      panelClassName="surface-elevated max-h-[calc(100dvh-3rem)] w-full max-w-xl overflow-hidden"
    >
        <div className="flex items-center gap-3 border-b border-[var(--border)] px-4">
          <h2 id={titleId} className="sr-only">Buscar</h2>
          <Search size={17} className="text-zinc-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' && results.length > 0) {
                event.preventDefault();
                setActiveIndex((index) => (index + 1) % results.length);
              } else if (event.key === 'ArrowUp' && results.length > 0) {
                event.preventDefault();
                setActiveIndex((index) => (index - 1 + results.length) % results.length);
              } else if (event.key === 'Enter' && results[activeIndex]) {
                event.preventDefault();
                go(results[activeIndex]!);
              }
            }}
            placeholder="Buscar tareas, proyectos, hábitos u objetivos"
            aria-label="Buscar"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-autocomplete="list"
            aria-controls="command-palette-results"
            aria-activedescendant={results[activeIndex] ? `command-result-${activeIndex}` : undefined}
            className="w-full bg-transparent py-4 text-sm outline-none placeholder:text-zinc-400"
          />
        </div>

        <div id="command-palette-results" role="listbox" aria-label="Resultados" className="max-h-[min(60dvh,32rem)] overflow-y-auto p-2">
          {sections.length === 0 ? (
            <p role="status" className="px-3 py-8 text-center text-sm text-zinc-500">Sin resultados para “{query}”.</p>
          ) : (
            sections.map((section) => (
              <div key={section.title} role="group" aria-label={section.title} className="py-1">
                <p aria-hidden="true" className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">{section.title}</p>
                {section.items.map((item) => {
                  const index = results.indexOf(item);
                  return (
                    <button
                      key={`${section.title}-${item.id}`}
                      type="button"
                      id={`command-result-${index}`}
                      role="option"
                      aria-selected={index === activeIndex}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => go(item)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition ${
                        index === activeIndex ? 'bg-[var(--surface-hover)]' : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <section.icon size={15} className="shrink-0 text-zinc-400" />
                      <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
                      <span className="shrink-0 truncate text-xs text-zinc-500">{item.hint}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
    </DialogLayer>
  );
}