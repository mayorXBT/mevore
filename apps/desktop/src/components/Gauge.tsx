import React from 'react';

export interface GaugeProps {
  label: string;
  percent: number;
  detail?: string;
  onClick?: () => void;
}

/**
 * Compact horizontal drafting-bar telemetry chip for Memory, CPU, and GPU.
 * Replaces legacy circular tick dials with flat isometric-matched meters.
 */
export const Gauge: React.FC<GaugeProps> = ({ label, percent, detail, onClick }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const tone =
    clamped >= 85 ? 'iso-meter-high' : clamped >= 65 ? 'iso-meter-mid' : 'iso-meter-ok';

  return (
    <button
      type="button"
      className="iso-telemetry-chip"
      onClick={onClick}
      title={detail ? `${label}: ${clamped}% (${detail}) — click to inspect processes` : `${label}: ${clamped}%`}
    >
      <div className="iso-telemetry-top">
        <span className="iso-telemetry-label">{label}</span>
        <span className="iso-telemetry-val iso-mono-num">{clamped}%</span>
      </div>
      <div className="iso-telemetry-track" aria-hidden="true">
        <div className={`iso-telemetry-fill ${tone}`} style={{ width: `${clamped}%` }} />
      </div>
    </button>
  );
};
