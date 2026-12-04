import React from 'react';

interface GaugeProps {
  label: string;
  percent: number;
  active?: boolean;
  onClick: () => void;
}

const RAMP = ['#3B82F6', '#4ADE80', '#FBBF24', '#FB923C', '#F87171'];
const TOTAL_TICKS = 60;

function tickColor(fraction: number): string {
  const idx = Math.min(RAMP.length - 1, Math.floor(fraction * RAMP.length));
  return RAMP[idx];
}

/**
 * 60-tick segmented radial arc gauge (64x64px, 270-degree sweep).
 */
export const Gauge: React.FC<GaugeProps> = ({ label, percent, active, onClick }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const litCount = Math.round((clamped / 100) * TOTAL_TICKS);

  const ticks = Array.from({ length: TOTAL_TICKS }, (_, i) => {
    const startDeg = 135;
    const sweepDeg = 270;
    const angleDeg = startDeg + (i / (TOTAL_TICKS - 1)) * sweepDeg;
    const rad = (angleDeg * Math.PI) / 180;
    const rOuter = 29;
    const rInner = 24.5;
    const x1 = 32 + Math.cos(rad) * rInner;
    const y1 = 32 + Math.sin(rad) * rInner;
    const x2 = 32 + Math.cos(rad) * rOuter;
    const y2 = 32 + Math.sin(rad) * rOuter;
    const isLit = i < litCount;
    const stroke = isLit ? tickColor(i / TOTAL_TICKS) : 'var(--tick-empty)';
    return (
      <line
        key={i}
        x1={x1.toFixed(2)}
        y1={y1.toFixed(2)}
        x2={x2.toFixed(2)}
        y2={y2.toFixed(2)}
        stroke={stroke}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    );
  });

  return (
    <div className="mv-gauge">
      <div className="mv-dial" aria-hidden="true">
        <svg width="64" height="64" viewBox="0 0 64 64">
          {ticks}
        </svg>
        <span className="mv-dial-num num">
          {clamped}
          <small>%</small>
        </span>
      </div>
      <button
        type="button"
        className={`mv-g-label ${active ? 'active' : ''}`}
        onClick={onClick}
        aria-label={`Inspect ${label} (${clamped}%) and processes`}
      >
        {label}
      </button>
    </div>
  );
};
