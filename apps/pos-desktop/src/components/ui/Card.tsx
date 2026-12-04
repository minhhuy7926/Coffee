import type { ReactNode } from 'react';

export interface CardProps {
  title?: string;
  description?: string;
  headerAction?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Card({
  title,
  description,
  headerAction,
  children,
  className = '',
}: CardProps) {
  const classes = ['bp-card', className].filter(Boolean).join(' ');

  return (
    <section className={classes}>
      {(title || description || headerAction) && (
        <header className="bp-card__header">
          <div>
            {title && <h3 className="bp-card__title">{title}</h3>}
            {description && <p className="bp-card__description">{description}</p>}
          </div>
          {headerAction && <div>{headerAction}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Divider({ className = '' }: { className?: string }) {
  return <hr className={['bp-divider', className].filter(Boolean).join(' ')} />;
}
