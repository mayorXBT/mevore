import React from 'react';

interface StorageBarProps {
  totalBytes: number;
  usedBytes: number;
  reclaimableBytes: number;
}

const SEGMENTS = 60;

export const StorageBar: React.FC<StorageBarProps> = ({
  totalBytes,
  usedBytes,
  reclaimableBytes,
}) => {
  const safeTotal = Math.max(1, totalBytes);
  const usedTicks = Math.min(SEGMENTS, Math.round((usedBytes / safeTotal) * SEGMENTS));
  const readyTicks = Math.min(usedTicks, Math.round((reclaimableBytes / safeTotal) * SEGMENTS));
  const solidUsed = Math.max(0, usedTicks - readyTicks);

  return (
    <div className="mv-dbar" role="img" aria-label="Drive usage segmented bar">
      {Array.from({ length: SEGMENTS }, (_, i) => {
        const cls = i < solidUsed ? 'used' : i < usedTicks ? 'ready' : '';
        return <span key={i} className={`mv-tick ${cls}`} />;
      })}
    </div>
  );
};
