import React from 'react';
import { formatBytes } from '../api';
import { DriveUnitSvg } from './IsometricArt';

export interface StorageBarProps {
  driveLabel: string;
  usedBytes: number;
  totalBytes: number;
  reclaimableBytes: number;
  selectedBytes: number;
  zoneCount: number;
  dryRun: boolean;
}

/**
 * Hero Isometric Drive Unit card replacing legacy linear tick bars.
 * Visualizes disk capacity as a 2:1 isometric storage block with fresh drafting summary copy.
 */
export const StorageBar: React.FC<StorageBarProps> = ({
  driveLabel,
  usedBytes,
  totalBytes,
  reclaimableBytes,
  selectedBytes,
  zoneCount,
  dryRun,
}) => {
  const safeTotal = Math.max(1, totalBytes);
  const usedFraction = usedBytes / safeTotal;
  const clutterFraction = reclaimableBytes / safeTotal;
  const displayBytes = selectedBytes > 0 ? selectedBytes : reclaimableBytes;
  const formatted = formatBytes(displayBytes);
  const [numPart, unitPart = 'B'] = formatted.split(' ');

  const summaryCopy =
    zoneCount === 0
      ? `No reclaimable zones spotted on ${driveLabel}.`
      : dryRun
        ? `Clutter mapped across ${zoneCount} ${zoneCount === 1 ? 'zone' : 'zones'}. Preview mode is active until you disable dry-run.`
        : `Clutter mapped across ${zoneCount} ${zoneCount === 1 ? 'zone' : 'zones'}. Confirm each item before anything moves.`;

  return (
    <section className="iso-hero-card" aria-label={`${driveLabel} storage overview`}>
      <DriveUnitSvg usedFraction={usedFraction} clutterFraction={clutterFraction} />
      <div className="iso-hero-meta">
        <div className="iso-eyebrow">{driveLabel} DRIVE VOLUME</div>
        <div className="iso-hero-figure">
          <span className="iso-mono-num">{numPart}</span>
          <span className="iso-hero-unit">{unitPart}</span>
        </div>
        <p className="iso-hero-caption">{summaryCopy}</p>
        <div className="iso-legend">
          <span className="iso-legend-item">
            <span className="iso-swatch iso-swatch-used" />
            <span className="iso-mono-num">{formatBytes(usedBytes)}</span> used
          </span>
          <span className="iso-legend-item">
            <span className="iso-swatch iso-swatch-clutter" />
            <span className="iso-mono-num">{formatBytes(reclaimableBytes)}</span> reclaimable
          </span>
        </div>
      </div>
    </section>
  );
};
