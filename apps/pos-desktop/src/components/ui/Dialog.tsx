import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button, type ButtonVariant } from './Button';

export interface DialogAction {
  label: string;
  onClick: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  loadingText?: string;
}

export interface DialogProps {
  className?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  primaryAction?: DialogAction;
  secondaryAction?: DialogAction;
  dismissible?: boolean;
  busy?: boolean;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Dialog({
  className = '',
  open,
  onClose,
  title,
  description,
  children,
  primaryAction,
  secondaryAction,
  dismissible = true,
  busy = false,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const canDismiss = dismissible && !busy;

  useEffect(() => {
    if (!open) return;

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialogEl = dialogRef.current;
    if (dialogEl) {
      const focusables = dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables.length > 0) {
        focusables[0].focus();
      } else {
        dialogEl.focus();
      }
    }

    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (canDismiss) {
          event.preventDefault();
          onClose();
        }
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        );
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, canDismiss, onClose]);

  if (!open) return null;

  return (
    <div
      className="bp-dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canDismiss) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`bp-dialog ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="bp-dialog__header">
          <div>
            <h2 id={titleId} className="bp-dialog__title">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="bp-dialog__description">
                {description}
              </p>
            )}
          </div>

          <button
            type="button"
            className="bp-dialog__close"
            aria-label="Đóng hộp thoại"
            disabled={!canDismiss}
            onClick={() => {
              if (canDismiss) onClose();
            }}
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        {children && <div className="bp-dialog__body">{children}</div>}

        {(secondaryAction || primaryAction) && (
          <div className="bp-dialog__footer">
            {secondaryAction && (
              <Button
                variant={secondaryAction.variant ?? 'outline'}
                disabled={secondaryAction.disabled || busy}
                loading={secondaryAction.loading}
                loadingText={secondaryAction.loadingText}
                onClick={secondaryAction.onClick}
              >
                {secondaryAction.label}
              </Button>
            )}
            {primaryAction && (
              <Button
                variant={primaryAction.variant ?? 'primary'}
                disabled={primaryAction.disabled}
                loading={primaryAction.loading}
                loadingText={primaryAction.loadingText}
                onClick={primaryAction.onClick}
              >
                {primaryAction.label}
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
