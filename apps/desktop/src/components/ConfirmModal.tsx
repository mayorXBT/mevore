import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, ShieldCheck } from 'lucide-react';
import type { DeleteMode, DeleteSummary, ScanCandidate } from '@mevore/core';
import { formatBytes } from '../api';

interface ConfirmModalProps {
  open: boolean;
  items: ScanCandidate[];
  dryRun: boolean;
  mode: DeleteMode;
  allowPermanentDelete: boolean;
  freedResult: DeleteSummary | null;
  onCancel: () => void;
  onConfirm: (confirmedIds: string[]) => void;
  onViewJournal: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  items,
  dryRun,
  mode,
  allowPermanentDelete,
  freedResult,
  onCancel,
  onConfirm,
  onViewJournal,
}) => {
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (open) {
      setCheckedIds(new Set(items.map((i) => i.id)));
    }
  }, [open, items]);

  if (!open) return null;

  const effectiveMode: DeleteMode =
    mode === 'permanent' && allowPermanentDelete ? 'permanent' : 'recycle_bin';
  const confirmedList = items.filter((i) => checkedIds.has(i.id));
  const totalBytes = confirmedList.reduce((acc, i) => acc + i.sizeBytes, 0);

  const toggle = (id: string) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <>
      <div className="mv-scrim" onClick={onCancel} aria-hidden="true" />
      <div className="mv-sheet" role="dialog" aria-modal="true" aria-label="Confirm cleanup">
        {freedResult ? (
          <div className="mv-freed">
            <CheckCircle2 size={32} style={{ color: 'var(--green)' }} />
            <div className="mv-freed-num num">
              {freedResult.dryRun ? `Would free ${formatBytes(freedResult.freedBytes)}` : `Freed ${formatBytes(freedResult.freedBytes)}`}
            </div>
            <p>
              {freedResult.dryRun
                ? `Dry-run verified ${freedResult.results.length} item(s) against the hard denylist. No files were touched.`
                : `Moved ${freedResult.results.length} item(s) via ${freedResult.mode === 'recycle_bin' ? 'Recycle Bin' : 'permanent delete'} and logged to your local journal.`}
            </p>
            <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
              <button type="button" className="mv-btn-ghost" onClick={onViewJournal}>
                View journal
              </button>
              <button type="button" className="mv-primary" onClick={onCancel}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mv-sheet-head">
              <b>{dryRun ? 'Confirm dry-run cleanup' : 'Confirm cleanup'}</b>
              <span className="num" style={{ fontSize: '12px', color: 'rgb(var(--fg) / 0.6)' }}>
                {confirmedList.length} selected · {formatBytes(totalBytes)}
              </span>
            </div>

            {dryRun && (
              <div className="mv-mode-banner">
                <span className="mv-status-dot amber" aria-hidden="true" />
                <span>Dry-run mode — no files will be modified</span>
              </div>
            )}

            <div className="mv-sheet-body" style={{ maxHeight: '320px' }}>
              {items.map((item) => {
                const isChecked = checkedIds.has(item.id);
                return (
                  <div key={item.id} className="mv-row" onClick={() => toggle(item.id)}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      aria-label={`Confirm ${item.name}`}
                      className="mv-cb"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggle(item.id);
                      }}
                    >
                      {isChecked && <Check size={10} strokeWidth={3} />}
                    </button>
                    <div className="mv-gtext">
                      <span className="mv-title">{item.name}</span>
                      <span className="mv-subt">{item.path}</span>
                    </div>
                    <span className="mv-size num">{formatBytes(item.sizeBytes)}</span>
                  </div>
                );
              })}
            </div>

            <div className="mv-sheet-foot">
              <span className="mv-quiet">
                <ShieldCheck size={13} style={{ color: 'var(--green)', flexShrink: 0 }} />
                {effectiveMode === 'recycle_bin' ? 'Recycle Bin · Denylist re-checked' : 'Permanent delete (opt-in)'}
              </span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="button" className="mv-btn-ghost" onClick={onCancel}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="mv-primary"
                  style={
                    effectiveMode === 'permanent' && !dryRun
                      ? { background: 'var(--red)', color: '#fff' }
                      : undefined
                  }
                  disabled={confirmedList.length === 0}
                  onClick={() => onConfirm(confirmedList.map((i) => i.id))}
                >
                  {dryRun
                    ? 'Run dry-run'
                    : effectiveMode === 'recycle_bin'
                      ? 'Clean up'
                      : 'Delete permanently'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
};
