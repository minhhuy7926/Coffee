export interface BrewPosLogoProps {
  readonly className?: string;
  readonly size?: number;
}

/** Minimalist geometric coffee cup & steam emblem matching BrewPOS typography. */
export function BrewPosLogo({ className, size = 28 }: BrewPosLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Clean geometric steam ribbons */}
      <path
        d="M22 18C22 14.5 25 13 25 9.5M32 16C32 12.5 35 11 35 7.5"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      {/* Coffee cup bowl */}
      <path
        d="M14 25H44V35.5C44 43.8 37.3 50.5 29 50.5C20.7 50.5 14 43.8 14 35.5V25Z"
        fill="currentColor"
      />
      {/* Balanced cup handle */}
      <path
        d="M44 28.5H48C51.3 28.5 54 31.2 54 34.5C54 37.8 51.3 40.5 48 40.5H43.5"
        stroke="currentColor"
        strokeWidth="3.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Saucer baseline */}
      <path
        d="M12 56H46"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}
