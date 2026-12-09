import React from 'react';
import type { ScanCategory } from '@mevore/core';

export const BrandCubeSvg: React.FC = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
    <polygon points="12,3 21,7.5 12,12 3,7.5" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="3,7.5 12,12 12,21 3,16.5" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="21,7.5 12,12 12,21 21,16.5" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
);

interface DriveUnitSvgProps {
  usedFraction: number;
  clutterFraction: number;
}

/**
 * Original 2:1 isometric cutaway drive volume block showing used system data,
 * reclaimable clutter strata (vermilion), and dashed free headroom.
 */
export const DriveUnitSvg: React.FC<DriveUnitSvgProps> = ({ usedFraction, clutterFraction }) => {
  const clampedUsed = Math.max(0.18, Math.min(0.88, usedFraction));
  const clampedClutter = Math.max(0.06, Math.min(clampedUsed - 0.08, clutterFraction));
  const totalHeight = 52;
  const clutterH = Math.max(8, Math.round(totalHeight * clampedClutter));
  const dataH = Math.max(14, Math.round(totalHeight * (clampedUsed - clampedClutter)));
  const baseBottomY = 108;
  const dataTopY = baseBottomY - dataH;
  const clutterTopY = dataTopY - clutterH;
  const capTopY = baseBottomY - totalHeight;

  return (
    <svg className="iso-drive-svg" viewBox="0 0 132 118" aria-hidden="true">
      <polygon points="66,115 118,89 66,63 14,89" fill="var(--iso-ink)" opacity="0.08" />
      {/* Base platter */}
      <polygon points="18,86 66,110 66,104 18,80" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
      <polygon points="114,86 66,110 66,104 114,80" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
      {/* Active data slab */}
      <polygon
        points={`18,${dataTopY - 24} 66,${dataTopY} 66,${baseBottomY - 4} 18,${baseBottomY - 28}`}
        fill="var(--iso-face-left)"
        stroke="var(--iso-stroke)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <polygon
        points={`114,${dataTopY - 24} 66,${dataTopY} 66,${baseBottomY - 4} 114,${baseBottomY - 28}`}
        fill="var(--iso-face-right)"
        stroke="var(--iso-stroke)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Drive slot & LED */}
      <line x1="27" y1={baseBottomY - 27} x2="51" y2={baseBottomY - 15} stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="58" cy={baseBottomY - 11} r="2.2" fill="var(--iso-safe)" stroke="var(--iso-stroke)" strokeWidth="1.1" />
      {/* Vermilion clutter stratum */}
      <polygon
        points={`18,${clutterTopY - 24} 66,${clutterTopY} 66,${dataTopY} 18,${dataTopY - 24}`}
        fill="var(--iso-accent)"
        stroke="var(--iso-stroke)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <polygon
        points={`114,${clutterTopY - 24} 66,${clutterTopY} 66,${dataTopY} 114,${dataTopY - 24}`}
        fill="var(--iso-accent-right)"
        stroke="var(--iso-stroke)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <polygon
        points={`66,${clutterTopY - 48} 114,${clutterTopY - 24} 66,${clutterTopY} 18,${clutterTopY - 24}`}
        fill="var(--iso-accent-top)"
        stroke="var(--iso-stroke)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Dashed free-space headroom wireframe */}
      <polygon
        points={`66,${capTopY - 48} 114,${capTopY - 24} 66,${capTopY} 18,${capTopY - 24}`}
        fill="none"
        stroke="var(--iso-ink-3)"
        strokeWidth="1.25"
        strokeDasharray="4 3"
        strokeLinejoin="round"
      />
      <line x1="18" y1={capTopY - 24} x2="18" y2={clutterTopY - 24} stroke="var(--iso-ink-3)" strokeWidth="1.2" strokeDasharray="3 3" />
      <line x1="114" y1={capTopY - 24} x2="114" y2={clutterTopY - 24} stroke="var(--iso-ink-3)" strokeWidth="1.2" strokeDasharray="3 3" />
      <line x1="66" y1={capTopY} x2="66" y2={clutterTopY} stroke="var(--iso-ink-3)" strokeWidth="1.2" strokeDasharray="3 3" />
    </svg>
  );
};

export const CategoryIsoIcon: React.FC<{ category: ScanCategory }> = ({ category }) => {
  switch (category) {
    case 'dev_artifacts':
      // Stacked crate of nested boxes
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="18,16 30,22 18,28 6,22" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="6,22 18,28 18,34 6,28" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="30,22 18,28 18,34 30,28" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="18,6 26,10 18,14 10,10" fill="var(--iso-accent-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="10,10 18,14 18,21 10,17" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="26,10 18,14 18,21 26,17" fill="var(--iso-accent-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'package_cache':
    case 'shader_cache':
      // Shelf of parcels
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="18,19 32,26 18,33 4,26" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="12,11 18,14 12,17 6,14" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="6,14 12,17 12,24 6,21" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="18,14 12,17 12,24 18,21" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="23,14 29,17 23,20 17,17" fill="var(--iso-accent-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="17,17 23,20 23,27 17,24" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="29,17 23,20 23,27 29,24" fill="var(--iso-accent-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'windows_old':
    case 'windows_update':
    case 'winsxs':
      // Archive cabinet
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="18,5 28,10 18,15 8,10" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="8,10 18,15 18,32 8,27" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="28,10 18,15 18,32 28,27" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <line x1="8" y1="18.5" x2="18" y2="23.5" stroke="var(--iso-stroke)" strokeWidth="1.3" />
          <line x1="11.5" y1="15.2" x2="14.5" y2="16.7" stroke="var(--iso-accent)" strokeWidth="1.8" strokeLinecap="round" />
          <line x1="11.5" y1="23.5" x2="14.5" y2="25" stroke="var(--iso-stroke)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'crash_dumps':
      // Cracked tile / debris
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="16,13 24,17 15,21.5 7,17.5" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="7,17.5 15,21.5 15,26.5 7,22.5" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="24,17 15,21.5 15,26.5 24,22" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="25,18 31,21 23,25 17,22" fill="var(--iso-accent-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="17,22 23,25 23,30 17,27" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="31,21 23,25 23,30 31,26" fill="var(--iso-accent-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    case 'recycle_bin':
      // Open isometric bin
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="18,9 27,13.5 18,18 9,13.5" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="18,11 22,13 18,15 14,13" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.2" strokeLinejoin="round" />
          <polygon points="9,13.5 18,18 17,31 11,28" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="27,13.5 18,18 17,31 25,27" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    default:
      // Loose stacked sheets (temp, browser_cache, old_downloads, thumbnails, etc.)
      return (
        <svg className="iso-cat-svg" viewBox="0 0 36 36" aria-hidden="true">
          <polygon points="18,19 30,25 18,31 6,25" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="18,14 30,20 18,26 6,20" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <polygon points="18,9 30,15 18,21 6,15" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
          <line x1="14" y1="14" x2="22" y2="18" stroke="var(--iso-accent)" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
};

/**
 * Animated 2:1 isometric conveyor feeding blocks into a press/compactor (2.4s loop, respects prefers-reduced-motion).
 */
export const ConveyorSceneSvg: React.FC = () => (
  <svg className="iso-scene-svg" viewBox="0 0 280 148" aria-hidden="true">
    <polygon points="140,136 250,82 140,28 30,82" fill="var(--iso-ink)" opacity="0.06" />
    {/* Belt legs */}
    <polygon points="48,74 54,77 54,96 48,93" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    <polygon points="104,102 110,105 110,124 104,121" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    {/* Conveyor track */}
    <polygon points="40,56 64,44 176,100 152,112" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="40,56 152,112 152,120 40,64" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <circle cx="54" cy="67" r="2" fill="var(--iso-stroke)" />
    <circle cx="78" cy="79" r="2" fill="var(--iso-stroke)" />
    <circle cx="102" cy="91" r="2" fill="var(--iso-stroke)" />
    <circle cx="126" cy="103" r="2" fill="var(--iso-stroke)" />
    {/* Animated items riding belt */}
    <g className="iso-belt-item iso-belt-item-1">
      <polygon points="74,48 86,42 98,48 86,54" fill="var(--iso-accent-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
      <polygon points="74,48 86,54 86,66 74,60" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
      <polygon points="98,48 86,54 86,66 98,60" fill="var(--iso-accent-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    </g>
    <g className="iso-belt-item iso-belt-item-2">
      <polygon points="74,48 86,42 98,48 86,54" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
      <polygon points="74,48 86,54 86,66 74,60" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
      <polygon points="98,48 86,54 86,66 98,60" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    </g>
    {/* Compactor / Transfer Housing */}
    <polygon points="146,56 194,32 242,56 194,80" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="146,56 194,80 194,132 146,108" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="242,56 194,80 194,132 242,108" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    {/* Intake bay */}
    <polygon points="154,78 186,94 186,118 154,102" fill="var(--iso-stroke)" opacity="0.72" />
    <g className="iso-press-head">
      <polygon points="156,82 184,96 184,103 156,89" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.3" strokeLinejoin="round" />
    </g>
    <circle cx="194" cy="56" r="4.5" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.3" className="iso-status-lamp" />
  </svg>
);

export const DoneBlockSvg: React.FC = () => (
  <svg width="96" height="84" viewBox="0 0 112 96" aria-hidden="true">
    <polygon points="56,88 100,66 56,44 12,66" fill="var(--iso-ink)" opacity="0.07" />
    <polygon points="56,36 96,56 56,76 16,56" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="16,56 56,76 56,86 16,66" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="96,56 56,76 56,86 96,66" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="56,16 74,25 56,34 38,25" fill="var(--iso-safe-bg)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="38,25 56,34 56,47 38,38" fill="var(--iso-safe)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="74,25 56,34 56,47 74,38" fill="var(--iso-stroke)" opacity="0.7" />
    <polyline points="49,25 54,28 63,21" fill="none" stroke="var(--iso-safe)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const EmptySlabSvg: React.FC = () => (
  <svg width="104" height="88" viewBox="0 0 116 96" aria-hidden="true">
    <polygon points="58,86 102,64 58,42 14,64" fill="var(--iso-ink)" opacity="0.07" />
    <polygon points="58,36 96,55 58,74 20,55" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="20,55 58,74 58,83 20,64" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="96,55 58,74 58,83 96,64" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="58,43 82,55 58,67 34,55" fill="var(--iso-surface-alt)" stroke="var(--iso-stroke)" strokeWidth="1.2" strokeLinejoin="round" />
    <path d="M58 12 L61 21 L70 24 L61 27 L58 36 L55 27 L46 24 L55 21 Z" fill="var(--iso-accent)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
);

export const ErrorBarrierSvg: React.FC = () => (
  <svg width="104" height="88" viewBox="0 0 116 96" aria-hidden="true">
    <polygon points="58,86 102,64 58,42 14,64" fill="var(--iso-ink)" opacity="0.07" />
    <polygon points="58,36 96,55 58,74 20,55" fill="var(--iso-face-top)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="20,55 58,74 58,84 20,65" fill="var(--iso-face-left)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="96,55 58,74 58,84 96,65" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.5" strokeLinejoin="round" />
    <polygon points="34,42 38,44 38,60 34,58" fill="var(--iso-face-right)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    <polygon points="34,44 76,23 76,29 34,50" fill="var(--iso-error)" stroke="var(--iso-stroke)" strokeWidth="1.4" strokeLinejoin="round" />
    <polygon points="75,40 86,58 64,58" fill="var(--iso-error-bg)" stroke="var(--iso-error)" strokeWidth="1.6" strokeLinejoin="round" />
    <line x1="75" y1="46" x2="75" y2="52" stroke="var(--iso-error)" strokeWidth="1.8" strokeLinecap="round" />
    <circle cx="75" cy="55" r="1.1" fill="var(--iso-error)" />
  </svg>
);
