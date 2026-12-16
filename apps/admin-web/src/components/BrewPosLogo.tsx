export interface BrewPosLogoProps {
  readonly size?: number;
  readonly className?: string;
  readonly tone?: 'dark' | 'brass';
}

/**
 * Option B mark: dark or brass tile with contrasting cup, steam, and base rule.
 * Colours mirror design-system tokens (ink-900, white, brass-400) because
 * SVG presentation attributes cannot read CSS custom properties.
 */
export function BrewPosLogo({ size = 36, className, tone = 'dark' }: BrewPosLogoProps) {
  const isBrass = tone === 'brass';
  const tileFill = isBrass ? '#C9A46A' : '#111111';
  const cupFill = isBrass ? '#111111' : '#FFFFFF';
  const accentFill = isBrass ? '#111111' : '#C9A46A';
  const beanFill = isBrass ? '#C9A46A' : '#111111';
  const beanSeamStroke = isBrass ? '#111111' : '#FFFFFF';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      data-tone={tone}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="60" height="60" rx="10" fill={tileFill} />
      <path d="M23.5 21C21.8 18.2 25.2 15.2 23.5 12.2" stroke={accentFill} strokeWidth="3" strokeLinecap="round" />
      <path d="M31.5 20C29.8 17 33.2 14 31.5 10.8" stroke={accentFill} strokeWidth="3" strokeLinecap="round" />
      <path
        d="M42 29.5H45C48.3137 29.5 51 32.1863 51 35.5C51 38.8137 48.3137 41.5 45 41.5H42"
        stroke={cupFill}
        strokeWidth="3.8"
        strokeLinecap="round"
      />
      <path
        d="M15 26C15 25.1716 15.6716 24.5 16.5 24.5H42C42.8284 24.5 43.5 25.1716 43.5 26V35.5C43.5 42.9558 37.4558 49 30 49H28.5C21.0442 49 15 42.9558 15 35.5V26Z"
        fill={cupFill}
      />
      <ellipse cx="29.25" cy="36.2" rx="4.5" ry="6.2" transform="rotate(-22 29.25 36.2)" fill={beanFill} />
      <path d="M27.6 31.1C29.4 34 28.9 38.1 30.9 41.3" stroke={beanSeamStroke} strokeWidth="1.6" strokeLinecap="round" />
      <rect x="13.5" y="51.5" width="32" height="3.2" rx="1.6" fill={accentFill} />
    </svg>
  );
}
