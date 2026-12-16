import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface BottomSheetProps {
  readonly open: boolean;
  readonly dismissible?: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function BottomSheet({ open, dismissible = true, title, subtitle, onClose, children }: BottomSheetProps) {
  useEffect(() => {
    if (!open || !dismissible) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, dismissible]);

  if (!open) return null;

  return (
    <div className="admin-sheet-backdrop" role="presentation" onClick={dismissible ? onClose : undefined}>
      <section
        className="admin-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="admin-sheet__handle" aria-hidden="true" />
        <header className="admin-sheet__header">
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            type="button"
            className="admin-sheet__close"
            disabled={!dismissible}
            aria-label={`Đóng ${title}`}
            onClick={onClose}
          >
            <X size={20} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </header>
        <div className="admin-sheet__body">{children}</div>
      </section>
    </div>
  );
}
