import type { ReactNode } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Circle,
  Info,
  Tag,
} from 'lucide-react';

export type BadgeVariant =
  | 'default'
  | 'success'
  | 'warning'
  | 'error'
  | 'info'
  | 'neutral';

export interface BadgeProps {
  variant?: BadgeVariant;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

function getDefaultBadgeIcon(variant: BadgeVariant): ReactNode {
  switch (variant) {
    case 'success':
      return <CheckCircle2 size={14} strokeWidth={1.75} />;
    case 'warning':
      return <AlertTriangle size={14} strokeWidth={1.75} />;
    case 'error':
      return <AlertCircle size={14} strokeWidth={1.75} />;
    case 'info':
      return <Info size={14} strokeWidth={1.75} />;
    case 'neutral':
      return <Circle size={12} strokeWidth={1.75} />;
    case 'default':
    default:
      return <Tag size={14} strokeWidth={1.75} />;
  }
}

export function Badge({
  variant = 'default',
  icon,
  children,
  className = '',
}: BadgeProps) {
  const classes = ['bp-badge', `bp-badge--${variant}`, className]
    .filter(Boolean)
    .join(' ');

  return (
    <span className={classes}>
      <span aria-hidden="true">{icon ?? getDefaultBadgeIcon(variant)}</span>
      <span>{children}</span>
    </span>
  );
}
