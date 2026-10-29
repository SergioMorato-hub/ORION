import { useState, type FormEvent } from 'react';
import { Modal } from '../common/Modal';
import { ColorPicker } from '../common/ColorPicker';
import { useDb } from '../../hooks/useDb';
import { goalService } from '../../services/goalService';
import { makeId } from '../../services/db';
import type { Goal } from '../../types';

interface Props {
  goal?: Goal;
  onClose: () => void;
}

export function GoalForm({ goal, onClose }: Props) {
  const { habits } = useDb();
  const [title, setTitle] = useState(goal?.title ?? '');
  const [unit, setUnit] = useState(goal?.unit ?? 'unidades');
  const [target, setTarget] = useState(goal?.target ?? 10);
  const [linkedHabitId, setLinkedHabitId] = useState(goal?.linkedHabitId ?? '');
  const [deadline, setDeadline] = useState(goal?.deadline ?? '');
  const [color, setColor] = useState(goal?.color ?? 'amber');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [operationId] = useState(() => goal?.id ?? makeId());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Describe el objetivo.');
      return;
    }
    if (target < 1) {
      setError('El objetivo debe ser mayor que 0.');
      return;
    }
    const input = {
      title: title.trim(),
      unit: unit.trim() || 'unidades',
      target,
      current: goal?.current ?? 0,
      linkedHabitId: linkedHabitId || null,
      deadline: deadline || null,
      color,
    };
    setSaving(true);
    setError(null);
    try {
      if (goal) await goalService.update(goal.id, input);
      else await goalService.create(input, operationId);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el objetivo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={goal ? 'Editar objetivo' : 'Nuevo objetivo'}
      onClose={onClose}
      closeDisabled={saving}
      footer={
        <>
          {goal && (
            <button
              type="button"
              className="btn-danger mr-auto"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setError(null);
                try {
                  await goalService.remove(goal.id);
                  onClose();
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : 'No se pudo eliminar el objetivo.');
                } finally {
                  setSaving(false);
                }
              }}
            >
              Eliminar
            </button>
          )}
          <button type="button" onClick={onClose} className="btn-ghost" disabled={saving}>
            Cancelar
          </button>
          <button type="submit" form="goal-form" className="btn-primary" disabled={saving}>
            {saving ? 'Guardando…' : goal ? 'Guardar' : 'Crear objetivo'}
          </button>
        </>
      }
    >
      <form id="goal-form" onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="goal-title" className="label">Objetivo</label>
          <input
            id="goal-title"
            autoFocus
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setError(null);
            }}
            placeholder="Ej.: Leer 20 libros este año"
            className="input"
          />
          {error && <p className="mt-1.5 text-xs text-rose-600">{error}</p>}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="goal-target" className="label">Meta</label>
            <input id="goal-target" type="number" min={1} value={target} onChange={(e) => setTarget(Number(e.target.value))} className="input" />
          </div>
          <div>
            <label htmlFor="goal-unit" className="label">Unidad</label>
            <input id="goal-unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="libros, días…" className="input" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="goal-habit" className="label">Vincular a hábito</label>
            <select id="goal-habit" value={linkedHabitId} onChange={(e) => setLinkedHabitId(e.target.value)} className="input">
              <option value="">Progreso manual</option>
              {habits.map((h) => (
                <option key={h.id} value={h.id}>{h.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="goal-deadline" className="label">Fecha límite</label>
            <input id="goal-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="input" />
          </div>
        </div>

        <div>
          <p className="label">Color</p>
          <ColorPicker value={color} onChange={setColor} />
        </div>
      </form>
    </Modal>
  );
}