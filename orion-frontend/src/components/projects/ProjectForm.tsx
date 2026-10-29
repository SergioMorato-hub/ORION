import { useState, type FormEvent } from 'react';
import { Modal } from '../common/Modal';
import { ColorPicker } from '../common/ColorPicker';
import { projectService } from '../../services/projectService';
import { makeId } from '../../services/db';
import type { Project, ProjectStatus } from '../../types';

interface Props {
  project?: Project;
  onClose: () => void;
}

export function ProjectForm({ project, onClose }: Props) {
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [color, setColor] = useState(project?.color ?? 'indigo');
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? 'active');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [operationId] = useState(() => project?.id ?? makeId());

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Ponle un nombre al proyecto.');
      return;
    }
    const input = { name: name.trim(), description: description.trim(), color, status };
    setSaving(true);
    setError(null);
    try {
      if (project) await projectService.update(project.id, input);
      else await projectService.create(input, operationId);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el proyecto.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={project ? 'Editar proyecto' : 'Nuevo proyecto'}
      onClose={onClose}
      closeDisabled={saving}
      footer={
        <>
          {project && (
            <button
              type="button"
              className="btn-danger mr-auto"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                setError(null);
                try {
                  await projectService.remove(project.id);
                  onClose();
                } catch (reason) {
                  setError(reason instanceof Error ? reason.message : 'No se pudo eliminar el proyecto.');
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
          <button type="submit" form="project-form" className="btn-primary" disabled={saving}>
            {project ? 'Guardar' : 'Crear proyecto'}
          </button>
        </>
      }
    >
      <form id="project-form" onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="project-name" className="label">Nombre</label>
          <input
            id="project-name"
            autoFocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            className="input"
          />
          {error && <p className="mt-1.5 text-xs text-rose-600">{error}</p>}
        </div>
        <div>
          <label htmlFor="project-desc" className="label">Descripción</label>
          <textarea id="project-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className="input" />
        </div>
        <div>
          <p className="label">Color</p>
          <ColorPicker value={color} onChange={setColor} />
        </div>
        <div>
          <label htmlFor="project-status" className="label">Estado</label>
          <select id="project-status" value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)} className="input">
            <option value="active">Activo</option>
            <option value="paused">Pausado</option>
            <option value="done">Terminado</option>
          </select>
        </div>
      </form>
    </Modal>
  );
}