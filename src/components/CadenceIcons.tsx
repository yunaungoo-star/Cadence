import React from 'react';

interface CadenceIconProps {
  className?: string;
  variant?: 'nav' | 'hero';
}

export const LIVE_DASHBOARD_ICON_SRC = '/src/assets/images/live_dashboard_icon_1796629735398.jpg';
export const NETWORK_OBSERVABILITY_ICON_SRC = '/src/assets/images/network_observability_icon_1796629733893.jpg';

export const LiveDashboardIcon: React.FC<CadenceIconProps> = ({
  className = 'w-4 h-4',
  variant = 'nav',
}) => {
  if (variant === 'hero') {
    return (
      <img
        src={LIVE_DASHBOARD_ICON_SRC}
        alt=""
        referrerPolicy="no-referrer"
        decoding="async"
        className={`w-full h-full object-cover scale-[1.15] select-none pointer-events-none ${className}`}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      <path
        d="M 4.5 17 A 8.5 8.5 0 1 1 19.5 17"
        stroke="currentColor"
        strokeOpacity="0.35"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M 4.5 17 A 8.5 8.5 0 0 1 17.8 7.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <line
        x1="12"
        y1="13.5"
        x2="16.2"
        y2="9.2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="13.5" r="1.75" fill="currentColor" />
      <rect x="8.2" y="17.2" width="1.8" height="3.3" rx="0.7" fill="currentColor" fillOpacity="0.7" />
      <rect x="11.1" y="16" width="1.8" height="4.5" rx="0.7" fill="currentColor" />
      <rect x="14" y="17.5" width="1.8" height="3" rx="0.7" fill="currentColor" fillOpacity="0.7" />
    </svg>
  );
};

export const NetworkObservabilityIcon: React.FC<CadenceIconProps> = ({
  className = 'w-4 h-4',
  variant = 'nav',
}) => {
  if (variant === 'hero') {
    return (
      <img
        src={NETWORK_OBSERVABILITY_ICON_SRC}
        alt=""
        referrerPolicy="no-referrer"
        decoding="async"
        className={`w-full h-full object-cover scale-[1.04] select-none pointer-events-none ${className}`}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
      shapeRendering="geometricPrecision"
    >
      <circle
        cx="12"
        cy="12"
        r="8.5"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.5"
        strokeDasharray="2.5 2.5"
      />
      <g stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
        <line x1="12" y1="12" x2="12" y2="4.8" />
        <line x1="12" y1="12" x2="5.5" y2="16.5" />
        <line x1="12" y1="12" x2="18.5" y2="16.5" />
        <line x1="5.5" y1="16.5" x2="18.5" y2="16.5" strokeOpacity="0.45" strokeWidth="1.3" />
      </g>
      <circle cx="12" cy="4.8" r="2" fill="currentColor" />
      <circle cx="5.5" cy="16.5" r="2" fill="currentColor" />
      <circle cx="18.5" cy="16.5" r="2" fill="currentColor" />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
    </svg>
  );
};
