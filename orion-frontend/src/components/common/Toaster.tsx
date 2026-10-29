import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { dismissToast, useToasts } from '../../store/uiStore';

export function Toaster() {
  const toasts = useToasts();

  return createPortal(
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:left-auto md:right-6 md:items-end"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-sm shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
        >
          {t.tone === 'error' ? (
            <AlertCircle size={16} className="text-rose-500" />
          ) : t.tone === 'info' ? (
            <Info size={16} className="text-indigo-500" />
          ) : (
            <CheckCircle2 size={16} className="text-emerald-500" />
          )}
          <span>{t.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="Cerrar notificación"
            className="ml-1 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}