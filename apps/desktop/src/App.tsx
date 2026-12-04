import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Command,
  FolderOpen,
  Info,
  Lock,
  Minus,
  Moon,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AgentProviderId,
  CleanupLevel,
  DeleteMode,
  DeleteSummary,
  DiskSpaceSnapshot,
  EvaluationProgress,
  InstalledApp,
  JournalEntry,
  ProcessEntry,
  ScanCandidate,
  ScanCategory,
  ScanResult,
  SystemTelemetry,
  WindowsDriveInfo,
} from '@mevore/core';
import { formatBytes, formatShortAge, getMevoreBridge } from './api';
import { CommandPalette } from './components/CommandPalette';
import { ConfirmModal } from './components/ConfirmModal';
import { Gauge } from './components/Gauge';
import { SettingsSheet } from './components/SettingsSheet';
import { StorageBar } from './components/StorageBar';

type ViewMode = 'storage' | 'processes' | 'apps' | 'journal';
type ProcSort = 'memory' | 'cpu';

const LEVEL_RANK: Record<CleanupLevel, number> = {
  safe: 1,
  balanced: 2,
  aggressive: 3,
};

function candidateSelectedForLevel(c: ScanCandidate, level: CleanupLevel): boolean {
  if (c.reportOnly || c.dismOnly || c.lockReason) return false;
  if (c.defaultLevel === 'manual') return false;
  if (c.verdict && !c.verdict.safe_to_delete) return false;
  return LEVEL_RANK[c.defaultLevel] <= LEVEL_RANK[level];
}

function categoryColor(category: ScanCategory): string {
  switch (category) {
    case 'package_cache':
    case 'shader_cache':
    case 'dev_artifacts':
    case 'temp':
    case 'browser_cache':
    case 'thumbnails':
    case 'crash_dumps':
    case 'recycle_bin':
      return 'var(--green)';
    case 'windows_update':
    case 'delivery_optimization':
      return 'var(--accent)';
    case 'old_downloads':
    case 'large_stale_files':
    case 'windows_old':
      return 'var(--amber)';
    case 'virtual_disks':
    case 'winsxs':
    default:
      return 'var(--fg-secondary)';
  }
}

export const App: React.FC = () => {
  const bridge = useMemo(() => getMevoreBridge(), []);
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [view, setView] = useState<ViewMode>('storage');
  const [procSort, setProcSort] = useState<ProcSort>('memory');
  const [level, setLevel] = useState<CleanupLevel>('balanced');
  const [agentProvider, setAgentProvider] = useState<AgentProviderId>('mock');
  const [dryRun, setDryRun] = useState(true);
  const [allowPermanentDelete, setAllowPermanentDelete] = useState(false);
  const [lowDiskThresholdGb, setLowDiskThresholdGb] = useState(40);
  const [autoMode, setAutoMode] = useState(false);
  const [launchAtSignIn, setLaunchAtSignIn] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);

  const [drives, setDrives] = useState<WindowsDriveInfo[]>([]);
  const [activeDrive, setActiveDrive] = useState<string>('C:\\');
  const [disk, setDisk] = useState<DiskSpaceSnapshot | null>(null);
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<EvaluationProgress | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [journal, setJournal] = useState<{ journalPath: string; entries: JournalEntry[] }>({
    journalPath: '',
    entries: [],
  });

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [freedResult, setFreedResult] = useState<DeleteSummary | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uninstallPreview, setUninstallPreview] = useState<InstalledApp | null>(null);
  const [uninstallStageDone, setUninstallStageDone] = useState(false);
  const [selectedLeftoverIds, setSelectedLeftoverIds] = useState<Set<string>>(new Set());
  const [alertDismissed, setAlertDismissed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [lastRestorable, setLastRestorable] = useState<{
    id: string;
    path: string;
    sizeBytes: number;
  } | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    void bridge.setTheme?.(theme);
  }, [theme, bridge]);

  useEffect(() => {
    void bridge.setThreshold?.(lowDiskThresholdGb);
  }, [lowDiskThresholdGb, bridge]);

  const applyLevelSelection = useCallback((candidates: ScanCandidate[], targetLevel: CleanupLevel) => {
    const next = new Set<string>();
    for (const c of candidates) {
      if (candidateSelectedForLevel(c, targetLevel)) {
        next.add(c.id);
      }
    }
    setSelectedIds(next);
  }, []);

  const runScan = useCallback(
    async (driveOverride?: string) => {
      setScanning(true);
      setScanProgress(null);
      setToast(null);
      try {
        const res = await bridge.scan({ provider: agentProvider }, driveOverride ?? activeDrive);
        setScanResult(res);
        applyLevelSelection(res.candidates, level);
      } finally {
        setScanning(false);
        setScanProgress(null);
      }
    },
    [bridge, agentProvider, activeDrive, level, applyLevelSelection]
  );

  const refreshMeta = useCallback(async () => {
    const [driveList, d, t, a, j, isDemo, startupEnabled] = await Promise.all([
      bridge.listDrives ? bridge.listDrives() : Promise.resolve([]),
      bridge.getDiskSpace(activeDrive),
      bridge.getTelemetry(),
      bridge.getInstalledApps(),
      bridge.getJournal(),
      bridge.isDemoMode ? bridge.isDemoMode() : Promise.resolve(false),
      bridge.getLaunchAtSignIn ? bridge.getLaunchAtSignIn() : Promise.resolve(false),
    ]);
    setDrives(driveList);
    setDisk(d);
    setTelemetry(t);
    setApps(a);
    setJournal(j);
    setDemoMode(isDemo);
    setLaunchAtSignIn(startupEnabled);
  }, [bridge, activeDrive]);

  const handleSelectDrive = useCallback(
    async (drive: string) => {
      setActiveDrive(drive);
      setAlertDismissed(false);
      await bridge.setActiveDrive?.(drive);
      const snap = await bridge.getDiskSpace(drive);
      setDisk(snap);
      await runScan(drive);
    },
    [bridge, runScan]
  );

  useEffect(() => {
    void refreshMeta();
    void runScan();
    const unsub = bridge.onTriggerScan(() => {
      void runScan();
    });
    const unsubProgress = bridge.onScanProgress?.((progress) => {
      setScanProgress(progress);
    });
    return () => {
      unsub();
      unsubProgress?.();
    };
  }, [bridge, refreshMeta, runScan]);

  const selectedCandidates = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.candidates.filter((c) => selectedIds.has(c.id));
  }, [scanResult, selectedIds]);

  const selectedTotalBytes = useMemo(
    () => selectedCandidates.reduce((acc, c) => acc + c.sizeBytes, 0),
    [selectedCandidates]
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setConfirmOpen(false);
        setSettingsOpen(false);
        setUninstallPreview(null);
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Backspace') {
        if (selectedCandidates.length > 0 && view === 'storage') {
          e.preventDefault();
          setFreedResult(null);
          setConfirmOpen(true);
        }
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setConfirmOpen(false);
        setSettingsOpen(false);
        setUninstallPreview(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedCandidates.length, view]);

  const handleChangeLevel = (nextLevel: CleanupLevel) => {
    setLevel(nextLevel);
    if (scanResult) {
      applyLevelSelection(scanResult.candidates, nextLevel);
    }
  };

  const cycleLevel = () => {
    const order: CleanupLevel[] = ['safe', 'balanced', 'aggressive'];
    const next = order[(order.indexOf(level) + 1) % order.length];
    handleChangeLevel(next);
  };

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupExpand = (groupTitle: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupTitle)) next.delete(groupTitle);
      else next.add(groupTitle);
      return next;
    });
  };

  const toggleGroupCheck = (items: ScanCandidate[]) => {
    const selectable = items.filter((i) => !i.reportOnly && !i.dismOnly && !i.lockReason);
    if (selectable.length === 0) return;
    const allChecked = selectable.every((i) => selectedIds.has(i.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const i of selectable) {
        if (allChecked) next.delete(i.id);
        else next.add(i.id);
      }
      return next;
    });
  };

  const groupedCandidates = useMemo(() => {
    const map = new Map<string, ScanCandidate[]>();
    for (const c of scanResult?.candidates ?? []) {
      const list = map.get(c.groupTitle) ?? [];
      list.push(c);
      map.set(c.groupTitle, list);
    }
    return Array.from(map.entries());
  }, [scanResult]);

  const sortedProcesses = useMemo(() => {
    const list = [...(telemetry?.processes ?? [])];
    list.sort((a, b) => {
      if (procSort === 'cpu') return b.cpuPercent - a.cpuPercent;
      return b.memoryMb - a.memoryMb;
    });
    return list;
  }, [telemetry, procSort]);

  const handleConfirmDelete = async (confirmedIds: string[]) => {
    if (!scanResult) return;
    const mode: DeleteMode = allowPermanentDelete ? 'permanent' : 'recycle_bin';
    const summary = await bridge.executeDelete({
      confirmedIds,
      mode,
      allowPermanentDelete,
      dryRun,
    });
    const j = await bridge.getJournal();
    setJournal(j);
    setFreedResult(summary);
    const firstBlocked = summary.results.find((r) => r.status === 'blocked_policy' || r.status === 'blocked_denylist');
    const firstRecycled = summary.results.find((r) => r.status === 'deleted' && r.mode === 'recycle_bin');
    setLastRestorable(
      firstRecycled
        ? { id: firstRecycled.id, path: firstRecycled.path, sizeBytes: firstRecycled.sizeBytes }
        : null
    );
    setToast(
      summary.freedBytes === 0 && firstBlocked
        ? firstBlocked.reason
        : summary.dryRun
          ? `Dry-run: ${formatBytes(summary.freedBytes)} verified`
          : `Freed ${formatBytes(summary.freedBytes)}`
    );
  };

  const handleReveal = async (targetPath: string) => {
    const res = await bridge.revealInExplorer?.(targetPath, dryRun);
    if (res) setToast(res.reason);
  };

  const handleRestore = async (entry: {
    id: string;
    path: string;
    sizeBytes: number;
    timestampIso?: string;
  }) => {
    const res = await bridge.restoreItem?.({
      id: entry.id,
      originalPath: entry.path,
      sizeBytes: entry.sizeBytes,
      deletedAtIso: entry.timestampIso,
      dryRun,
    });
    const j = await bridge.getJournal();
    setJournal(j);
    if (res) {
      if (res.ok) setLastRestorable(null);
      setToast(res.reason);
    }
  };

  const handleRunDism = async () => {
    const res = await bridge.runDism(dryRun);
    setToast(res.dryRun ? 'DISM dry-run verified' : 'DISM component cleanup complete');
  };

  const handleForceQuit = async (proc: ProcessEntry) => {
    const res = await bridge.forceQuitProcess(proc.pid, proc.name);
    setToast(res.reason);
  };

  const freeGb = disk ? disk.freeBytes / 1024 ** 3 : 999;
  const showLowDiskAlert = !alertDismissed && freeGb < lowDiskThresholdGb;

  const selectedGroupTitles = useMemo(() => {
    const titles: string[] = [];
    for (const [title, items] of groupedCandidates) {
      if (items.some((i) => selectedIds.has(i.id))) titles.push(title);
    }
    return titles;
  }, [groupedCandidates, selectedIds]);

  return (
    <div className="mv-stage">
      <div className="mv-window" role="application" aria-label="Mevore Windows Disk Cleaner">
        {/* Compact Windows 11 Titlebar */}
        <header className="mv-titlebar">
          <div className="mv-brand">
            <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="7" fill="var(--accent)" />
              <path d="M16 6 L25 16 L16 26 L7 16 Z" fill="#FFFFFF" fillOpacity="0.92" />
              <path d="M16 11 L20 16 L16 21 L12 16 Z" fill="var(--accent)" />
            </svg>
            <span>Mevore</span>
          </div>

          <div className="mv-win-tools">
            <button
              type="button"
              className="mv-icon-btn"
              title="Switch light / dark theme"
              aria-label="Switch theme"
              onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            >
              {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
            </button>
            <button
              type="button"
              className="mv-icon-btn"
              title="Settings"
              aria-label="Open settings"
              onClick={() => setSettingsOpen(true)}
            >
              <Settings size={13} />
            </button>
            <span className="mv-win-sep" aria-hidden="true" />
            <button
              type="button"
              className="mv-icon-btn"
              aria-label="Minimize window"
              title="Minimize"
              onClick={() => void bridge.minimizeWindow?.()}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              className="mv-icon-btn"
              aria-label="Close window"
              title="Hide to tray"
              onClick={() => void bridge.closeWindow?.()}
            >
              <X size={13} />
            </button>
          </div>
        </header>

        {/* Demo Mode Slim Line */}
        {demoMode && (
          <div className="mv-demo-banner" role="status">
            <span className="mv-status-dot neutral" aria-hidden="true" />
            <span>Demo mode (--demo) — synthetic disk, reads and deletes nothing</span>
          </div>
        )}

        {/* Thin Dry-Run Line */}
        {dryRun && !demoMode && (
          <div className="mv-mode-banner" role="status">
            <span className="mv-status-dot amber" aria-hidden="true" />
            <span>Dry-run preview — no files modified</span>
            <button type="button" onClick={() => setSettingsOpen(true)}>
              Mode
            </button>
          </div>
        )}

        {/* Slim Low-Disk Alert Row */}
        {showLowDiskAlert && (
          <div className="mv-alert" role="alert">
            <span className="mv-status-dot red" aria-hidden="true" />
            <div className="mv-alert-text">
              <b>Low disk on {activeDrive.replace(/\\$/, '')}:</b>
              <span className="num">
                {disk ? formatBytes(disk.freeBytes) : '...'} left · {formatBytes(selectedTotalBytes)} ready
              </span>
            </div>
            <button
              type="button"
              className="mv-icon-btn"
              aria-label="Dismiss low disk alert"
              onClick={() => setAlertDismissed(true)}
            >
              <X size={12} />
            </button>
          </div>
        )}

        {/* Drive Hero + 60-Tick Bar */}
        <section className="mv-disk">
          <div className="mv-disk-head">
            {drives.length > 1 ? (
              <button
                type="button"
                className="mv-chip"
                title="Switch active drive (or use Ctrl+K)"
                onClick={() => {
                  const idx = drives.findIndex((d) => d.drive.toLowerCase() === activeDrive.toLowerCase());
                  const next = drives[(idx + 1) % drives.length];
                  if (next) void handleSelectDrive(next.drive);
                }}
              >
                {(drives.find((d) => d.drive.toLowerCase() === activeDrive.toLowerCase())?.label || 'Local Disk')}{' '}
                ({activeDrive.replace(/\\$/, '')}) ▾
              </button>
            ) : (
              <b>Local Disk ({activeDrive.replace(/\\$/, '')})</b>
            )}
            <span className="num">
              {disk ? `${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}` : 'Reading drive...'}
            </span>
          </div>
          <div className="mv-hero">
            <span className="mv-free num">{disk ? formatBytes(disk.freeBytes) : '—'}</span>
            <span className="mv-sec">available</span>
            <span className="mv-ready num">
              <b>{formatBytes(selectedTotalBytes)}</b> ready
            </span>
          </div>
          <StorageBar
            totalBytes={disk?.totalBytes ?? 1}
            usedBytes={disk?.usedBytes ?? 0}
            reclaimableBytes={selectedTotalBytes}
          />
        </section>

        {/* 3-Column 60-Tick Arc Gauges */}
        <section className="mv-gauges" aria-label="System telemetry gauges">
          <Gauge
            label="Memory"
            percent={telemetry?.memoryPercent ?? 0}
            active={view === 'processes' && procSort === 'memory'}
            onClick={() => {
              setProcSort('memory');
              setView((v) => (v === 'processes' && procSort === 'memory' ? 'storage' : 'processes'));
            }}
          />
          <Gauge
            label="CPU"
            percent={telemetry?.cpuPercent ?? 0}
            active={view === 'processes' && procSort === 'cpu'}
            onClick={() => {
              setProcSort('cpu');
              setView((v) => (v === 'processes' && procSort === 'cpu' ? 'storage' : 'processes'));
            }}
          />
          <Gauge
            label="GPU"
            percent={telemetry?.gpuPercent ?? 0}
            active={false}
            onClick={() => {
              setProcSort('memory');
              setView((v) => (v === 'processes' ? 'storage' : 'processes'));
            }}
          />
        </section>

        {/* Main Scrollable Surface */}
        <main className="mv-scroll">
          {view === 'storage' && (
            <>
              {/* Scanning Indicator */}
              {scanning && (
                <div>
                  {scanProgress && (
                    <div className="mv-subt num" style={{ marginBottom: '4px' }}>
                      Judging {scanProgress.currentCategory.replace(/_/g, ' ')} ({scanProgress.completed}/{scanProgress.total})
                      {scanProgress.fromCache ? ' · cached' : ''}
                    </div>
                  )}
                  <div className="mv-scan-bar" role="progressbar" aria-label="Scanning storage targets">
                    <div className="mv-scan-fill" />
                  </div>
                </div>
              )}

              {/* Conversational Verdict Summary */}
              <div className="mv-sum">
                <p className="mv-sline">
                  <span className="mv-w">A</span>
                  <button
                    type="button"
                    className="mv-chip"
                    onClick={cycleLevel}
                    title="Click to cycle cleanup level (Safe / Balanced / Aggressive)"
                  >
                    {level}
                  </button>
                  <span className="mv-w">cleanup frees</span>
                  <span className="mv-chip num">{formatBytes(selectedTotalBytes)}</span>
                  {selectedGroupTitles.length > 0 && (
                    <>
                      <span className="mv-w">:</span>
                      <button
                        type="button"
                        className="mv-chip"
                        onClick={() => toggleGroupExpand(selectedGroupTitles[0])}
                      >
                        {selectedGroupTitles[0]}
                      </button>
                      {selectedGroupTitles.length > 1 && (
                        <>
                          <span className="mv-w">,</span>
                          <button
                            type="button"
                            className="mv-chip"
                            onClick={() => toggleGroupExpand(selectedGroupTitles[1])}
                          >
                            {selectedGroupTitles[1]}
                          </button>
                        </>
                      )}
                      {selectedGroupTitles.length > 2 && (
                        <span className="mv-w">and {selectedGroupTitles.length - 2} more.</span>
                      )}
                    </>
                  )}
                </p>
              </div>

              {/* Section Header + Level Switcher */}
              <div className="mv-sh">
                <span>Ready to free</span>
                <div className="mv-sh-r">
                  <button
                    type="button"
                    className="mv-icon-btn"
                    title="Re-scan storage targets"
                    aria-label="Scan now"
                    onClick={() => void runScan()}
                  >
                    <RefreshCw size={12} />
                  </button>
                  <div className="mv-seg" role="group" aria-label="Cleanup level">
                    {(['safe', 'balanced', 'aggressive'] as CleanupLevel[]).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        className={level === lvl ? 'is-on' : ''}
                        onClick={() => handleChangeLevel(lvl)}
                      >
                        {lvl[0].toUpperCase() + lvl.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Grouped Checklist */}
              {groupedCandidates.map(([groupTitle, items]) => {
                const selectable = items.filter((i) => !i.reportOnly && !i.dismOnly && !i.lockReason);
                const checkedCount = selectable.filter((i) => selectedIds.has(i.id)).length;
                const checkState: 'true' | 'false' | 'mixed' =
                  selectable.length === 0 || checkedCount === 0
                    ? 'false'
                    : checkedCount === selectable.length
                      ? 'true'
                      : 'mixed';
                const expanded = expandedGroups.has(groupTitle);
                const groupBytes = items.reduce((s, i) => s + i.sizeBytes, 0);
                const maxAge = Math.max(...items.map((i) => i.ageDays));
                const dotColor = categoryColor(items[0].category);
                const primaryVerdict = items[0].verdict;
                const isLockedGroup = selectable.length === 0;
                const groupActivityLock =
                  isLockedGroup && !items[0].reportOnly && !items[0].dismOnly
                    ? items.find((i) => i.lockReason)?.lockReason
                    : undefined;

                return (
                  <div key={groupTitle}>
                    <div
                      className={`mv-row ${isLockedGroup ? 'is-dim' : ''}`}
                      onClick={() => toggleGroupExpand(groupTitle)}
                    >
                      <span className={`mv-chev ${expanded ? 'open' : ''}`} aria-hidden="true">
                        <ChevronRight size={13} />
                      </span>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checkState}
                        aria-label={`Select ${groupTitle}`}
                        disabled={isLockedGroup}
                        className="mv-cb"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleGroupCheck(items);
                        }}
                      >
                        {checkState === 'true' && <Check size={10} strokeWidth={3} />}
                        {checkState === 'mixed' && <Minus size={10} strokeWidth={3} />}
                      </button>
                      <span className="mv-cat-dot" style={{ background: dotColor }} aria-hidden="true" />
                      <div className="mv-gtext">
                        <span className="mv-title">{groupTitle}</span>
                        <span className="mv-subt num">
                          {items.length} {items.length === 1 ? 'item' : 'items'}
                          {maxAge > 0 ? ` · ${formatShortAge(maxAge)}` : ''}
                          {items[0].requiresAdmin ? ' · admin' : ''}
                          {items[0].reportOnly ? ' · report only' : ''}
                        </span>
                        {items[0].culprit && (
                          <span className="mv-culprit num">
                            └ mostly in <b>{items[0].culprit.relativePath}</b> · {formatBytes(items[0].culprit.sizeBytes)} ·{' '}
                            {items[0].culprit.sharePercent}%
                          </span>
                        )}
                        {groupActivityLock && (
                          <span className="mv-lock-reason">
                            <Lock size={10} aria-hidden="true" />
                            <span>{groupActivityLock}</span>
                          </span>
                        )}
                      </div>

                      {primaryVerdict?.label && primaryVerdict.label !== 'yours' && (
                        <span className={`mv-pill ${primaryVerdict.label}`}>{primaryVerdict.label}</span>
                      )}

                      <div className="mv-info-wrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="mv-info-btn"
                          aria-label={`AI verdict for ${groupTitle}`}
                        >
                          <Info size={12} />
                        </button>
                        <div className="mv-bubble" role="tooltip">
                          <b>{groupTitle}</b>
                          <p>{primaryVerdict?.reason || items[0].lockReason || 'Evaluated from metadata only.'}</p>
                          {primaryVerdict?.systemCommand && (
                            <div className="mv-bubble-meta" style={{ color: 'var(--accent)' }}>
                              <span>{primaryVerdict.systemCommand}</span>
                            </div>
                          )}
                          {primaryVerdict && (
                            <div className="mv-bubble-meta">
                              {primaryVerdict.label && <span>{primaryVerdict.label}</span>}
                              <span>conf {Math.round(primaryVerdict.confidence * 100)}%</span>
                              <span>{primaryVerdict.regeneratable ? 'regeneratable' : 'non-regeneratable'}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <span className="mv-size num">{groupBytes > 0 ? formatBytes(groupBytes) : 'DISM'}</span>
                    </div>

                    {expanded &&
                      items.map((item) => {
                        const locked = item.reportOnly || item.dismOnly || Boolean(item.lockReason);
                        const checked = selectedIds.has(item.id);
                        return (
                          <div key={item.id} className="mv-irow">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={checked}
                              aria-label={`Select ${item.name}`}
                              disabled={locked}
                              className="mv-cb"
                              onClick={() => toggleItem(item.id)}
                            >
                              {checked && <Check size={10} strokeWidth={3} />}
                            </button>
                            <div className="mv-gtext">
                              <span className="mv-title" style={{ fontSize: '12.5px' }}>
                                {item.name}
                              </span>
                              <span className="mv-subt num">
                                {item.path} · {formatShortAge(item.ageDays)}
                              </span>
                              {item.culprit && (
                                <span className="mv-culprit num">
                                  └ mostly in <b>{item.culprit.relativePath}</b> · {formatBytes(item.culprit.sizeBytes)} ·{' '}
                                  {item.culprit.sharePercent}%
                                </span>
                              )}
                              {item.lockReason && !item.reportOnly && !item.dismOnly && (
                                <span className="mv-lock-reason">
                                  <Lock size={10} aria-hidden="true" />
                                  <span>{item.lockReason}</span>
                                </span>
                              )}
                            </div>
                            {item.reportOnly && (
                              <span className="mv-pill lock">
                                <Lock size={9} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
                                Report only
                              </span>
                            )}
                            {!item.reportOnly && !item.dismOnly && item.lockReason && (
                              <span className="mv-pill lock">
                                <Lock size={9} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
                                Locked
                              </span>
                            )}
                            {item.dismOnly && (
                              <button
                                type="button"
                                className="mv-pill admin"
                                onClick={() => void handleRunDism()}
                              >
                                Run DISM
                              </button>
                            )}
                            {!item.dismOnly && item.requiresAdmin && (
                              <span className="mv-pill admin">Admin</span>
                            )}
                            {!item.dismOnly && (
                              <button
                                type="button"
                                className="mv-icon-btn mv-row-action"
                                title="Reveal in File Explorer"
                                aria-label={`Reveal ${item.name} in File Explorer`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleReveal(item.path);
                                }}
                              >
                                <FolderOpen size={12} />
                              </button>
                            )}
                            <span className="mv-size num" style={{ color: 'rgb(var(--fg) / 0.6)' }}>
                              {item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : '—'}
                            </span>
                          </div>
                        );
                      })}
                  </div>
                );
              })}
            </>
          )}

          {view === 'processes' && (
            <>
              <div className="mv-sh">
                <span>Processes — what can quit</span>
                <div className="mv-sh-r">
                  <div className="mv-seg">
                    {(['memory', 'cpu'] as ProcSort[]).map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={procSort === s ? 'is-on' : ''}
                        onClick={() => setProcSort(s)}
                      >
                        {s.toUpperCase()}
                      </button>
                    ))}
                  </div>
                  <button type="button" className="mv-btn-ghost" onClick={() => setView('storage')}>
                    Back
                  </button>
                </div>
              </div>
              {sortedProcesses.map((p) => (
                <div key={p.pid} className={`mv-row ${p.isSystem ? 'is-dim' : ''}`}>
                  <span
                    className="mv-cat-dot"
                    style={{ background: p.safeToQuit ? 'var(--green)' : 'var(--fg-secondary)' }}
                    aria-hidden="true"
                  />
                  <div className="mv-gtext">
                    <span className="mv-title">{p.name}</span>
                    <span className="mv-subt num">
                      PID {p.pid} · {p.safeToQuit ? 'Safe to quit' : p.isSystem ? 'Windows core' : 'Active'}
                    </span>
                  </div>
                  <div className="mv-info-wrap">
                    <button type="button" className="mv-info-btn" aria-label={`Why for ${p.name}`}>
                      <Info size={12} />
                    </button>
                    <div className="mv-bubble" role="tooltip">
                      <b>{p.name}</b>
                      <p>{p.quitReason}</p>
                    </div>
                  </div>
                  <span className="mv-size num">
                    {procSort === 'cpu' ? `${p.cpuPercent}%` : `${Math.round(p.memoryMb)} MB`}
                  </span>
                  {!p.isSystem && (
                    <button
                      type="button"
                      className="mv-pill lock"
                      onClick={() => void handleForceQuit(p)}
                    >
                      Quit
                    </button>
                  )}
                </div>
              ))}
            </>
          )}

          {view === 'apps' && (
            <>
              <div className="mv-sh">
                <span>Installed apps ({apps.length})</span>
                <button type="button" className="mv-btn-ghost" onClick={() => setView('storage')}>
                  Back
                </button>
              </div>
              {apps.map((app) => (
                <div
                  key={app.id}
                  className={`mv-row ${app.isProtectedSystemApp ? 'is-dim' : ''}`}
                  onClick={() => !app.isProtectedSystemApp && setUninstallPreview(app)}
                >
                  <span
                    className="mv-cat-dot"
                    style={{ background: app.isProtectedSystemApp ? 'var(--fg-secondary)' : 'var(--accent)' }}
                    aria-hidden="true"
                  />
                  <div className="mv-gtext">
                    <span className="mv-title">{app.name}</span>
                    <span className="mv-subt num">
                      {app.daysSinceUsed !== null ? `Last used ${formatShortAge(app.daysSinceUsed)}` : app.publisher} ·{' '}
                      {app.leftovers.length} leftovers
                    </span>
                  </div>
                  <span className="mv-size num">{formatBytes(app.estimatedSizeBytes)}</span>
                </div>
              ))}
            </>
          )}

          {view === 'journal' && (
            <>
              <div className="mv-sh">
                <span>Audit journal ({journal.entries.length})</span>
                <button type="button" className="mv-btn-ghost" onClick={() => setView('storage')}>
                  Back
                </button>
              </div>
              {journal.entries.map((e, idx) => (
                <div key={`${e.id}-${idx}`} className="mv-row">
                  <div className="mv-gtext">
                    <span className="mv-title">{e.path}</span>
                    <span className="mv-subt num">
                      {e.timestampIso.slice(0, 19).replace('T', ' ')} · {e.status} · {e.mode}
                    </span>
                  </div>
                  {e.status === 'deleted' && e.mode === 'recycle_bin' && (
                    <button
                      type="button"
                      className="mv-pill safe"
                      title="Restore from Recycle Bin"
                      onClick={() => void handleRestore(e)}
                    >
                      <RotateCcw size={9} style={{ marginRight: '3px', verticalAlign: 'middle' }} />
                      Restore
                    </button>
                  )}
                  <span className="mv-size num">{formatBytes(e.sizeBytes)}</span>
                </div>
              ))}
            </>
          )}
        </main>

        {/* Quiet Bottom Action Bar */}
        <footer className="mv-footer">
          {toast ? (
            <span className="mv-quiet">
              <ShieldCheck size={13} style={{ color: 'var(--green)', flexShrink: 0 }} />
              <span>{toast}</span>
              {lastRestorable && (
                <button
                  type="button"
                  className="mv-toast-btn"
                  onClick={() => void handleRestore(lastRestorable)}
                >
                  Restore
                </button>
              )}
              <button type="button" className="mv-toast-btn" onClick={() => setView('journal')}>
                Journal
              </button>
            </span>
          ) : (
            <span className="mv-quiet">
              <ShieldCheck size={13} style={{ color: 'var(--green)', flexShrink: 0 }} />
              <span>
                Denylist active · {allowPermanentDelete ? 'Permanent' : 'Recycle Bin'}
              </span>
            </span>
          )}

          <button
            type="button"
            className="mv-primary"
            disabled={selectedCandidates.length === 0}
            onClick={() => {
              setFreedResult(null);
              setConfirmOpen(true);
            }}
          >
            <Trash2 size={12} />
            <span>Clean up</span>
            <span className="mv-cap">Ctrl</span>
            <span className="mv-cap">⌫</span>
          </button>

          <button
            type="button"
            className="mv-icon-btn"
            title="Actions (Ctrl+K)"
            aria-label="Open command palette"
            onClick={() => setPaletteOpen(true)}
          >
            <Command size={13} />
          </button>
        </footer>

        {/* Bottom Sheets */}
        <ConfirmModal
          open={confirmOpen}
          items={selectedCandidates}
          dryRun={dryRun}
          mode={allowPermanentDelete ? 'permanent' : 'recycle_bin'}
          allowPermanentDelete={allowPermanentDelete}
          freedResult={freedResult}
          onCancel={() => {
            setConfirmOpen(false);
            setFreedResult(null);
          }}
          onConfirm={(ids) => void handleConfirmDelete(ids)}
          onViewJournal={() => {
            setConfirmOpen(false);
            setFreedResult(null);
            setView('journal');
          }}
        />

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          apps={apps}
          processes={telemetry?.processes ?? []}
          candidates={scanResult?.candidates ?? []}
          drives={drives}
          onScan={() => void runScan()}
          onToggleDryRun={() => setDryRun((v) => !v)}
          onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenApps={() => setView('apps')}
          onOpenJournal={() => setView('journal')}
          onSetLevel={handleChangeLevel}
          onPreviewUninstall={(app) => {
            setView('apps');
            setUninstallPreview(app);
          }}
          onForceQuit={(proc) => {
            setView('processes');
            void handleForceQuit(proc);
          }}
          onRunDismDryRun={() => void handleRunDism()}
          onRevealPath={(targetPath) => void handleReveal(targetPath)}
          onSelectDrive={(drive) => void handleSelectDrive(drive)}
        />

        <SettingsSheet
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          agentProvider={agentProvider}
          onChangeAgent={setAgentProvider}
          dryRun={dryRun}
          onToggleDryRun={() => setDryRun((v) => !v)}
          allowPermanentDelete={allowPermanentDelete}
          onTogglePermanent={() => setAllowPermanentDelete((v) => !v)}
          theme={theme}
          onChangeTheme={setTheme}
          lowDiskThresholdGb={lowDiskThresholdGb}
          onChangeThreshold={setLowDiskThresholdGb}
          autoMode={autoMode}
          onToggleAutoMode={() => {
            const next = !autoMode;
            setAutoMode(next);
            void bridge.setScheduledRoutine?.({ enabled: next }, dryRun);
          }}
          launchAtSignIn={launchAtSignIn}
          onToggleLaunchAtSignIn={() => {
            const next = !launchAtSignIn;
            setLaunchAtSignIn(next);
            void bridge.setLaunchAtSignIn?.(next);
          }}
          updateStatus={updateStatus}
          onCheckUpdates={() => {
            setUpdateStatus('Checking GitHub Releases...');
            void bridge.checkUpdates?.().then((res) => {
              if (res) setUpdateStatus(res.message);
            });
          }}
        />

        {uninstallPreview && (
          <>
            <div
              className="mv-scrim"
              onClick={() => {
                setUninstallPreview(null);
                setUninstallStageDone(false);
                setSelectedLeftoverIds(new Set());
              }}
              aria-hidden="true"
            />
            <div className="mv-sheet" role="dialog" aria-modal="true" aria-label="Guided uninstaller">
              <div className="mv-sheet-head">
                <b>Uninstall {uninstallPreview.name}</b>
                <span className="mv-pill admin">
                  {uninstallStageDone ? 'Stage 2 · Leftovers' : 'Stage 1 · Uninstaller'}
                </span>
              </div>
              <div className="mv-sheet-body">
                <div className="mv-setting">
                  <div>
                    <label>Registered uninstaller</label>
                    <small>{uninstallPreview.uninstallString}</small>
                  </div>
                </div>
                {uninstallPreview.leftovers.map((l, idx) => {
                  const loId = l.id ?? `idx_${idx}`;
                  const checked = selectedLeftoverIds.has(loId);
                  return (
                    <div key={loId} className="mv-row">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        aria-label={`Select leftover ${l.location}`}
                        className="mv-cb"
                        onClick={() =>
                          setSelectedLeftoverIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(loId)) next.delete(loId);
                            else next.add(loId);
                            return next;
                          })
                        }
                      >
                        {checked && <Check size={10} strokeWidth={3} />}
                      </button>
                      <span className="mv-pill lock">{l.kind}</span>
                      <div className="mv-gtext">
                        <span className="mv-title" style={{ fontSize: '12px' }}>
                          {l.location}
                        </span>
                        <span className="mv-subt">
                          {l.kind === 'registry'
                            ? 'HKCU only · .reg backup saved to %LOCALAPPDATA%\\Mevore\\backups\\ first'
                            : l.safePreviewNote}
                        </span>
                      </div>
                      <span className="mv-size num">{l.sizeBytes > 0 ? formatBytes(l.sizeBytes) : 'Key'}</span>
                    </div>
                  );
                })}
              </div>
              <div className="mv-sheet-foot">
                <span className="mv-quiet">
                  {dryRun || demoMode ? 'Simulated (dry-run/demo)' : 'Recycle Bin + .reg backup'}
                </span>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    className="mv-btn-ghost"
                    onClick={() => {
                      setUninstallPreview(null);
                      setUninstallStageDone(false);
                      setSelectedLeftoverIds(new Set());
                    }}
                  >
                    Close
                  </button>
                  {!uninstallStageDone ? (
                    <button
                      type="button"
                      className="mv-primary"
                      onClick={() => {
                        void bridge.uninstallStage1?.(uninstallPreview.id, dryRun).then((res) => {
                          if (res) {
                            setToast(res.reason);
                            if (res.ok) {
                              setUninstallPreview({ ...uninstallPreview, leftovers: res.remainingLeftovers });
                              setUninstallStageDone(true);
                              setSelectedLeftoverIds(
                                new Set(
                                  res.remainingLeftovers
                                    .map((lo) => lo.id)
                                    .filter((id): id is string => Boolean(id))
                                )
                              );
                            }
                          }
                        });
                      }}
                    >
                      Run uninstaller
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="mv-primary"
                      disabled={selectedLeftoverIds.size === 0}
                      onClick={() => {
                        const chosenIds = Array.from(selectedLeftoverIds);
                        void bridge.uninstallStage2?.(uninstallPreview.id, chosenIds, dryRun).then(async (res) => {
                          const j = await bridge.getJournal();
                          setJournal(j);
                          if (res) {
                            setToast(
                              res.simulated
                                ? `Simulated leftover cleanup (${formatBytes(res.freedBytes)})`
                                : `Cleaned ${chosenIds.length} leftovers (${formatBytes(res.freedBytes)})`
                            );
                          }
                          setUninstallPreview(null);
                          setUninstallStageDone(false);
                          setSelectedLeftoverIds(new Set());
                        });
                      }}
                    >
                      Clean leftovers ({selectedLeftoverIds.size})
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
