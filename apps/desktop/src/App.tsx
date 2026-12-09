import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Command,
  FolderOpen,
  HardDrive,
  History,
  Minus,
  Package,
  RefreshCw,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import type {
  AgentProviderId,
  CleanupLevel,
  DeleteSummary,
  DiskSpaceSnapshot,
  EvaluationProgress,
  InstalledApp,
  JournalEntry,
  OffloadProgress,
  OffloadSummary,
  ScanCandidate,
  ScanCategory,
  ScanResult,
  SystemTelemetry,
  VersionCheckResult,
  WindowsDriveInfo,
} from '@mevore/core';
import { formatBytes, formatShortAge, getMevoreBridge } from './api';
import { CommandPalette, type PaletteCommand } from './components/CommandPalette';
import { ConfirmModal } from './components/ConfirmModal';
import { Gauge } from './components/Gauge';
import {
  BrandCubeSvg,
  CategoryIsoIcon,
  ConveyorSceneSvg,
  DoneBlockSvg,
  EmptySlabSvg,
  ErrorBarrierSvg,
} from './components/IsometricArt';
import { SettingsSheet } from './components/SettingsSheet';
import { StorageBar } from './components/StorageBar';

type ViewId = 'overview' | 'review' | 'cleaning' | 'done' | 'journal' | 'apps' | 'processes';

interface ZoneSummary {
  category: ScanCategory;
  title: string;
  subtitle: string;
  totalBytes: number;
  selectedCount: number;
  items: ScanCandidate[];
}

function getVerdictBadge(candidate: ScanCandidate): { tone: 'safe' | 'check' | 'keep'; label: string } {
  if (candidate.reportOnly || candidate.dismOnly || candidate.lockReason) {
    return { tone: 'keep', label: 'KEEP' };
  }
  const v = candidate.verdict;
  if (!v) return { tone: 'check', label: 'CHECK' };
  if (v.label === 'system' || v.label === 'yours' || !v.safe_to_delete) {
    return { tone: 'keep', label: 'KEEP' };
  }
  if (v.label === 'unused' || v.confidence < 0.82) {
    return { tone: 'check', label: 'CHECK' };
  }
  return { tone: 'safe', label: 'SAFE' };
}

function defaultCheckedForLevel(c: ScanCandidate, level: CleanupLevel): boolean {
  if (c.reportOnly || c.dismOnly || c.lockReason) return false;
  if (c.verdict && !c.verdict.safe_to_delete) return false;
  if (c.defaultLevel === 'manual') return false;
  if (level === 'safe') return c.defaultLevel === 'safe';
  if (level === 'balanced') return c.defaultLevel === 'safe' || c.defaultLevel === 'balanced';
  return true;
}

function shortDriveTag(drive: string): string {
  return drive.replace(/\\+$/, '').toUpperCase() || 'C:';
}

export const App: React.FC = () => {
  const bridge = useMemo(() => getMevoreBridge(), []);
  const urlParams = useMemo(
    () => (typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null),
    []
  );

  const initialTheme: 'light' | 'dark' =
    urlParams?.get('theme') === 'dark' ? 'dark' : 'light';
  const initialView = (urlParams?.get('view') as ViewId | null) ?? 'overview';

  const [theme, setTheme] = useState<'light' | 'dark'>(initialTheme);
  const [view, setView] = useState<ViewId>(initialView);
  const [isDemo, setIsDemo] = useState(false);
  const [dryRun, setDryRun] = useState(true);
  const [allowPermanentDelete, setAllowPermanentDelete] = useState(false);
  const [thresholdGb, setThresholdGb] = useState(40);
  const [agentProvider, setAgentProvider] = useState<AgentProviderId>('mock');
  const [level, setLevel] = useState<CleanupLevel>('balanced');
  const [launchAtSignIn, setLaunchAtSignIn] = useState(false);
  const [routineEnabled, setRoutineEnabled] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<VersionCheckResult | null>(null);

  const [drives, setDrives] = useState<WindowsDriveInfo[]>([]);
  const [externalDrives, setExternalDrives] = useState<WindowsDriveInfo[]>([]);
  const [activeDrive, setActiveDrive] = useState('C:\\');
  const [selectedExternalDrive, setSelectedExternalDrive] = useState('');
  const [disk, setDisk] = useState<DiskSpaceSnapshot | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetry | null>(null);

  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<EvaluationProgress | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [reviewFilterCategory, setReviewFilterCategory] = useState<ScanCategory | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmIntent, setConfirmIntent] = useState<'delete' | 'offload'>('delete');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [activeOperation, setActiveOperation] = useState<'delete' | 'offload'>('delete');
  const [offloadProgress, setOffloadProgress] = useState<OffloadProgress | null>(null);
  const [lastDeleteSummary, setLastDeleteSummary] = useState<DeleteSummary | null>(null);
  const [lastOffloadSummary, setLastOffloadSummary] = useState<OffloadSummary | null>(null);

  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [journalPath, setJournalPath] = useState('');
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4000);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    void bridge.setTheme?.(theme);
  }, [theme, bridge]);

  const applyLevelSelection = useCallback((candidates: ScanCandidate[], targetLevel: CleanupLevel) => {
    const next = new Set<string>();
    for (const c of candidates) {
      if (defaultCheckedForLevel(c, targetLevel)) {
        next.add(c.id);
      }
    }
    setSelectedIds(next);
  }, []);

  const refreshJournal = useCallback(async () => {
    const j = await bridge.getJournal();
    setJournalEntries(j.entries);
    setJournalPath(j.journalPath);
  }, [bridge]);

  const refreshDrives = useCallback(async () => {
    const [all, ext] = await Promise.all([
      bridge.listDrives ? bridge.listDrives() : Promise.resolve([]),
      bridge.listExternalDrives ? bridge.listExternalDrives() : Promise.resolve([]),
    ]);
    setDrives(all);
    setExternalDrives(ext);
    if (ext.length > 0 && !selectedExternalDrive) {
      setSelectedExternalDrive(ext[0].drive);
    }
  }, [bridge, selectedExternalDrive]);

  const runScan = useCallback(
    async (driveOverride?: string) => {
      const targetDrive = driveOverride ?? activeDrive;
      setScanning(true);
      setScanError(null);
      setScanProgress(null);
      try {
        const [diskSnap, result] = await Promise.all([
          bridge.getDiskSpace(targetDrive),
          bridge.scan({ provider: agentProvider }, targetDrive),
        ]);
        setDisk(diskSnap);
        setScanResult(result);
        applyLevelSelection(result.candidates, level);
        if (result.candidates.length === 0 && result.errors.length > 0) {
          setScanError(result.errors[0].message);
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Scan failed unexpectedly.');
      } finally {
        setScanning(false);
        setScanProgress(null);
      }
    },
    [bridge, activeDrive, agentProvider, level, applyLevelSelection]
  );

  useEffect(() => {
    void (async () => {
      const demo = (await bridge.isDemoMode?.()) ?? false;
      setIsDemo(demo);
      const autostart = (await bridge.getLaunchAtSignIn?.()) ?? false;
      setLaunchAtSignIn(autostart);
      await refreshDrives();
      await runScan('C:\\');
      await refreshJournal();
      const tel = await bridge.getTelemetry();
      setTelemetry(tel);
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const offTrigger = bridge.onTriggerScan(() => void runScan());
    const offScanProg = bridge.onScanProgress?.((p) => setScanProgress(p));
    const offOffloadProg = bridge.onOffloadProgress?.((p) => setOffloadProgress(p));
    return () => {
      offTrigger();
      offScanProg?.();
      offOffloadProg?.();
    };
  }, [bridge, runScan]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Backspace') {
        if (selectedIds.size > 0) {
          e.preventDefault();
          setConfirmIntent('delete');
          setConfirmOpen(true);
        }
      } else if (e.key === 'Escape') {
        if (paletteOpen) setPaletteOpen(false);
        else if (confirmOpen) setConfirmOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [paletteOpen, confirmOpen, settingsOpen, selectedIds.size]);

  const candidates = scanResult?.candidates ?? [];
  const selectedItems = useMemo(
    () => candidates.filter((c) => selectedIds.has(c.id)),
    [candidates, selectedIds]
  );
  const selectedBytes = useMemo(
    () => selectedItems.reduce((sum, c) => sum + c.sizeBytes, 0),
    [selectedItems]
  );
  const reclaimableBytes = useMemo(
    () =>
      candidates
        .filter((c) => !c.reportOnly && !c.dismOnly && !c.lockReason)
        .reduce((sum, c) => sum + c.sizeBytes, 0),
    [candidates]
  );

  const zones = useMemo<ZoneSummary[]>(() => {
    const map = new Map<ScanCategory, ScanCandidate[]>();
    for (const c of candidates) {
      const list = map.get(c.category) ?? [];
      list.push(c);
      map.set(c.category, list);
    }
    const list: ZoneSummary[] = [];
    for (const [category, items] of map.entries()) {
      const totalBytes = items.reduce((sum, i) => sum + i.sizeBytes, 0);
      const selectedCount = items.filter((i) => selectedIds.has(i.id)).length;
      const first = items[0];
      const subtitle = first.culprit
        ? `mostly in ${first.culprit.relativePath} · ${first.culprit.sharePercent}%`
        : `${items.length} ${items.length === 1 ? 'item' : 'items'} · ${formatShortAge(first.ageDays)}`;
      list.push({
        category,
        title: first.groupTitle,
        subtitle,
        totalBytes,
        selectedCount,
        items,
      });
    }
    return list.sort((a, b) => b.totalBytes - a.totalBytes);
  }, [candidates, selectedIds]);

  const visibleReviewItems = useMemo(
    () => (reviewFilterCategory ? candidates.filter((c) => c.category === reviewFilterCategory) : candidates),
    [candidates, reviewFilterCategory]
  );

  const handleLevelChange = (nextLevel: CleanupLevel) => {
    setLevel(nextLevel);
    applyLevelSelection(candidates, nextLevel);
  };

  const toggleCandidate = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmDelete = async () => {
    setConfirmOpen(false);
    setActiveOperation('delete');
    setLastOffloadSummary(null);
    setView('cleaning');
    try {
      const summary = await bridge.executeDelete({
        confirmedIds: Array.from(selectedIds),
        mode: allowPermanentDelete ? 'permanent' : 'recycle_bin',
        allowPermanentDelete,
        dryRun,
      });
      setLastDeleteSummary(summary);
      await refreshJournal();
      const updatedDisk = await bridge.getDiskSpace(activeDrive);
      setDisk(updatedDisk);
      setView('done');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Cleanup failed.');
      setView('overview');
    }
  };

  const handleConfirmOffload = async (targetDrive: string, recycleOriginals: boolean) => {
    if (!bridge.executeOffload) return;
    setConfirmOpen(false);
    setActiveOperation('offload');
    setLastDeleteSummary(null);
    setOffloadProgress(null);
    setView('cleaning');
    try {
      const summary = await bridge.executeOffload({
        confirmedIds: Array.from(selectedIds),
        targetDrive,
        removeOriginalsMode: recycleOriginals ? 'recycle_bin' : 'permanent',
        dryRun,
      });
      setLastOffloadSummary(summary);
      setOffloadProgress(null);
      await refreshJournal();
      const updatedDisk = await bridge.getDiskSpace(activeDrive);
      setDisk(updatedDisk);
      setView('done');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'External offload failed.');
      setView('overview');
    }
  };

  const handleCancelActiveTransfer = async () => {
    if (activeOperation === 'offload' && bridge.cancelOffload) {
      await bridge.cancelOffload();
      showToast('Cancelling transfer and cleaning up partial staging files...');
    }
  };

  const handleRestoreJournalEntry = async (entry: JournalEntry) => {
    const entryId = entry.entryId || entry.id;
    if (entry.status === 'archived' && bridge.restoreArchiveItem) {
      const res = await bridge.restoreArchiveItem(entryId, dryRun);
      showToast(res.reason);
      await refreshJournal();
      return;
    }
    if (bridge.restoreItem) {
      const res = await bridge.restoreItem(entryId, dryRun);
      showToast(res.reason);
      await refreshJournal();
    }
  };

  const handleSwitchDrive = async (driveRoot: string) => {
    setActiveDrive(driveRoot);
    await bridge.setActiveDrive?.(driveRoot);
    await runScan(driveRoot);
    setView('overview');
  };

  const openAppsView = async () => {
    const list = await bridge.getInstalledApps();
    setApps(list);
    setView('apps');
  };

  const openProcessesView = async () => {
    const tel = await bridge.getTelemetry();
    setTelemetry(tel);
    setView('processes');
  };

  const openJournalView = async () => {
    await refreshJournal();
    setView('journal');
  };

  const commands = useMemo<PaletteCommand[]>(() => {
    const list: PaletteCommand[] = [
      { id: 'scan', label: `Rescan ${shortDriveTag(activeDrive)}`, category: 'Scan', run: () => void runScan() },
      {
        id: 'review',
        label: 'Review all scanned candidates',
        category: 'Cleanup',
        run: () => {
          setReviewFilterCategory(null);
          setView('review');
        },
      },
      { id: 'lvl-safe', label: 'Preset: Safe caches only', category: 'Level', run: () => handleLevelChange('safe') },
      { id: 'lvl-std', label: 'Preset: Standard cleanup', category: 'Level', run: () => handleLevelChange('balanced') },
      { id: 'lvl-deep', label: 'Preset: Deep developer cleanup', category: 'Level', run: () => handleLevelChange('aggressive') },
      {
        id: 'offload',
        label:
          externalDrives.length > 0
            ? `Move selected to ${shortDriveTag(externalDrives[0].drive)} (${externalDrives[0].label})`
            : 'Move selected to external drive (connect USB)',
        category: 'External',
        run: () => {
          if (externalDrives.length === 0) {
            showToast('No writable external drive detected. Connect a USB drive and rescan.');
            return;
          }
          if (selectedIds.size === 0) {
            showToast('Select at least one item in Review first.');
            setView('review');
            return;
          }
          setConfirmIntent('offload');
          setConfirmOpen(true);
        },
      },
      { id: 'journal', label: 'Open audit journal & restore', category: 'History', run: () => void openJournalView() },
      { id: 'apps', label: 'Installed apps & guided uninstall', category: 'System', run: () => void openAppsView() },
      { id: 'procs', label: 'Inspect Memory, CPU & GPU processes', category: 'System', run: () => void openProcessesView() },
      {
        id: 'dism',
        label: 'Run WinSxS component cleanup (DISM)',
        category: 'System',
        run: async () => {
          const res = await bridge.runDism(dryRun);
          showToast(res.stdout || res.stderr || 'DISM finished.');
        },
      },
      {
        id: 'dryrun',
        label: dryRun ? 'Disable dry-run mode (live actions)' : 'Enable dry-run mode',
        category: 'Safety',
        run: () => setDryRun((v) => !v),
      },
      {
        id: 'theme',
        label: theme === 'light' ? 'Switch to dark drafting slate' : 'Switch to light archival paper',
        category: 'Appearance',
        run: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')),
      },
      { id: 'settings', label: 'Open Settings', category: 'Preferences', run: () => setSettingsOpen(true) },
    ];
    for (const d of drives) {
      if (d.drive !== activeDrive) {
        list.push({
          id: `drive-${d.drive}`,
          label: `Switch active volume to ${shortDriveTag(d.drive)} (${d.label})`,
          category: 'Drives',
          run: () => void handleSwitchDrive(d.drive),
        });
      }
    }
    return list;
  }, [activeDrive, drives, externalDrives, selectedIds.size, dryRun, theme, bridge, runScan, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  const freeGb = disk ? disk.freeBytes / 1024 ** 3 : 999;
  const isLowDisk = disk !== null && freeGb < thresholdGb;

  const activeExternal =
    externalDrives.find((d) => d.drive === selectedExternalDrive) ?? externalDrives[0] ?? null;

  return (
    <div className="iso-shell">
      {/* Top flyout bar */}
      <header className="iso-header">
        <div className="iso-brand-group">
          {view !== 'overview' ? (
            <button
              type="button"
              className="iso-icon-btn"
              onClick={() => setView('overview')}
              aria-label="Back to overview"
            >
              <ArrowLeft size={15} />
            </button>
          ) : (
            <BrandCubeSvg />
          )}
          <span className="iso-wordmark">
            {view === 'overview'
              ? 'Mevore'
              : view === 'review'
                ? 'Review items'
                : view === 'cleaning'
                  ? activeOperation === 'offload'
                    ? `Moving to ${shortDriveTag(activeExternal?.drive || 'E:')}`
                    : `Cleaning ${shortDriveTag(activeDrive)}`
                  : view === 'done'
                    ? activeOperation === 'offload'
                      ? 'Archive complete'
                      : 'Cleanup complete'
                    : view === 'journal'
                      ? 'Audit journal'
                      : view === 'apps'
                        ? 'Installed apps'
                        : 'Processes'}
          </span>

          {view === 'overview' && (
            <button
              type="button"
              className="iso-drive-pill"
              onClick={() => {
                if (drives.length > 1) {
                  const idx = drives.findIndex((d) => d.drive === activeDrive);
                  const next = drives[(idx + 1) % drives.length];
                  if (next) void handleSwitchDrive(next.drive);
                }
              }}
              title="Click to switch drive volume"
            >
              <span className="iso-mono-num">
                {shortDriveTag(activeDrive)} · {disk ? formatBytes(disk.totalBytes) : '—'}
              </span>
            </button>
          )}
        </div>

        <div className="iso-header-actions">
          <button
            type="button"
            className="iso-icon-btn"
            onClick={() => void runScan()}
            disabled={scanning}
            title="Rescan volume"
            aria-label="Rescan volume"
          >
            <RefreshCw size={14} className={scanning ? 'iso-spin' : ''} />
          </button>
          <button
            type="button"
            className="iso-icon-btn"
            onClick={() => setPaletteOpen(true)}
            title="Command palette (Ctrl+K)"
            aria-label="Command palette"
          >
            <Command size={14} />
          </button>
          <button
            type="button"
            className="iso-icon-btn"
            onClick={() => setSettingsOpen(true)}
            title="Settings"
            aria-label="Settings"
          >
            <Settings size={14} />
          </button>
          <button
            type="button"
            className="iso-icon-btn"
            onClick={() => void bridge.minimizeWindow?.()}
            title="Minimize"
            aria-label="Minimize window"
          >
            <Minus size={14} />
          </button>
          <button
            type="button"
            className="iso-icon-btn"
            onClick={() => void bridge.closeWindow?.()}
            title="Hide to tray"
            aria-label="Hide window"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {/* Quiet status strip (dry-run / demo / low-disk) */}
      {(isDemo || dryRun || isLowDisk) && view === 'overview' && (
        <div className="iso-status-strip">
          {isDemo && <span className="iso-dot-notice iso-dot-accent">Demo disk · read-only</span>}
          {!isDemo && dryRun && (
            <span className="iso-dot-notice iso-dot-check">Dry-run active · no files modified</span>
          )}
          {isLowDisk && (
            <span className="iso-dot-notice iso-dot-error">
              Low space: {freeGb.toFixed(1)} GB free (below {thresholdGb} GB)
            </span>
          )}
        </div>
      )}

      {/* Main content area */}
      <main className="iso-body">
        {view === 'overview' && (
          <>
            {scanError ? (
              <div className="iso-state-card">
                <ErrorBarrierSvg />
                <h2 className="iso-state-title">Could not finish volume scan</h2>
                <p className="iso-state-copy">
                  Windows denied access or the volume could not be read. Retry or skip protected system folders.
                </p>
                <div className="iso-error-box">
                  <div className="iso-mono-path">{scanError}</div>
                </div>
                <div className="iso-state-actions">
                  <button type="button" className="iso-btn-primary" onClick={() => void runScan()}>
                    Retry scan
                  </button>
                </div>
              </div>
            ) : !scanning && candidates.length === 0 ? (
              <div className="iso-state-card">
                <EmptySlabSvg />
                <h2 className="iso-state-title">All clean on {shortDriveTag(activeDrive)}</h2>
                <p className="iso-state-copy">
                  No stale caches, old build trees, or crash dumps found above threshold. Switch drives or run a fresh scan anytime.
                </p>
                <div className="iso-state-actions">
                  <button type="button" className="iso-btn-ghost" onClick={() => void runScan()}>
                    Scan again
                  </button>
                </div>
              </div>
            ) : (
              <>
                <StorageBar
                  driveLabel={shortDriveTag(activeDrive)}
                  usedBytes={disk?.usedBytes ?? 0}
                  totalBytes={disk?.totalBytes ?? 1}
                  reclaimableBytes={reclaimableBytes}
                  selectedBytes={selectedBytes}
                  zoneCount={zones.length}
                  dryRun={dryRun}
                />

                {telemetry && (
                  <div className="iso-telemetry-strip">
                    <Gauge
                      label="Memory"
                      percent={telemetry.memoryPercent}
                      detail={`${telemetry.memoryUsedGb.toFixed(1)} / ${telemetry.memoryTotalGb.toFixed(0)} GB`}
                      onClick={() => void openProcessesView()}
                    />
                    <Gauge
                      label="CPU"
                      percent={telemetry.cpuPercent}
                      onClick={() => void openProcessesView()}
                    />
                    {telemetry.gpuPercent !== null && (
                      <Gauge
                        label="GPU"
                        percent={telemetry.gpuPercent}
                        onClick={() => void openProcessesView()}
                      />
                    )}
                  </div>
                )}

                <div className="iso-section-head">
                  <span className="iso-eyebrow">
                    {scanning && scanProgress
                      ? `EVALUATING ${scanProgress.completed}/${scanProgress.total}`
                      : `SCANNED ZONES · ${zones.length}`}
                  </span>
                  <div className="iso-seg-inline" role="radiogroup" aria-label="Cleanup preset">
                    {(
                      [
                        ['safe', 'Safe'],
                        ['balanced', 'Standard'],
                        ['aggressive', 'Deep'],
                      ] as const
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        role="radio"
                        aria-checked={level === val}
                        className={`iso-seg-btn ${level === val ? 'iso-seg-active' : ''}`}
                        onClick={() => handleLevelChange(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="iso-zone-list">
                  {zones.map((zone) => (
                    <button
                      key={zone.category}
                      type="button"
                      className="iso-zone-row"
                      onClick={() => {
                        setReviewFilterCategory(zone.category);
                        setView('review');
                      }}
                    >
                      <CategoryIsoIcon category={zone.category} />
                      <div className="iso-zone-info">
                        <div className="iso-zone-title">{zone.title}</div>
                        <div className="iso-zone-sub">{zone.subtitle}</div>
                      </div>
                      <div className="iso-zone-right">
                        <span className="iso-mono-num iso-zone-size">{formatBytes(zone.totalBytes)}</span>
                        <ChevronRight size={14} className="iso-chevron" />
                      </div>
                    </button>
                  ))}
                </div>

                <div className="iso-quick-links">
                  <button type="button" className="iso-link-chip" onClick={() => void openJournalView()}>
                    <History size={13} />
                    <span>Journal ({journalEntries.length})</span>
                  </button>
                  <button type="button" className="iso-link-chip" onClick={() => void openAppsView()}>
                    <Package size={13} />
                    <span>Apps</span>
                  </button>
                  {activeExternal && (
                    <button
                      type="button"
                      className="iso-link-chip iso-link-chip-accent"
                      onClick={() => {
                        setReviewFilterCategory(null);
                        setView('review');
                      }}
                    >
                      <HardDrive size={13} />
                      <span>{shortDriveTag(activeExternal.drive)} ready</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {view === 'review' && (
          <>
            <div className="iso-section-head">
              <span className="iso-eyebrow">
                {visibleReviewItems.length} ITEMS · {selectedIds.size} SELECTED
              </span>
              {reviewFilterCategory ? (
                <button
                  type="button"
                  className="iso-text-btn"
                  onClick={() => setReviewFilterCategory(null)}
                >
                  Show all zones
                </button>
              ) : (
                <span className="iso-pill-quiet">AI · metadata only</span>
              )}
            </div>

            {externalDrives.length > 0 && activeExternal && (
              <div className="iso-ext-bar">
                <div className="iso-ext-bar-left">
                  <HardDrive size={14} />
                  <span>External archive:</span>
                </div>
                <select
                  aria-label="External archive drive"
                  className="iso-select iso-select-compact"
                  value={activeExternal.drive}
                  onChange={(e) => setSelectedExternalDrive(e.target.value)}
                >
                  {externalDrives.map((d) => (
                    <option key={d.drive} value={d.drive}>
                      {shortDriveTag(d.drive)} {d.label} ({formatBytes(d.freeBytes)} free)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="iso-review-list">
              {visibleReviewItems.map((item) => {
                const checked = selectedIds.has(item.id);
                const disabled = Boolean(item.reportOnly || item.dismOnly || item.lockReason);
                const badge = getVerdictBadge(item);
                const confPct = item.verdict ? Math.round(item.verdict.confidence * 100) : null;

                return (
                  <div
                    key={item.id}
                    className={`iso-review-row ${disabled ? 'iso-review-row-disabled' : ''}`}
                  >
                    <input
                      type="checkbox"
                      className="iso-checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggleCandidate(item.id)}
                      aria-label={`Select ${item.name}`}
                    />
                    <div className="iso-review-main">
                      <div className="iso-review-top">
                        <span className="iso-review-name">{item.name}</span>
                        <span className="iso-mono-num iso-review-size">{formatBytes(item.sizeBytes)}</span>
                      </div>
                      <div className="iso-mono-path">{item.path}</div>
                      {item.culprit && (
                        <div className="iso-culprit-line">
                          └ mostly in {item.culprit.relativePath} · {formatBytes(item.culprit.sizeBytes)} ·{' '}
                          {item.culprit.sharePercent}%
                        </div>
                      )}
                      <div className="iso-review-reason">
                        {item.lockReason ?? item.verdict?.reason ?? 'Pending evaluation.'}
                      </div>
                      <div className="iso-review-foot">
                        <span className={`iso-badge iso-badge-${badge.tone}`}>{badge.label}</span>
                        {confPct !== null && (
                          <span className="iso-meta-muted iso-mono-num">{confPct}% confidence</span>
                        )}
                        <span className="iso-meta-muted iso-mono-num">{formatShortAge(item.ageDays)}</span>
                        {!item.dismOnly && (
                          <button
                            type="button"
                            className="iso-inline-action"
                            onClick={async () => {
                              const res = await bridge.revealInExplorer?.(item.id, dryRun);
                              if (res) showToast(res.reason);
                            }}
                            title="Reveal in File Explorer"
                          >
                            <FolderOpen size={12} />
                            <span>Reveal</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {view === 'cleaning' && (
          <div className="iso-scene-card">
            <ConveyorSceneSvg />
            <div className="iso-progress-track">
              <div
                className="iso-progress-fill"
                style={{
                  width: offloadProgress
                    ? `${Math.min(100, Math.round((offloadProgress.bytesCopied / Math.max(1, offloadProgress.totalBytes)) * 100))}%`
                    : '64%',
                }}
              />
            </div>
            <div className="iso-progress-meta">
              <strong>
                {activeOperation === 'offload'
                  ? offloadProgress
                    ? `${offloadProgress.phase.replace('_', ' ')} · ${offloadProgress.currentFile}`
                    : `Copying & verifying BLAKE3 to ${shortDriveTag(activeExternal?.drive || 'E:')}`
                  : dryRun
                    ? 'Simulating dry-run batch...'
                    : 'Moving confirmed items...'}
              </strong>
              <span className="iso-mono-num">
                {offloadProgress
                  ? `${formatBytes(offloadProgress.bytesCopied)} / ${formatBytes(offloadProgress.totalBytes)}`
                  : formatBytes(selectedBytes)}
              </span>
            </div>
            <p className="iso-help-text">
              {activeOperation === 'offload'
                ? 'Cancelling stops mid-file, deletes partial staging files, and leaves originals on C: untouched.'
                : 'Every item is re-verified against the hard denylist and activity guard before removal.'}
            </p>
          </div>
        )}

        {view === 'done' && (
          <div className="iso-state-card">
            <DoneBlockSvg />
            <h2 className="iso-state-title">
              {lastOffloadSummary
                ? lastOffloadSummary.dryRun
                  ? 'Dry-run archive complete'
                  : `${formatBytes(lastOffloadSummary.freedOnSourceBytes)} freed on ${shortDriveTag(activeDrive)}`
                : lastDeleteSummary?.dryRun
                  ? 'Dry-run preview complete'
                  : `${formatBytes(lastDeleteSummary?.freedBytes ?? 0)} reclaimed`}
            </h2>
            <p className="iso-state-copy">
              {lastOffloadSummary
                ? lastOffloadSummary.recycleBinNotice ??
                  `Verified with BLAKE3 and archived ${formatBytes(lastOffloadSummary.archivedBytes)} to ${shortDriveTag(lastOffloadSummary.targetDrive)} (${lastOffloadSummary.volumeLabel}).`
                : lastDeleteSummary?.dryRun
                  ? 'No files were modified. Review the journal to inspect what would have moved.'
                  : 'Confirmed items moved safely. Personal folders and active repositories were not touched.'}
            </p>

            <div className="iso-stat-grid">
              <div className="iso-stat-box">
                <div className="iso-mono-num iso-stat-val">
                  {lastOffloadSummary
                    ? lastOffloadSummary.results.length
                    : lastDeleteSummary?.results.length ?? 0}
                </div>
                <div className="iso-stat-lbl">Items</div>
              </div>
              <div className="iso-stat-box">
                <div className="iso-mono-num iso-stat-val">
                  {lastOffloadSummary
                    ? lastOffloadSummary.results.filter((r) => r.status === 'error').length
                    : lastDeleteSummary?.results.filter((r) => r.status === 'error').length ?? 0}
                </div>
                <div className="iso-stat-lbl">Errors</div>
              </div>
              <div className="iso-stat-box">
                <div className="iso-mono-num iso-stat-val">
                  {disk ? formatBytes(disk.freeBytes) : '—'}
                </div>
                <div className="iso-stat-lbl">Free on {shortDriveTag(activeDrive)}</div>
              </div>
            </div>

            <div className="iso-journal-pill">
              <div>
                <div className="iso-journal-pill-title">Audit journal updated</div>
                <div className="iso-mono-path">{journalPath || 'deletion-journal.jsonl'}</div>
              </div>
              <button type="button" className="iso-btn-ghost" onClick={() => void openJournalView()}>
                Open
              </button>
            </div>
          </div>
        )}

        {view === 'journal' && (
          <div className="iso-review-list">
            {journalEntries.length === 0 ? (
              <div className="iso-state-card">
                <EmptySlabSvg />
                <h2 className="iso-state-title">Journal is empty</h2>
                <p className="iso-state-copy">Every cleanup, offload, and restore action will be recorded here.</p>
              </div>
            ) : (
              journalEntries.map((entry, idx) => {
                const canRestoreRecycle =
                  entry.status === 'deleted' && entry.mode === 'recycle_bin' && !entry.dryRun;
                const canBringBack = entry.status === 'archived' && !entry.dryRun;
                return (
                  <div key={entry.entryId ?? `${entry.id}-${idx}`} className="iso-review-row">
                    <div className="iso-review-main">
                      <div className="iso-review-top">
                        <span className="iso-badge iso-badge-keep">{entry.status.toUpperCase()}</span>
                        <span className="iso-mono-num iso-review-size">{formatBytes(entry.sizeBytes)}</span>
                      </div>
                      <div className="iso-mono-path">{entry.path}</div>
                      {entry.archivePath && (
                        <div className="iso-culprit-line">
                          └ archived on {entry.volumeLabel || entry.volumeSerial || 'external'} · {entry.archivePath}
                        </div>
                      )}
                      <div className="iso-review-reason">{entry.reason}</div>
                      {(canRestoreRecycle || canBringBack) && (
                        <div className="iso-review-foot">
                          <button
                            type="button"
                            className="iso-inline-action iso-inline-action-accent"
                            onClick={() => void handleRestoreJournalEntry(entry)}
                          >
                            <RotateCcw size={12} />
                            <span>{canBringBack ? 'Bring back' : 'Restore from Recycle Bin'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {view === 'apps' && (
          <div className="iso-review-list">
            {apps.map((app) => (
              <div key={app.id} className="iso-review-row">
                <div className="iso-review-main">
                  <div className="iso-review-top">
                    <span className="iso-review-name">{app.name}</span>
                    <span className="iso-mono-num iso-review-size">
                      {formatBytes(app.estimatedSizeBytes)}
                    </span>
                  </div>
                  <div className="iso-review-reason">
                    {app.publisher} · v{app.version}
                    {app.daysSinceUsed !== null ? ` · idle ${formatShortAge(app.daysSinceUsed)}` : ''}
                  </div>
                  <div className="iso-review-foot">
                    {app.isProtectedSystemApp ? (
                      <span className="iso-badge iso-badge-keep">PROTECTED</span>
                    ) : (
                      <button
                        type="button"
                        className="iso-inline-action"
                        onClick={async () => {
                          const res = await bridge.uninstallStage1?.(app.id, dryRun);
                          if (res) showToast(res.reason);
                        }}
                      >
                        Run uninstaller
                      </button>
                    )}
                    {app.leftovers.length > 0 && (
                      <span className="iso-meta-muted">
                        {app.leftovers.length} leftover {app.leftovers.length === 1 ? 'entry' : 'entries'}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {view === 'processes' && (
          <div className="iso-review-list">
            {(telemetry?.processes ?? []).map((proc) => (
              <div key={proc.pid} className="iso-review-row">
                <div className="iso-review-main">
                  <div className="iso-review-top">
                    <span className="iso-review-name">{proc.name}</span>
                    <span className="iso-mono-num iso-review-size">{proc.memoryMb} MB</span>
                  </div>
                  <div className="iso-review-reason">{proc.quitReason}</div>
                  <div className="iso-review-foot">
                    <span className={`iso-badge ${proc.safeToQuit ? 'iso-badge-safe' : 'iso-badge-keep'}`}>
                      {proc.isSystem ? 'SYSTEM' : proc.safeToQuit ? 'SAFE TO QUIT' : 'ACTIVE'}
                    </span>
                    <span className="iso-meta-muted iso-mono-num">CPU {proc.cpuPercent}%</span>
                    {!proc.isSystem && (
                      <button
                        type="button"
                        className="iso-inline-action"
                        onClick={async () => {
                          const res = await bridge.forceQuitProcess(proc.pid);
                          showToast(res.reason);
                        }}
                      >
                        Quit PID {proc.pid}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* Footer action bar */}
      <footer className="iso-footer">
        {view === 'overview' && (
          <>
            <span className="iso-footer-note">
              {dryRun ? 'Dry-run on' : 'Dry-run off'} ·{' '}
              {allowPermanentDelete ? 'Permanent opt-in' : 'Recycle Bin default'}
            </span>
            <button
              type="button"
              className="iso-btn-primary"
              disabled={candidates.length === 0}
              onClick={() => {
                setReviewFilterCategory(null);
                setView('review');
              }}
            >
              Review {zones.length} {zones.length === 1 ? 'zone' : 'zones'}
            </button>
          </>
        )}

        {view === 'review' && (
          <>
            {activeExternal ? (
              <button
                type="button"
                className="iso-btn-ghost"
                disabled={selectedIds.size === 0}
                onClick={() => {
                  setConfirmIntent('offload');
                  setConfirmOpen(true);
                }}
              >
                Move to {shortDriveTag(activeExternal.drive)}
              </button>
            ) : (
              <button type="button" className="iso-btn-ghost" onClick={() => setView('overview')}>
                Back
              </button>
            )}
            <button
              type="button"
              className="iso-btn-primary"
              disabled={selectedIds.size === 0}
              onClick={() => {
                setConfirmIntent('delete');
                setConfirmOpen(true);
              }}
            >
              Clean {selectedIds.size} · {formatBytes(selectedBytes)}
            </button>
          </>
        )}

        {view === 'cleaning' && (
          <>
            <span className="iso-footer-note">
              {activeOperation === 'offload' ? 'BLAKE3 verified transfer' : 'Journaled to JSONL'}
            </span>
            {activeOperation === 'offload' && (
              <button
                type="button"
                className="iso-btn-ghost"
                onClick={() => void handleCancelActiveTransfer()}
              >
                Cancel transfer
              </button>
            )}
          </>
        )}

        {view === 'done' && (
          <>
            <button type="button" className="iso-btn-ghost" onClick={() => void openJournalView()}>
              View journal
            </button>
            <button
              type="button"
              className="iso-btn-primary"
              onClick={() => {
                setView('overview');
                void runScan();
              }}
            >
              Done
            </button>
          </>
        )}

        {(view === 'journal' || view === 'apps' || view === 'processes') && (
          <>
            <span className="iso-footer-note">Press Ctrl+K for commands</span>
            <button type="button" className="iso-btn-ghost" onClick={() => setView('overview')}>
              Back to overview
            </button>
          </>
        )}
      </footer>

      {toast && (
        <div className="iso-toast" role="status">
          {toast}
        </div>
      )}

      <ConfirmModal
        open={confirmOpen}
        items={selectedItems}
        initialIntent={confirmIntent}
        deleteMode={allowPermanentDelete ? 'permanent' : 'recycle_bin'}
        dryRun={dryRun}
        externalDrives={externalDrives}
        selectedExternalDrive={selectedExternalDrive}
        onSelectExternalDrive={setSelectedExternalDrive}
        onConfirmDelete={() => void handleConfirmDelete()}
        onConfirmOffload={(drive, recycle) => void handleConfirmOffload(drive, recycle)}
        onCancel={() => setConfirmOpen(false)}
      />

      <CommandPalette open={paletteOpen} commands={commands} onClose={() => setPaletteOpen(false)} />

      <SettingsSheet
        open={settingsOpen}
        agentProvider={agentProvider}
        onChangeAgent={(p) => setAgentProvider(p)}
        dryRun={dryRun}
        onToggleDryRun={() => setDryRun((v) => !v)}
        allowPermanentDelete={allowPermanentDelete}
        onTogglePermanent={() => setAllowPermanentDelete((v) => !v)}
        thresholdGb={thresholdGb}
        onChangeThreshold={(gb) => {
          setThresholdGb(gb);
          void bridge.setThreshold?.(gb);
        }}
        theme={theme}
        onChangeTheme={setTheme}
        launchAtSignIn={launchAtSignIn}
        onToggleLaunchAtSignIn={async () => {
          const next = !launchAtSignIn;
          const res = (await bridge.setLaunchAtSignIn?.(next)) ?? next;
          setLaunchAtSignIn(res);
        }}
        routineEnabled={routineEnabled}
        onToggleRoutine={async () => {
          const next = !routineEnabled;
          const cfg = await bridge.setScheduledRoutine?.({ enabled: next }, dryRun);
          setRoutineEnabled(cfg?.enabled ?? next);
        }}
        updateStatus={updateStatus}
        onCheckUpdates={async () => {
          const res = await bridge.checkUpdates?.();
          if (res) setUpdateStatus(res);
        }}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};
