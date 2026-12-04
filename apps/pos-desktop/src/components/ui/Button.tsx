import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { Loader2 } from 'lucide-react';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'destructive';

export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingText?: string;
  leadingIcon?: ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  loadingText,
  leadingIcon,
  disabled = false,
  type = 'button',
  className = '',
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const isBlocked = disabled || loading;

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    if (isBlocked) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  };

  const sizeClass = size === 'md' ? '' : `bp-btn--${size}`;
  const loadingClass = loading ? 'bp-btn--loading' : '';
  const classes = ['bp-btn', `bp-btn--${variant}`, sizeClass, loadingClass, className]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type={type}
      className={classes}
      disabled={isBlocked}
      aria-disabled={isBlocked || undefined}
      aria-busy={loading || undefined}
      onClick={handleClick}
      {...rest}
    >
      {loading ? (
        <Loader2
          size={16}
          strokeWidth={1.75}
          className="bp-btn__spinner"
          aria-hidden="true"
        />
      ) : (
        leadingIcon && <span aria-hidden="true">{leadingIcon}</span>
      )}
      <span>{loading && loadingText ? loadingText : children}</span>
    </button>
  );
}
