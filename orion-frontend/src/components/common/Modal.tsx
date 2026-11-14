import { useId, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { DialogLayer } from './DialogLayer';

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  closeDisabled?: boolean;
  sidePanel?: boolean;
}

export function Modal({ title, onClose, children, footer, closeDisabled = false, sidePanel = false }: Props) {
  const titleId = useId();

  return (
    <DialogLayer
      titleId={titleId}
      onClose={onClose}
      closeDisabled={closeDisabled}
      backdropClassName={sidePanel
        ? 'fixed inset-0 z-50 flex justify-end overflow-y-auto bg-[var(--overlay)]'
        : undefined}
      panelClassName={sidePanel
        ? 'surface-elevated flex h-full max-h-[100dvh] w-full max-w-xl flex-col overflow-hidden rounded-none sm:rounded-l-2xl'
        : 'surface-elevated flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden'}
    >
        <div className="flex items-center justify-between px-5 pb-2 pt-5 sm:px-6">
          <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={closeDisabled}
            aria-label="Cerrar"
            className="btn-icon"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-6 pt-3 sm:px-6">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] px-5 py-4 sm:px-6">
            {footer}
          </div>
        )}
    </DialogLayer>
  );
}