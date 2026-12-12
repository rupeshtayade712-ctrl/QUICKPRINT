import React from 'react';

interface QuickLogoProps {
  showTagline?: boolean;
  onClick?: () => void;
}

export function QuickLogo({ showTagline = false, onClick }: QuickLogoProps) {
  const content = (
    <span className="inline-flex flex-col text-left">
      <span className="inline-flex items-center gap-2">
        <svg
          width="28"
          height="28"
          viewBox="0 0 28 28"
          fill="none"
          aria-hidden="true"
          className="shrink-0"
        >
          <rect x="2" y="2" width="24" height="24" rx="7" fill="var(--primary-dark)" />
          <path
            d="M15.4 6.5L8.75 15.75H14L12.6 21.5L19.25 12.25H14L15.4 6.5Z"
            fill="var(--primary)"
          />
          <circle cx="20.2" cy="20.2" r="1.75" fill="#FFFFFF" />
        </svg>
        <span
          className="text-xl font-extrabold tracking-tight leading-none whitespace-nowrap"
          style={{ color: 'var(--text)' }}
        >
          <span style={{ color: 'var(--primary)' }}>Q</span>UICK
        </span>
      </span>
      {showTagline && (
        <span className="mt-1 text-xs font-medium" style={{ color: 'var(--muted)' }}>
          Quick prints. No queue chaos.
        </span>
      )}
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="inline-flex items-center cursor-pointer rounded-lg focus-visible:outline-none"
      >
        {content}
      </button>
    );
  }

  return content;
}
