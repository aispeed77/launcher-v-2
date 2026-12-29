interface ExaltLogoProps {
  size?: number;
  accent?: string;
  tileBg?: string;
  className?: string;
  showWordmark?: boolean;
  wordmarkClassName?: string;
}

/**
 * Official EXALT geometric "G" monogram matching launcher/ui/icon.png.
 */
export function ExaltLogoMark({
  size = 28,
  accent = '#B8FF2C',
  tileBg = '#0D1015',
  className = '',
}: Omit<ExaltLogoProps, 'showWordmark' | 'wordmarkClassName'>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 ${className}`}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="14" fill={tileBg} />
      <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="13.25" stroke={accent} strokeOpacity="0.28" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="16.5" stroke={accent} strokeWidth="9" />
      <rect x="31" y="27.5" width="21" height="9" rx="1.2" fill={accent} />
      <rect x="46" y="24.5" width="7" height="3" fill={tileBg} />
    </svg>
  );
}

export function ExaltLogo({
  size = 30,
  accent = '#B8FF2C',
  tileBg = '#0D1015',
  className = '',
  showWordmark = true,
  wordmarkClassName = 'text-2xl',
}: ExaltLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <ExaltLogoMark size={size} accent={accent} tileBg={tileBg} />
      {showWordmark && (
        <span className={`font-display font-bold tracking-[0.09em] text-[#F1F3F5] leading-none ${wordmarkClassName}`}>
          EXALT
        </span>
      )}
    </span>
  );
}
