import { formatVnd } from '../../utils/formatMoney';

export interface MoneyDisplayProps {
  amountVnd: number;
  size?: 'sm' | 'md' | 'lg';
  alignRight?: boolean;
  className?: string;
}

export function MoneyDisplay({
  amountVnd,
  size = 'md',
  alignRight = false,
  className = '',
}: MoneyDisplayProps) {
  const classes = [
    'bp-money',
    `bp-money--${size}`,
    alignRight ? 'bp-money--right' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return <span className={classes}>{formatVnd(amountVnd)}</span>;
}
