import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { CleanupLevel, InstalledApp, ProcessEntry, ScanCandidate, WindowsDriveInfo } from '@mevore/core';

export interface PaletteAction {
  id: string;
  label: string;
  hint: string;
  danger?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  apps: InstalledApp[];
  processes: ProcessEntry[];
  candidates?: ScanCandidate[];
  drives?: WindowsDriveInfo[];
  onScan: () => void;
  onToggleDryRun: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onOpenApps: () => void;
  onOpenJournal: () => void;
  onSetLevel: (lvl: CleanupLevel) => void;
  onPreviewUninstall: (app: InstalledApp) => void;
  onForceQuit: (proc: ProcessEntry) => void;
  onRunDismDryRun: () => void;
  onRevealPath?: (targetPath: string) => void;
  onSelectDrive?: (drive: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  onClose,
  apps,
  processes,
  candidates = [],
  drives = [],
  onScan,
  onToggleDryRun,
  onToggleTheme,
  onOpenSettings,
  onOpenApps,
  onOpenJournal,
  onSetLevel,
  onPreviewUninstall,
  onForceQuit,
  onRunDismDryRun,
  onRevealPath,
  onSelectDrive,
}) => {
  const [query, setQuery] = useState('');
  const [selIndex, setSelIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelIndex(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const actions = useMemo<PaletteAction[]>(() => {
    const base: PaletteAction[] = [
      { id: 'scan', label: 'Scan storage targets', hint: 'Read-only', run: onScan },
      { id: 'lvl-safe', label: 'Cleanup level: Safe', hint: 'Level', run: () => onSetLevel('safe') },
      { id: 'lvl-bal', label: 'Cleanup level: Balanced', hint: 'Level', run: () => onSetLevel('balanced') },
      { id: 'lvl-agg', label: 'Cleanup level: Aggressive', hint: 'Level', run: () => onSetLevel('aggressive') },
      { id: 'apps', label: 'Installed apps & leftovers', hint: 'View', run: onOpenApps },
      { id: 'journal', label: 'Open deletion journal', hint: 'Audit', run: onOpenJournal },
      { id: 'dry', label: 'Toggle dry-run mode', hint: 'Safety', run: onToggleDryRun },
      { id: 'theme', label: 'Switch light / dark theme', hint: 'Appearance', run: onToggleTheme },
      { id: 'settings', label: 'Open settings & AI CLI', hint: 'Settings', run: onOpenSettings },
      { id: 'dism', label: 'Run WinSxS cleanup (DISM)', hint: 'Admin', run: onRunDismDryRun },
    ];

    for (const app of apps) {
      if (app.isProtectedSystemApp) continue;
      base.push({
        id: `uninstall-${app.id}`,
        label: `uninstall ${app.name}`,
        hint: 'Preview leftovers',
        run: () => onPreviewUninstall(app),
      });
    }

    for (const proc of processes) {
      if (proc.isSystem) continue;
      base.push({
        id: `quit-${proc.pid}`,
        label: `force quit ${proc.name}`,
        hint: `${Math.round(proc.memoryMb)} MB`,
        danger: true,
        run: () => onForceQuit(proc),
      });
    }

    if (onSelectDrive && drives.length > 1) {
      for (const d of drives) {
        base.push({
          id: `drive-${d.drive}`,
          label: `switch drive ${d.drive} (${d.label})`,
          hint: d.kind,
          run: () => onSelectDrive(d.drive),
        });
      }
    }

    if (onRevealPath) {
      for (const c of candidates) {
        if (c.dismOnly) continue;
        base.push({
          id: `reveal-${c.id}`,
          label: `reveal ${c.name}`,
          hint: 'File Explorer',
          run: () => onRevealPath(c.path),
        });
      }
    }

    return base;
  }, [
    apps,
    processes,
    candidates,
    drives,
    onScan,
    onSetLevel,
    onOpenApps,
    onOpenJournal,
    onToggleDryRun,
    onToggleTheme,
    onOpenSettings,
    onRunDismDryRun,
    onPreviewUninstall,
    onForceQuit,
    onRevealPath,
    onSelectDrive,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.slice(0, 10);
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    setSelIndex(0);
  }, [query]);

  if (!open) return null;

  return (
    <>
      <div className="mv-scrim" onClick={onClose} aria-hidden="true" />
      <div className="mv-sheet instant" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="mv-sheet-head">
          <b>Actions</b>
          <span className="mv-cap mv-cap-muted">Esc</span>
        </div>
        <div className="mv-pitems" role="listbox">
          {filtered.length === 0 && (
            <div style={{ padding: '12px', color: 'rgb(var(--fg) / 0.55)', fontSize: '12.5px' }}>
              No matching commands.
            </div>
          )}
          {filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === selIndex}
              className={`mv-pitem ${idx === selIndex ? 'is-sel' : ''}`}
              onMouseEnter={() => setSelIndex(idx)}
              onClick={() => {
                item.run();
                onClose();
              }}
            >
              <span style={{ color: item.danger ? 'var(--red)' : 'inherit' }}>{item.label}</span>
              <span className="num" style={{ fontSize: '11.5px', color: 'rgb(var(--fg) / 0.55)' }}>
                {item.hint}
              </span>
            </button>
          ))}
        </div>
        <div className="mv-psearch">
          <Search size={14} style={{ color: 'rgb(var(--fg) / 0.5)' }} />
          <input
            ref={inputRef}
            placeholder='Search actions ("uninstall", "force quit", "safe")...'
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelIndex((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelIndex((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[selIndex]) {
                e.preventDefault();
                filtered[selIndex].run();
                onClose();
              }
            }}
          />
        </div>
      </div>
    </>
  );
};
