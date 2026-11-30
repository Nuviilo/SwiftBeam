import React from 'react';

interface BeaconEmblemProps {
  active?: boolean;
  size?: number;
}

export const BeaconEmblem: React.FC<BeaconEmblemProps> = ({ active = true, size = 160 }) => {
  return (
    <div
      className={`relative flex items-center justify-center select-none ${active ? 'animate-beacon' : ''}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 160 160"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Outer precision orbit ring */}
        <circle
          cx="80"
          cy="80"
          r="66"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          className="text-blue-500/35 dark:text-blue-400/30"
        />

        {/* Dual directional signal arcs */}
        <path
          d="M34 52 A54 54 0 0 1 126 52"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          className="text-blue-600/80 dark:text-blue-400/85"
        />
        <path
          d="M126 108 A54 54 0 0 1 34 108"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          className="text-blue-600/80 dark:text-blue-400/85"
        />

        {/* Mid structural containment ring */}
        <circle
          cx="80"
          cy="80"
          r="38"
          stroke="currentColor"
          strokeWidth="1.5"
          className="text-blue-500/25 dark:text-blue-400/25"
        />

        {/* Crisp faceted core */}
        <rect
          x="58"
          y="58"
          width="44"
          height="44"
          rx="14"
          transform="rotate(45 80 80)"
          className="fill-blue-600 dark:fill-blue-500"
        />

        {/* Inner beam chevron */}
        <path
          d="M73 84 L80 75 L87 84"
          stroke="white"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
