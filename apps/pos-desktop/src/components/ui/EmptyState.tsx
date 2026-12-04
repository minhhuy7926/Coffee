import type { ReactNode } from 'react';
import { PackageOpen } from 'lucide-react';

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div className={['bp-empty', className].filter(Boolean).join(' ')}>
      <span className="bp-empty__icon" aria-hidden="true">
        {icon ?? <PackageOpen size={24} strokeWidth={1.75} />}
      </span>
      <p className="bp-empty__title">{title}</p>
      <p className="bp-empty__description">{description}</p>
      {action && <div className="bp-empty__action">{action}</div>}
    </div>
  );
}
