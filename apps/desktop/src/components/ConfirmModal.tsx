import React, { useEffect, useState } from 'react';
import { HardDrive, Trash2, X } from 'lucide-react';
import type { DeleteMode, ScanCandidate, WindowsDriveInfo } from '@mevore/core';
import { formatBytes } from '../api';

export interface ConfirmModalProps {
  open: boolean;
  items: ScanCandidate[];
  initialIntent: 'delete' | 'offload';
  deleteMode: DeleteMode;
  dryRun: boolean;
  externalDrives: WindowsDriveInfo[];
  selectedExternalDrive: string;
  onSelectExternalDrive: (drive: string) => void;
  onConfirmDelete: () => void;
  onConfirmOffload: (targetDrive: string, recycleOriginals: boolean) => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  items,
  initialIntent,
  deleteMode,
  dryRun,
  externalDrives,
  selectedExternalDrive,
  onSelectExternalDrive,
  onConfirmDelete,
  onConfirmOffload,
  onCancel,
}) => {
  const [intent, setIntent] = useState<'delete' | 'offload'>(initialIntent);
  const [recycleOriginals, setRecycleOriginals] = useState(false);

  useEffect(() => {
    if (open) {
      setIntent(initialIntent);
      setRecycleOriginals(false);
    }
  }, [open, initialIntent]);

  if (!open) return null;

  const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);
  const hasExternal = externalDrives.length > 0;
  const activeDrive =
    externalDrives.find((d) => d.drive === selectedExternalDrive) ?? externalDrives[0];

  return (
    <div className="iso-backdrop" onClick={onCancel} role="dialog" aria-modal="true" aria-label="Confirm action">
      <div className="iso-modal" onClick={(e) => e.stopPropagation()}>
        <div className="iso-modal-head">
          <div>
            <div className="iso-eyebrow">CONFIRM SELECTION</div>
            <h2 className="iso-modal-title">
              {items.length} {items.length === 1 ? 'item' : 'items'} ·{' '}
              <span className="iso-mono-num">{formatBytes(totalBytes)}</span>
            </h2>
          </div>
          <button type="button" className="iso-icon-btn" onClick={onCancel} aria-label="Close">
            <X size={15} />
          </button>
        </div>

        {hasExternal && (
          <div className="iso-seg-full" role="tablist" aria-label="Action mode">
            <button
              type="button"
              role="tab"
              aria-selected={intent === 'delete'}
              className={`iso-seg-btn ${intent === 'delete' ? 'iso-seg-active' : ''}`}
              onClick={() => setIntent('delete')}
            >
              <Trash2 size={13} />
              <span>{deleteMode === 'permanent' ? 'Delete' : 'Recycle Bin'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={intent === 'offload'}
              className={`iso-seg-btn ${intent === 'offload' ? 'iso-seg-active' : ''}`}
              onClick={() => setIntent('offload')}
            >
              <HardDrive size={13} />
              <span>Move to {activeDrive?.drive.replace(/\\$/, '') || 'External'}</span>
            </button>
          </div>
        )}

        <div className="iso-modal-list">
          {items.slice(0, 6).map((item) => (
            <div key={item.id} className="iso-modal-row">
              <div className="iso-modal-row-main">
                <div className="iso-modal-row-name">{item.name}</div>
                <div className="iso-mono-path">{item.path}</div>
              </div>
              <div className="iso-mono-num iso-modal-row-size">{formatBytes(item.sizeBytes)}</div>
            </div>
          ))}
          {items.length > 6 && (
            <div className="iso-modal-more">+ {items.length - 6} additional selected items</div>
          )}
        </div>

        {intent === 'offload' && hasExternal && activeDrive ? (
          <div className="iso-offload-box">
            <label className="iso-field-label" htmlFor="iso-ext-drive-select">
              External archive drive (BLAKE3 verified)
            </label>
            <select
              id="iso-ext-drive-select"
              className="iso-select"
              value={activeDrive.drive}
              onChange={(e) => onSelectExternalDrive(e.target.value)}
            >
              {externalDrives.map((d) => (
                <option key={d.drive} value={d.drive}>
                  {d.drive} {d.label} ({formatBytes(d.freeBytes)} free · {d.fileSystem || 'USB'})
                </option>
              ))}
            </select>
            <p className="iso-help-text">
              Copies every file to <code>{activeDrive.drive}Mevore-Archive\</code>, verifies BLAKE3 hashes, writes a standalone manifest, then removes originals permanently.
            </p>
            <label className="iso-check-inline">
              <input
                type="checkbox"
                checked={recycleOriginals}
                onChange={(e) => setRecycleOriginals(e.target.checked)}
              />
              <span>Send originals to Recycle Bin instead (opt-in)</span>
            </label>
            {recycleOriginals && (
              <div className="iso-notice-warn">
                Space on C: returns only when you empty the Recycle Bin, because the Recycle Bin lives on C:.
              </div>
            )}
          </div>
        ) : (
          <div className="iso-help-box">
            {dryRun
              ? 'Dry-run mode is on: nothing will be removed from disk, and the simulated batch will be logged to the JSONL journal.'
              : deleteMode === 'permanent'
                ? 'Permanent delete is enabled in Settings. Files will bypass the Recycle Bin and cannot be restored.'
                : 'Files move to the Windows Recycle Bin by default and are logged to the audit journal for one-click restore.'}
          </div>
        )}

        <div className="iso-modal-foot">
          <button type="button" className="iso-btn-ghost" onClick={onCancel}>
            Cancel
          </button>
          {intent === 'offload' && activeDrive ? (
            <button
              type="button"
              className="iso-btn-primary"
              onClick={() => onConfirmOffload(activeDrive.drive, recycleOriginals)}
            >
              {dryRun
                ? `Simulate move to ${activeDrive.drive.replace(/\\$/, '')}`
                : `Move to ${activeDrive.drive.replace(/\\$/, '')} · ${formatBytes(totalBytes)}`}
            </button>
          ) : (
            <button type="button" className="iso-btn-primary" onClick={onConfirmDelete}>
              {dryRun
                ? 'Run dry-run preview'
                : deleteMode === 'permanent'
                  ? `Delete permanently · ${formatBytes(totalBytes)}`
                  : `Move to Recycle Bin · ${formatBytes(totalBytes)}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
