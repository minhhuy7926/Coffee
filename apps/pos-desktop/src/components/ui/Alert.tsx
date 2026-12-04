import type { ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';

export type AlertVariant = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps {
  variant?: AlertVariant;
  title: string;
  message: ReactNode;
  action?: ReactNode;
  className?: string;
}

function getAlertIcon(variant: AlertVariant) {
  switch (variant) {
    case 'success':
      return <CheckCircle2 size={18} strokeWidth={1.75} />;
    case 'warning':
      return <AlertTriangle size={18} strokeWidth={1.75} />;
    case 'error':
      return <AlertCircle size={18} strokeWidth={1.75} />;
    case 'info':
    default:
      return <Info size={18} strokeWidth={1.75} />;
  }
}

export function Alert({
  variant = 'info',
  title,
  message,
  action,
  className = '',
}: AlertProps) {
  const role = variant === 'error' || variant === 'warning' ? 'alert' : 'status';
  const classes = ['bp-alert', `bp-alert--${variant}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes} role={role}>
      <span className="bp-alert__icon" aria-hidden="true">
        {getAlertIcon(variant)}
      </span>
      <div className="bp-alert__body">
        <p className="bp-alert__title">{title}</p>
        <div className="bp-alert__message">{message}</div>
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}
