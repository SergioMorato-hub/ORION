import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileUp, LoaderCircle } from 'lucide-react';
import { Modal } from '../common/Modal';
import {
  authApi,
  type IcsImportPreview,
  type IcsImportResult,
  type IcsUndoResult,
} from '../../services/authApi';
import { toast } from '../../store/uiStore';

interface Props {
  onClose: () => void;
  onImported: () => void;
}

function formatEventTime(startAt: string, endAt: string, timezone: string): string {
  const format = new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: timezone,
  });
  return `${format.format(new Date(startAt))} – ${format.format(new Date(endAt))}`;
}

export function CalendarIcsImportDialog({ onClose, onImported, userId }: Props & { userId: string }) {
  const [calendarId, setCalendarId] = useState('');
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<IcsImportPreview | null>(null);
  const [result, setResult] = useState<IcsImportResult | null>(null);
  const [undoResult, setUndoResult] = useState<IcsUndoResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idempotencyKey = useRef<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setError('No se pudo identificar tu cuenta para preparar la agenda personal.');
      setCalendarLoading(false);
      return;
    }
    let active = true;
    authApi.getOrCreatePersonalCalendar(userId).then((calendar) => {
      if (!active) return;
      setCalendarId(calendar.id);
    }).catch((loadError: unknown) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'No se pudieron cargar los calendarios.');
    }).finally(() => {
      if (active) setCalendarLoading(false);
    });
    return () => { active = false; };
  }, [userId]);

  const chooseFile = (selected: File | undefined) => {
    setFile(selected ?? null);
    setPreview(null);
    setResult(null);
    setError(null);
    idempotencyKey.current = null;
  };

  const analyze = async () => {
    if (!file || !calendarId) return;
    setLoading(true);
    setError(null);
    setResult(null);
    idempotencyKey.current = null;
    try {
      setPreview(await authApi.previewCalendarIcsImport(calendarId, file));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo analizar el archivo ICS.');
    } finally {
      setLoading(false);
    }
  };

  const confirm = async () => {
    if (!file || !calendarId || !preview || preview.errors.length > 0) return;
    setLoading(true);
    setError(null);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const imported = await authApi.confirmCalendarIcsImport(calendarId, file, idempotencyKey.current);
      setResult(imported);
      onImported();
      toast(`Importación completada: ${imported.summary.created} nuevos, ${imported.summary.updated} actualizados.`, 'success');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo confirmar la importación.');
    } finally {
      setLoading(false);
    }
  };

  const undo = async () => {
    if (!calendarId || !idempotencyKey.current) return;
    setLoading(true);
    setError(null);
    try {
      const undone = await authApi.undoCalendarIcsImport(calendarId, idempotencyKey.current);
      setUndoResult(undone);
      onImported();
      toast(`Deshacer completado: ${undone.removed} eliminados, ${undone.restored} restaurados y ${undone.skipped} conservados por cambios posteriores.`, 'success');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'No se pudo deshacer la importación.');
    } finally {
      setLoading(false);
    }
  };

  const footer = result
    ? (
      <>
        {!undoResult && (
          <button type="button" className="btn-secondary" onClick={() => void undo()} disabled={loading}>
            {loading ? <LoaderCircle size={16} className="animate-spin" /> : null}
            Deshacer importación
          </button>
        )}
        <button type="button" className="btn-primary" onClick={onClose} disabled={loading}>Cerrar</button>
      </>
    )
    : (
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={loading}>Cancelar</button>
        {!preview ? (
          <button type="button" className="btn-primary" onClick={() => void analyze()} disabled={loading || calendarLoading || !file || !calendarId}>
            {loading ? <LoaderCircle size={16} className="animate-spin" /> : <FileUp size={16} />}
            Analizar archivo
          </button>
        ) : (
          <>
            <button type="button" className="btn-secondary" onClick={() => void analyze()} disabled={loading}>
              Volver a analizar
            </button>
            <button type="button" className="btn-primary" onClick={() => void confirm()} disabled={loading || preview.errors.length > 0}>
              {loading ? <LoaderCircle size={16} className="animate-spin" /> : null}
              Confirmar importación
            </button>
          </>
        )}
      </>
    );

  return (
    <Modal title="Importar calendario ICS" onClose={onClose} closeDisabled={loading} footer={footer}>
      <div className="space-y-5">
        <p className="text-sm text-[var(--text-muted)]">
          El archivo se analiza en ORION. La confirmación vuelve a calcular los eventos en el servidor.
          Se admiten archivos de hasta 8 MiB.
        </p>

        <div className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
          <span className="mt-0.5 rounded-lg bg-[var(--accent-dim)] p-2 text-[var(--accent)]">
            <FileUp size={17} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">Tu agenda ORION</p>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Los eventos se integran en la agenda que compartes con tus tareas y Pepper.
            </p>
            {calendarLoading && <p role="status" className="mt-1 text-xs text-[var(--text-muted)]">Conectando con tu agenda…</p>}
          </div>
        </div>

        <label className="block space-y-2 text-sm font-medium">
          Archivo .ics
          <input
            className="input w-full"
            type="file"
            accept=".ics,text/calendar"
            onChange={(event) => chooseFile(event.target.files?.[0])}
            disabled={loading || Boolean(result)}
          />
        </label>

        {!calendarLoading && !calendarId && !error && (
          <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
            No se encontró tu calendario personal. No se ha importado ningún evento.
          </p>
        )}

        {error && <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">{error}</p>}

        {preview && (
          <section aria-label="Vista previa de importación" className="space-y-4 rounded-xl border border-[var(--border)] p-4">
            <div>
              <h3 className="font-semibold">{preview.source.name}</h3>
              <p className="text-xs text-[var(--text-muted)]">
                Ventana: {formatEventTime(preview.range.from, preview.range.to, preview.range.timezone)} ({preview.range.timezone})
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-[var(--text-muted)]">Nuevos</dt><dd className="font-semibold">{preview.summary.created}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Actualizaciones</dt><dd className="font-semibold">{preview.summary.updated}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Sin cambios</dt><dd className="font-semibold">{preview.summary.unchanged}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Versión antigua</dt><dd className="font-semibold">{preview.summary.stale}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Ausentes, no borrados</dt><dd className="font-semibold">{preview.summary.disappeared}</dd></div>
              <div><dt className="text-[var(--text-muted)]">Posibles duplicados</dt><dd className="font-semibold">{preview.summary.possibleDuplicates}</dd></div>
            </dl>

            {preview.localEditConflicts.length > 0 && (
              <div role="status" className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-600" />
                <p>
                  {preview.localEditConflicts.length} evento(s) contienen campos editados localmente.
                  Esos campos se conservarán y los demás se actualizarán.
                </p>
              </div>
            )}

            {preview.errors.length > 0 && (
              <div role="alert" className="space-y-1 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-sm">
                <p className="font-medium">No se puede confirmar hasta corregir los eventos inválidos:</p>
                {preview.errors.slice(0, 5).map((issue, index) => <p key={`${issue.externalUid}-${index}`}>{issue.externalUid ?? 'Evento'}: {issue.reason}</p>)}
              </div>
            )}

            {preview.warnings.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-muted)]">
                {preview.warnings.slice(0, 5).map((issue, index) => <li key={`${issue.externalUid}-${index}`}>{issue.reason}</li>)}
              </ul>
            )}

            <ul className="max-h-48 space-y-2 overflow-y-auto text-sm">
              {[...preview.eventsToCreate, ...preview.eventsToUpdate].slice(0, 20).map((event) => (
                <li key={`${event.externalUid}:${event.recurrenceKey}`} className="flex justify-between gap-3">
                  <span className="min-w-0 truncate">{event.title}</span>
                  <time className="shrink-0 text-xs text-[var(--text-muted)]">
                    {formatEventTime(event.startAt, event.endAt, preview.range.timezone)}
                  </time>
                </li>
              ))}
            </ul>
          </section>
        )}

        {result && (
          <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
            Importación terminada. Puedes deshacer los cambios durante 30 días; los eventos modificados después se conservarán.
          </p>
        )}
        {undoResult && (
          <p role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">
            Deshacer terminó: {undoResult.removed} eventos nuevos eliminados, {undoResult.restored} restaurados y {undoResult.skipped} conservados porque cambiaron después.
          </p>
        )}
      </div>
    </Modal>
  );
}
