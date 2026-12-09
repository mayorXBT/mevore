import type {
  AgentConfig,
  DeleteMode,
  DeleteSummary,
  DiskSpaceSnapshot,
  DismCleanupResult,
  EvaluationProgress,
  InstalledApp,
  JournalEntry,
  OffloadProgress,
  OffloadSummary,
  RestoreArchiveResult,
  ScanCandidate,
  ScanResult,
  ScheduledRoutineConfig,
  ShellActionResult,
  Stage1UninstallResult,
  Stage2CleanupResult,
  SystemTelemetry,
  TrustedDeleteRequest,
  TrustedOffloadRequest,
  VersionCheckResult,
  WindowsDriveInfo,
} from '@mevore/core';

export interface MevoreBridge {
  isDemoMode?(): Promise<boolean>;
  minimizeWindow?(): Promise<void>;
  closeWindow?(): Promise<void>;
  setTheme?(theme: 'light' | 'dark'): Promise<void>;
  setThreshold?(thresholdGb: number): Promise<void>;
  listDrives?(): Promise<WindowsDriveInfo[]>;
  listExternalDrives?(): Promise<WindowsDriveInfo[]>;
  setActiveDrive?(drive: string): Promise<void>;
  getDiskSpace(drive?: string): Promise<DiskSpaceSnapshot>;
  scan(config: AgentConfig, drive?: string): Promise<ScanResult>;
  executeDelete(req: Omit<TrustedDeleteRequest, 'journalPath'>): Promise<DeleteSummary>;
  executeOffload?(req: Omit<TrustedOffloadRequest, 'journalPath'>): Promise<OffloadSummary>;
  cancelOffload?(): Promise<{ ok: boolean }>;
  restoreArchiveItem?(journalEntryId: string, dryRun?: boolean): Promise<RestoreArchiveResult>;
  runDism(dryRun: boolean): Promise<DismCleanupResult>;
  getTelemetry(): Promise<SystemTelemetry>;
  getInstalledApps(): Promise<InstalledApp[]>;
  getJournal(): Promise<{ journalPath: string; entries: JournalEntry[] }>;
  forceQuitProcess(pid: number): Promise<{ ok: boolean; reason: string }>;
  revealInExplorer?(targetId: string, dryRun?: boolean): Promise<ShellActionResult>;
  restoreItem?(journalEntryId: string, dryRun?: boolean): Promise<ShellActionResult>;
  setCustomAgentCommand?(command?: string): Promise<{ ok: boolean; reason: string }>;
  getLaunchAtSignIn?(): Promise<boolean>;
  setLaunchAtSignIn?(enabled: boolean): Promise<boolean>;
  checkUpdates?(): Promise<VersionCheckResult>;
  uninstallStage1?(appId: string, dryRun?: boolean): Promise<Stage1UninstallResult>;
  uninstallStage2?(appId: string, leftoverIds: string[], dryRun?: boolean): Promise<Stage2CleanupResult>;
  setScheduledRoutine?(cfg: Partial<ScheduledRoutineConfig>, dryRun?: boolean): Promise<ScheduledRoutineConfig>;
  onTriggerScan(cb: () => void): () => void;
  onScanProgress?(cb: (progress: EvaluationProgress) => void): () => void;
  onOffloadProgress?(cb: (progress: OffloadProgress) => void): () => void;
}

declare global {
  interface Window {
    mevoreApi?: MevoreBridge;
  }
}

const GB = 1024 ** 3;
const MB = 1024 ** 2;

let previewLastScan = new Map<string, ScanCandidate>();

const previewJournal: JournalEntry[] = [
  {
    timestampIso: '2026-12-02T18:45:00.000Z',
    dryRun: true,
    mode: 'recycle_bin',
    id: 'temp_preview_1',
    path: '%USERPROFILE%\\AppData\\Local\\Temp\\installer-cache',
    sizeBytes: 1.4 * GB,
    status: 'dry_run',
    reason: 'Dry run: would delete via Recycle Bin.',
  },
];

/**
 * Fallback preview adapter used only when running the Vite frontend outside Electron
 * (e.g., browser UI inspection and automated screenshot capture).
 */
const previewBridge: MevoreBridge = {
  async isDemoMode() {
    return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === '1';
  },
  async listDrives() {
    return [
      {
        drive: 'C:\\',
        label: 'Local Disk',
        kind: 'fixed',
        totalBytes: 476 * GB,
        freeBytes: 115.6 * GB,
        usedBytes: 360.4 * GB,
        isSystemDrive: true,
        fileSystem: 'NTFS',
      },
      {
        drive: 'D:\\',
        label: 'Games & Projects',
        kind: 'fixed',
        totalBytes: 1000 * GB,
        freeBytes: 218.5 * GB,
        usedBytes: 781.5 * GB,
        isSystemDrive: false,
        fileSystem: 'NTFS',
      },
      {
        drive: 'E:\\',
        label: 'Samsung T7',
        kind: 'removable',
        totalBytes: 1000 * GB,
        freeBytes: 612.4 * GB,
        usedBytes: 387.6 * GB,
        isSystemDrive: false,
        fileSystem: 'exFAT',
        volumeSerial: 'A1B2-C3D4',
        isExternal: true,
      },
    ];
  },
  async listExternalDrives() {
    return [
      {
        drive: 'E:\\',
        label: 'Samsung T7',
        kind: 'removable',
        totalBytes: 1000 * GB,
        freeBytes: 612.4 * GB,
        usedBytes: 387.6 * GB,
        isSystemDrive: false,
        fileSystem: 'exFAT',
        volumeSerial: 'A1B2-C3D4',
        isExternal: true,
      },
    ];
  },
  async getDiskSpace(drive = 'C:\\') {
    const isD = drive.toUpperCase().startsWith('D:');
    return {
      drive: isD ? 'D:\\' : 'C:\\',
      totalBytes: (isD ? 1000 : 476) * GB,
      freeBytes: (isD ? 218.5 : 34.2) * GB,
      usedBytes: (isD ? 781.5 : 441.8) * GB,
      checkedAtIso: new Date().toISOString(),
    };
  },
  async scan() {
    return {
      scannedAtIso: new Date().toISOString(),
      skippedDenylisted: [
        { path: '%USERPROFILE%\\Documents', reason: 'User personal folder (documents) is permanently protected.' },
      ],
      errors: [],
      totalReclaimableBytes: 19.6 * GB,
      candidates: [
        {
          id: 'pkg_npm',
          path: '%USERPROFILE%\\AppData\\Local\\npm-cache',
          name: 'npm-cache',
          sizeBytes: 3.8 * GB,
          ageDays: 14,
          lastModifiedIso: '2026-11-18T10:00:00.000Z',
          lastUsedIso: '2026-11-18T10:00:00.000Z',
          lastUsedKind: 'changed',
          culprit: {
            relativePath: '_cacache/content-v2/',
            fullPath: '%USERPROFILE%\\AppData\\Local\\npm-cache\\_cacache\\content-v2',
            sizeBytes: 3.4 * GB,
            sharePercent: 89,
            isFile: false,
            label: 'junk',
            reason: 'Regeneratable npm download cache',
          },
          category: 'package_cache',
          groupTitle: 'Package manager caches',
          defaultLevel: 'safe',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.96,
            reason: 'Regeneratable npm download cache (14d old); packages re-fetch on next install.',
            regeneratable: true,
            label: 'junk',
          },
        },
        {
          id: 'pkg_cargo',
          path: '%USERPROFILE%\\.cargo\\registry\\cache',
          name: 'cargo registry cache',
          sizeBytes: 2.1 * GB,
          ageDays: 29,
          lastModifiedIso: '2026-11-03T10:00:00.000Z',
          category: 'package_cache',
          groupTitle: 'Package manager caches',
          defaultLevel: 'safe',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.95,
            reason: 'Cached crate archives; Cargo re-downloads needed crates automatically.',
            regeneratable: true,
          },
        },
        {
          id: 'win_upd',
          path: 'C:\\Windows\\SoftwareDistribution\\Download',
          name: 'SoftwareDistribution\\Download',
          sizeBytes: 4.2 * GB,
          ageDays: 21,
          lastModifiedIso: '2026-11-11T08:00:00.000Z',
          category: 'windows_update',
          groupTitle: 'Windows Update cache',
          defaultLevel: 'safe',
          requiresAdmin: true,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.91,
            reason: 'Already-installed Windows Update payloads; Windows re-downloads if needed.',
            regeneratable: true,
          },
        },
        {
          id: 'temp_user',
          path: '%USERPROFILE%\\AppData\\Local\\Temp\\build-staging',
          name: 'build-staging',
          sizeBytes: 1.6 * GB,
          ageDays: 9,
          lastModifiedIso: '2026-11-23T08:00:00.000Z',
          category: 'temp',
          groupTitle: 'User temporary files',
          defaultLevel: 'safe',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.95,
            reason: 'Stale temporary staging folder in %TEMP%; safe to recycle.',
            regeneratable: true,
          },
        },
        {
          id: 'browser_chrome',
          path: '%USERPROFILE%\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache',
          name: 'Chrome HTTP Cache',
          sizeBytes: 940 * MB,
          ageDays: 1,
          lastModifiedIso: '2026-12-01T14:00:00.000Z',
          category: 'browser_cache',
          groupTitle: 'Browser caches (Chrome / Edge / Firefox)',
          defaultLevel: 'safe',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.93,
            reason: 'Cached web assets only; bookmarks, history, and passwords stay untouched.',
            regeneratable: true,
          },
        },
        {
          id: 'dl_old',
          path: '%USERPROFILE%\\Downloads\\SDK-Setup-2025.iso',
          name: 'SDK-Setup-2025.iso',
          sizeBytes: 3.1 * GB,
          ageDays: 142,
          lastModifiedIso: '2026-07-13T10:00:00.000Z',
          category: 'old_downloads',
          groupTitle: 'Old Downloads',
          defaultLevel: 'balanced',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.78,
            reason: 'Installer ISO untouched for 4 months; review before recycling.',
            regeneratable: false,
            label: 'unused',
          },
        },
        {
          id: 'dev_nm',
          path: '%USERPROFILE%\\Projects\\archived-dashboard',
          name: 'archived-dashboard',
          sizeBytes: 3.9 * GB,
          ageDays: 118,
          lastModifiedIso: '2026-08-06T10:00:00.000Z',
          lastUsedIso: '2026-08-06T10:00:00.000Z',
          lastUsedKind: 'changed',
          culprit: {
            relativePath: 'web/node_modules/',
            fullPath: '%USERPROFILE%\\Projects\\archived-dashboard\\web\\node_modules',
            sizeBytes: 3.3 * GB,
            sharePercent: 85,
            isFile: false,
            label: 'junk',
            reason: 'Rebuilds with npm / pnpm install · not touched in 3 months',
          },
          category: 'dev_artifacts',
          groupTitle: 'Old project build outputs (.vs, node_modules, target, dist)',
          defaultLevel: 'aggressive',
          requiresAdmin: false,
          reportOnly: false,
          dismOnly: false,
          verdict: {
            safe_to_delete: true,
            confidence: 0.85,
            reason: 'Project dependencies idle for 3 months; recreate with npm install.',
            regeneratable: true,
            label: 'junk',
          },
        },
        {
          id: 'wsl_vhdx',
          path: '%USERPROFILE%\\AppData\\Local\\Docker\\wsl\\disk\\docker_data.vhdx',
          name: 'docker_data.vhdx',
          sizeBytes: 28.4 * GB,
          ageDays: 2,
          lastModifiedIso: '2026-11-30T10:00:00.000Z',
          category: 'virtual_disks',
          groupTitle: 'Docker & WSL virtual disks (report only)',
          defaultLevel: 'manual',
          requiresAdmin: false,
          reportOnly: true,
          dismOnly: false,
          lockReason: 'Report-only virtual disk (Docker/WSL). Compact or prune manually.',
          verdict: {
            safe_to_delete: false,
            confidence: 0.99,
            reason: 'Docker Desktop virtual disk · reclaim space with docker system prune',
            regeneratable: false,
            label: 'system',
            systemCommand: 'docker system prune -a',
          },
        },
        {
          id: 'winsxs_dism',
          path: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
          name: 'WinSxS Component Store Cleanup (DISM)',
          sizeBytes: 0,
          ageDays: 0,
          lastModifiedIso: new Date().toISOString(),
          category: 'winsxs',
          groupTitle: 'Windows Component Store (WinSxS via DISM only)',
          defaultLevel: 'manual',
          requiresAdmin: true,
          reportOnly: false,
          dismOnly: true,
          lockReason: 'Runs official DISM component cleanup only (requires Administrator).',
          verdict: {
            safe_to_delete: false,
            confidence: 0.99,
            reason: 'WinSxS must only be cleaned via official DISM component cleanup.',
            regeneratable: false,
          },
        },
      ],
    };
  },
  async executeDelete(req) {
    const mode: DeleteMode = req.mode === 'permanent' && req.allowPermanentDelete ? 'permanent' : 'recycle_bin';
    const dryRun = Boolean(req.dryRun);
    if (previewLastScan.size === 0) {
      const seeded = await previewBridge.scan({ provider: 'mock' });
      previewLastScan = new Map(seeded.candidates.map((c) => [c.id, c]));
    }
    const chosen = req.confirmedIds
      .map((id) => previewLastScan.get(id))
      .filter((c): c is ScanCandidate => Boolean(c));
    const results = chosen.map((c) => ({
      id: c.id,
      path: c.path,
      sizeBytes: c.sizeBytes,
      status: (dryRun ? 'dry_run' : 'deleted') as 'dry_run' | 'deleted',
      mode,
      reason: dryRun
        ? `Dry run: would delete via ${mode === 'recycle_bin' ? 'Recycle Bin' : 'permanent delete'}.`
        : mode === 'recycle_bin'
          ? 'Moved to Recycle Bin.'
          : 'Permanently deleted (opt-in enabled).',
    }));
    for (const r of results) {
      previewJournal.unshift({
        timestampIso: new Date().toISOString(),
        dryRun,
        mode,
        id: r.id,
        path: r.path,
        sizeBytes: r.sizeBytes,
        status: r.status,
        reason: r.reason,
      });
    }
    return {
      dryRun,
      mode,
      freedBytes: results.reduce((s, r) => s + r.sizeBytes, 0),
      results,
      journalPath: '%USERPROFILE%\\AppData\\Local\\Mevore\\logs\\deletion-journal.jsonl',
    };
  },
  async executeOffload(req) {
    const mode: DeleteMode = req.removeOriginalsMode === 'recycle_bin' ? 'recycle_bin' : 'permanent';
    const dryRun = Boolean(req.dryRun);
    if (previewLastScan.size === 0) {
      const seeded = await previewBridge.scan({ provider: 'mock' });
      previewLastScan = new Map(seeded.candidates.map((c) => [c.id, c]));
    }
    const chosen = req.confirmedIds
      .map((id) => previewLastScan.get(id))
      .filter((c): c is ScanCandidate => Boolean(c));
    const total = chosen.reduce((s, c) => s + c.sizeBytes, 0);
    const freed = dryRun || mode === 'recycle_bin' ? 0 : total;
    const manifestPath = `${req.targetDrive || 'E:\\'}Mevore-Archive\\2026-12-09\\batch-manifest.json`;
    for (const c of chosen) {
      previewJournal.unshift({
        entryId: `preview_arch_${Date.now()}_${c.id}`,
        timestampIso: new Date().toISOString(),
        dryRun,
        mode,
        id: c.id,
        path: c.path,
        sizeBytes: c.sizeBytes,
        status: 'archived',
        reason: dryRun
          ? `Dry run: would archive to ${req.targetDrive || 'E:\\'} with BLAKE3 verification.`
          : `Archived to ${req.targetDrive || 'E:\\'} (BLAKE3 verified).`,
        archivePath: `${req.targetDrive || 'E:\\'}Mevore-Archive\\2026-12-09\\${c.name}`,
        volumeSerial: 'A1B2-C3D4',
        volumeLabel: 'Samsung T7',
        manifestPath,
      });
    }
    return {
      dryRun,
      removeOriginalsMode: mode,
      recycleBinNotice:
        mode === 'recycle_bin'
          ? 'Originals moved to the Recycle Bin stay on C:. Space on C: is freed only after you empty the Recycle Bin.'
          : null,
      targetDrive: req.targetDrive || 'E:\\',
      volumeSerial: 'A1B2-C3D4',
      volumeLabel: 'Samsung T7',
      manifestPath,
      archivedBytes: dryRun ? 0 : total,
      freedOnSourceBytes: freed,
      results: chosen.map((c) => ({
        id: c.id,
        sourcePath: c.path,
        archivePath: `${req.targetDrive || 'E:\\'}Mevore-Archive\\2026-12-09\\${c.name}`,
        manifestPath,
        sizeBytes: c.sizeBytes,
        freedOnSourceBytes: dryRun || mode === 'recycle_bin' ? 0 : c.sizeBytes,
        fileCount: 1,
        status: dryRun ? 'dry_run' : 'archived',
        removeOriginalsMode: mode,
        reason: dryRun ? 'Dry run simulated offload.' : 'Verified (BLAKE3) and archived.',
      })),
      journalPath: '%USERPROFILE%\\AppData\\Local\\Mevore\\logs\\deletion-journal.jsonl',
    };
  },
  async cancelOffload() {
    return { ok: true };
  },
  async restoreArchiveItem(journalEntryId, dryRun) {
    const entry = previewJournal.find((e) => e.entryId === journalEntryId || e.id === journalEntryId);
    const targetPath = entry?.path ?? journalEntryId;
    const reason = dryRun
      ? `Dry run: would bring back ${targetPath} from Samsung T7.`
      : `Brought back ${targetPath} from Samsung T7 (BLAKE3 verified).`;
    previewJournal.unshift({
      entryId: `preview_bringback_${Date.now()}`,
      timestampIso: new Date().toISOString(),
      dryRun: Boolean(dryRun),
      mode: 'permanent',
      id: entry?.id ?? journalEntryId,
      path: targetPath,
      sizeBytes: entry?.sizeBytes ?? 0,
      status: 'restored',
      reason,
      archivePath: entry?.archivePath,
      volumeSerial: entry?.volumeSerial,
      volumeLabel: entry?.volumeLabel,
      manifestPath: entry?.manifestPath,
    });
    return {
      ok: true,
      simulated: true,
      entryId: journalEntryId,
      restoredPath: targetPath,
      fileCount: 1,
      restoredBytes: entry?.sizeBytes ?? 0,
      reason,
    };
  },
  async runDism(dryRun) {
    return {
      dryRun,
      command: 'DISM.exe /Online /Cleanup-Image /StartComponentCleanup',
      executed: false,
      stdout: 'Dry run: would execute "DISM.exe /Online /Cleanup-Image /StartComponentCleanup" with Administrator elevation.',
      stderr: '',
    };
  },
  async getTelemetry() {
    return {
      cpuPercent: 24,
      memoryPercent: 68,
      memoryUsedGb: 21.8,
      memoryTotalGb: 32.0,
      gpuPercent: 14,
      checkedAtIso: new Date().toISOString(),
      processes: [
        {
          pid: 12440,
          name: 'node.exe',
          memoryMb: 1840,
          cpuPercent: 1,
          gpuPercent: 0,
          isSystem: false,
          safeToQuit: true,
          quitReason: 'Idle process holding 1840 MB RAM; likely safe to quit if unused.',
        },
        {
          pid: 9812,
          name: 'chrome.exe',
          memoryMb: 2420,
          cpuPercent: 8,
          gpuPercent: 6,
          isSystem: false,
          safeToQuit: false,
          quitReason: 'Active user application; save your work before quitting.',
        },
        {
          pid: 6320,
          name: 'java.exe (Gradle)',
          memoryMb: 1290,
          cpuPercent: 0,
          gpuPercent: 0,
          isSystem: false,
          safeToQuit: true,
          quitReason: 'Idle process holding 1290 MB RAM; likely safe to quit if unused.',
        },
        {
          pid: 904,
          name: 'dwm.exe',
          memoryMb: 410,
          cpuPercent: 3,
          gpuPercent: 8,
          isSystem: true,
          safeToQuit: false,
          quitReason: 'Core Windows process; protected from quitting.',
        },
      ],
    };
  },
  async getInstalledApps() {
    return [
      {
        id: 'app_blender_old',
        name: 'Blender 3.6 LTS',
        publisher: 'Blender Foundation',
        version: '3.6.5',
        installLocation: 'C:\\Program Files\\Blender Foundation\\Blender 3.6',
        uninstallString: 'msiexec /x {EXAMPLE-GUID}',
        estimatedSizeBytes: 1.1 * GB,
        lastUsedIso: '2026-03-11T10:00:00.000Z',
        daysSinceUsed: 266,
        isProtectedSystemApp: false,
        leftovers: [
          {
            id: 'preview_lo_blender_appdata',
            kind: 'appdata',
            location: '%USERPROFILE%\\AppData\\Roaming\\Blender Foundation\\Blender\\3.6',
            sizeBytes: 340 * MB,
            safePreviewNote: 'AppData folder matching "Blender 3.6 LTS" (preview before removing).',
          },
          {
            id: 'preview_lo_blender_reg',
            kind: 'registry',
            location: 'HKCU\\Software\\Blender Foundation',
            sizeBytes: 0,
            safePreviewNote: 'User registry key preview (never deleted without explicit confirmation).',
          },
        ],
      },
      {
        id: 'app_postman',
        name: 'Postman',
        publisher: 'Postman Inc.',
        version: '11.2.0',
        installLocation: '%USERPROFILE%\\AppData\\Local\\Postman',
        uninstallString: '"%USERPROFILE%\\AppData\\Local\\Postman\\Update.exe" --uninstall',
        estimatedSizeBytes: 620 * MB,
        lastUsedIso: '2026-08-22T10:00:00.000Z',
        daysSinceUsed: 102,
        isProtectedSystemApp: false,
        leftovers: [
          {
            id: 'preview_lo_postman_appdata',
            kind: 'appdata',
            location: '%USERPROFILE%\\AppData\\Roaming\\Postman',
            sizeBytes: 190 * MB,
            safePreviewNote: 'AppData folder matching "Postman" (preview before removing).',
          },
        ],
      },
      {
        id: 'app_vcredist',
        name: 'Microsoft Visual C++ 2015-2022 Redistributable',
        publisher: 'Microsoft Corporation',
        version: '14.40.33810',
        installLocation: '',
        uninstallString: 'protected',
        estimatedSizeBytes: 24 * MB,
        lastUsedIso: null,
        daysSinceUsed: null,
        isProtectedSystemApp: true,
        leftovers: [],
      },
    ];
  },
  async getJournal() {
    return {
      journalPath: '%USERPROFILE%\\AppData\\Local\\Mevore\\logs\\deletion-journal.jsonl',
      entries: [...previewJournal],
    };
  },
  async forceQuitProcess(pid) {
    return { ok: true, reason: `Preview: would terminate PID ${pid}.` };
  },
  async revealInExplorer(targetId, dryRun) {
    const target = previewLastScan.get(targetId)?.path ?? targetId;
    return {
      ok: true,
      simulated: true,
      reason: dryRun
        ? `Dry run: would reveal ${target} in File Explorer.`
        : `Preview: would reveal ${target} in File Explorer.`,
    };
  },
  async restoreItem(journalEntryId, dryRun) {
    const entry = previewJournal.find((e) => e.entryId === journalEntryId || e.id === journalEntryId);
    const restoredPath = entry?.path ?? journalEntryId;
    const reason = `Preview: simulated restore of ${restoredPath}.`;
    previewJournal.unshift({
      entryId: `preview_rest_${Date.now()}`,
      timestampIso: new Date().toISOString(),
      dryRun: Boolean(dryRun),
      mode: 'recycle_bin',
      id: entry?.id ?? journalEntryId,
      path: restoredPath,
      sizeBytes: entry?.sizeBytes ?? 0,
      status: 'restored',
      reason,
    });
    return { ok: true, simulated: true, reason };
  },
  async setCustomAgentCommand() {
    return { ok: true, reason: 'Preview: updated custom AI command.' };
  },
  async getLaunchAtSignIn() {
    return false;
  },
  async setLaunchAtSignIn(enabled) {
    return enabled;
  },
  async checkUpdates() {
    return {
      ok: true,
      currentVersion: '0.1.0',
      latestVersion: '0.1.0',
      updateAvailable: false,
      releaseUrl: null,
      message: 'Preview: running v0.1.0 (consent-only check; no downloads).',
    };
  },
  async uninstallStage1(appId, dryRun) {
    const apps = await previewBridge.getInstalledApps();
    const app = apps.find((a) => a.id === appId);
    if (!app || app.isProtectedSystemApp) {
      return {
        ok: false,
        simulated: true,
        reason: 'Preview: unknown or protected application.',
        remainingLeftovers: [],
      };
    }
    return {
      ok: true,
      simulated: true,
      reason: dryRun
        ? `Dry run: would launch uninstaller for ${app.name}.`
        : `Preview: simulated Stage 1 uninstall for ${app.name}.`,
      remainingLeftovers: app.leftovers,
    };
  },
  async uninstallStage2(appId, leftoverIds) {
    const apps = await previewBridge.getInstalledApps();
    const app = apps.find((a) => a.id === appId);
    const chosen = (app?.leftovers ?? []).filter((l) => l.id && leftoverIds.includes(l.id));
    return {
      ok: true,
      simulated: true,
      freedBytes: chosen.reduce((s, l) => s + l.sizeBytes, 0),
      backupFiles: [],
      results: [],
    };
  },
  async setScheduledRoutine(cfg) {
    return {
      enabled: Boolean(cfg.enabled),
      cadence: 'weekly',
      approvedCategories: cfg.approvedCategories ?? ['temp', 'package_cache', 'shader_cache'],
    };
  },
  onTriggerScan() {
    return () => {};
  },
  onScanProgress() {
    return () => {};
  },
  onOffloadProgress() {
    return () => {};
  },
};

export function getMevoreBridge(): MevoreBridge {
  return window.mevoreApi ?? previewBridge;
}

export function formatShortAge(ageDays: number): string {
  const days = Math.max(0, Math.floor(ageDays));
  if (days < 1) return 'today';
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.max(1, Math.floor(days / 30.4))}mo`;
  return `${Math.floor(days / 365)}y`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}
