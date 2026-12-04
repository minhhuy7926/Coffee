import { CloudOff, RefreshCw, Wifi, XCircle } from 'lucide-react';

export type SystemStatus = 'online' | 'offline' | 'syncing' | 'error';

export interface StatusIndicatorProps {
  status: SystemStatus;
  label: string;
  className?: string;
}

function getStatusIcon(status: SystemStatus) {
  switch (status) {
    case 'online':
      return <Wifi size={14} strokeWidth={1.75} />;
    case 'offline':
      return <CloudOff size={14} strokeWidth={1.75} />;
    case 'syncing':
      return <RefreshCw size={14} strokeWidth={1.75} />;
    case 'error':
      return <XCircle size={14} strokeWidth={1.75} />;
  }
}

export function StatusIndicator({
  status,
  label,
  className = '',
}: StatusIndicatorProps) {
  const classes = ['bp-status', `bp-status--${status}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes} role="status">
      <span className="bp-status__dot" aria-hidden="true" />
      <span aria-hidden="true">{getStatusIcon(status)}</span>
      <span>{label}</span>
    </span>
  );
}
