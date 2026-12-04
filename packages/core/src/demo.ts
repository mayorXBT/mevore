import type { WindowsDriveInfo } from './drives.js';
import type {
  DeleteMode,
  DeleteSummary,
  DiskSpaceSnapshot,
  InstalledApp,
  JournalEntry,
  ScanCandidate,
  ScanResult,
  SystemTelemetry,
} from './types.js';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/**
 * Deterministic synthetic Windows disk for `--demo` mode.
 * Reads and deletes NOTHING on disk; safe for screenshots, demos, and first-run trials.
 */
export function createDemoDiskSnapshot(): DiskSpaceSnapshot {
  return {
    drive: 'C:\\ (Demo)',
    totalBytes: 512 * GB,
    freeBytes: 38.4 * GB,
    usedBytes: 473.6 * GB,
    checkedAtIso: new Date().toISOString(),
  };
}

export function createDemoScanResult(): ScanResult {
  const now = new Date().toISOString();
  const candidates: ScanCandidate[] = [
    {
      id: 'demo_dev_nm',
      path: '%USERPROFILE%\\Projects\\storefront',
      name: 'storefront',
      sizeBytes: 4.8 * GB,
      ageDays: 145,
      lastModifiedIso: '2026-07-10T10:00:00.000Z',
      lastUsedIso: '2026-07-10T10:00:00.000Z',
      lastUsedKind: 'changed',
      culprit: {
        relativePath: 'web/node_modules/',
        fullPath: '%USERPROFILE%\\Projects\\storefront\\web\\node_modules',
        sizeBytes: 3.9 * GB,
        sharePercent: 81,
        isFile: false,
        label: 'junk',
        reason: 'Rebuilds with npm / pnpm install · not touched in 4 months',
      },
      category: 'dev_artifacts',
      groupTitle: 'Old project build outputs (.vs, node_modules, target, dist)',
      defaultLevel: 'aggressive',
      requiresAdmin: false,
      reportOnly: false,
      dismOnly: false,
      verdict: {
        safe_to_delete: true,
        confidence: 0.92,
        reason: 'Rebuilds with npm / pnpm install · not touched in 4 months',
        regeneratable: true,
        label: 'junk',
      },
    },
    {
      id: 'demo_pkg_npm',
      path: '%USERPROFILE%\\AppData\\Local\\npm-cache',
      name: 'npm-cache',
      sizeBytes: 3.4 * GB,
      ageDays: 18,
      lastModifiedIso: '2026-11-14T10:00:00.000Z',
      lastUsedIso: '2026-11-14T10:00:00.000Z',
      lastUsedKind: 'changed',
      culprit: {
        relativePath: '_cacache/content-v2/',
        fullPath: '%USERPROFILE%\\AppData\\Local\\npm-cache\\_cacache\\content-v2',
        sizeBytes: 3.1 * GB,
        sharePercent: 91,
        isFile: false,
        label: 'junk',
        reason: 'Regeneratable package cache',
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
        reason: 'Regeneratable package cache · packages re-fetch automatically',
        regeneratable: true,
        label: 'junk',
      },
    },
    {
      id: 'demo_win_upd',
      path: 'C:\\Windows\\SoftwareDistribution\\Download',
      name: 'SoftwareDistribution\\Download',
      sizeBytes: 4.1 * GB,
      ageDays: 22,
      lastModifiedIso: '2026-11-10T08:00:00.000Z',
      lastUsedIso: '2026-11-10T08:00:00.000Z',
      lastUsedKind: 'changed',
      category: 'windows_update',
      groupTitle: 'Windows Update cache',
      defaultLevel: 'safe',
      requiresAdmin: true,
      reportOnly: false,
      dismOnly: false,
      verdict: {
        safe_to_delete: true,
        confidence: 0.91,
        reason: 'Windows Update cache · re-downloads automatically if needed',
        regeneratable: true,
        label: 'junk',
      },
    },
    {
      id: 'demo_dl_iso',
      path: '%USERPROFILE%\\Downloads\\WinSDK-2025-Installer.iso',
      name: 'WinSDK-2025-Installer.iso',
      sizeBytes: 3.2 * GB,
      ageDays: 192,
      lastModifiedIso: '2026-05-24T10:00:00.000Z',
      lastUsedIso: '2026-05-24T10:00:00.000Z',
      lastUsedKind: 'opened',
      category: 'old_downloads',
      groupTitle: 'Old Downloads',
      defaultLevel: 'balanced',
      requiresAdmin: false,
      reportOnly: false,
      dismOnly: false,
      verdict: {
        safe_to_delete: true,
        confidence: 0.85,
        reason: 'Installer (.iso) · not needed once installed · not opened in 6 months',
        regeneratable: false,
        label: 'junk',
      },
    },
    {
      id: 'demo_dl_rec',
      path: '%USERPROFILE%\\Downloads\\Screen Recording 2026-09-12.mp4',
      name: 'Screen Recording 2026-09-12.mp4',
      sizeBytes: 1.4 * GB,
      ageDays: 81,
      lastModifiedIso: '2026-09-12T10:00:00.000Z',
      lastUsedIso: '2026-09-12T10:00:00.000Z',
      lastUsedKind: 'opened',
      category: 'old_downloads',
      groupTitle: 'Old Downloads',
      defaultLevel: 'balanced',
      requiresAdmin: false,
      reportOnly: false,
      dismOnly: false,
      verdict: {
        safe_to_delete: true,
        confidence: 0.74,
        reason: 'Screen recording from 2 months ago',
        regeneratable: false,
        label: 'unused',
      },
    },
    {
      id: 'demo_docker_vhdx',
      path: '%USERPROFILE%\\AppData\\Local\\Docker\\wsl\\disk\\docker_data.vhdx',
      name: 'docker_data.vhdx',
      sizeBytes: 26.8 * GB,
      ageDays: 2,
      lastModifiedIso: '2026-11-30T10:00:00.000Z',
      lastUsedIso: '2026-11-30T10:00:00.000Z',
      lastUsedKind: 'changed',
      category: 'virtual_disks',
      groupTitle: 'Docker & WSL virtual disks (report only)',
      defaultLevel: 'manual',
      requiresAdmin: false,
      reportOnly: true,
      dismOnly: false,
      lockReason: 'Report-only virtual disk (Docker/WSL). Shrink via docker system prune.',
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
      id: 'demo_winsxs',
      path: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
      name: 'WinSxS Component Store (DISM)',
      sizeBytes: 0,
      ageDays: 0,
      lastModifiedIso: now,
      lastUsedIso: now,
      lastUsedKind: 'changed',
      category: 'winsxs',
      groupTitle: 'Windows Component Store (WinSxS via DISM only)',
      defaultLevel: 'manual',
      requiresAdmin: true,
      reportOnly: false,
      dismOnly: true,
      lockReason: 'Windows component store · shrink safely with DISM.',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: 'Windows component store · shrink safely with DISM',
        regeneratable: false,
        label: 'system',
        systemCommand: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
      },
    },
  ];

  return {
    scannedAtIso: now,
    candidates,
    skippedDenylisted: [
      { path: '%USERPROFILE%\\Documents', reason: 'User personal folder (documents) is permanently protected.' },
    ],
    errors: [],
    totalReclaimableBytes: candidates
      .filter((c) => !c.reportOnly && !c.dismOnly)
      .reduce((acc, c) => acc + c.sizeBytes, 0),
  };
}

export function createDemoTelemetry(): SystemTelemetry {
  return {
    cpuPercent: 19,
    memoryPercent: 64,
    memoryUsedGb: 20.5,
    memoryTotalGb: 32.0,
    gpuPercent: 11,
    checkedAtIso: new Date().toISOString(),
    processes: [
      {
        pid: 10420,
        name: 'node.exe',
        memoryMb: 1620,
        cpuPercent: 0,
        gpuPercent: 0,
        isSystem: false,
        safeToQuit: true,
        quitReason: 'Idle process holding 1620 MB RAM; likely safe to quit if unused.',
      },
      {
        pid: 8820,
        name: 'msedge.exe',
        memoryMb: 2150,
        cpuPercent: 6,
        gpuPercent: 4,
        isSystem: false,
        safeToQuit: false,
        quitReason: 'Active user application; save your work before quitting.',
      },
      {
        pid: 904,
        name: 'dwm.exe',
        memoryMb: 380,
        cpuPercent: 2,
        gpuPercent: 7,
        isSystem: true,
        safeToQuit: false,
        quitReason: 'Core Windows process; protected from quitting.',
      },
    ],
  };
}

export function createDemoInstalledApps(): InstalledApp[] {
  return [
    {
      id: 'demo_app_blender',
      name: 'Blender 3.6 LTS',
      publisher: 'Blender Foundation',
      version: '3.6.5',
      installLocation: 'C:\\Program Files\\Blender Foundation\\Blender 3.6',
      uninstallString: 'msiexec /x {DEMO-GUID}',
      estimatedSizeBytes: 1.1 * GB,
      lastUsedIso: '2026-02-14T10:00:00.000Z',
      daysSinceUsed: 291,
      isProtectedSystemApp: false,
      leftovers: [
        {
          id: 'demo_lo_blender_appdata',
          kind: 'appdata',
          location: '%USERPROFILE%\\AppData\\Roaming\\Blender Foundation\\Blender\\3.6',
          sizeBytes: 340 * MB,
          safePreviewNote: 'AppData folder matching "Blender 3.6 LTS" (demo preview).',
        },
        {
          id: 'demo_lo_blender_reg',
          kind: 'registry',
          location: 'HKCU\\Software\\Blender Foundation',
          sizeBytes: 0,
          safePreviewNote: 'User registry key preview (demo preview).',
        },
      ],
    },
    {
      id: 'demo_app_vcredist',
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
}

export function createDemoDrives(): WindowsDriveInfo[] {
  return [
    {
      drive: 'C:\\',
      label: 'Local Disk (Demo)',
      kind: 'fixed',
      totalBytes: 512 * GB,
      freeBytes: 38.4 * GB,
      usedBytes: 473.6 * GB,
      isSystemDrive: true,
    },
    {
      drive: 'D:\\',
      label: 'Games & Projects (Demo)',
      kind: 'fixed',
      totalBytes: 1024 * GB,
      freeBytes: 214.0 * GB,
      usedBytes: 810.0 * GB,
      isSystemDrive: false,
    },
  ];
}

export function createDemoSessionState() {
  const scan = createDemoScanResult();
  const drives = createDemoDrives();
  const demoApps = createDemoInstalledApps();
  const journal: JournalEntry[] = [];
  return {
    getDrives: () => drives,
    getDiskSpace: (drive = 'C:\\') => {
      const match = drives.find((d) => d.drive.toLowerCase() === drive.toLowerCase()) ?? drives[0];
      return {
        drive: `${match.drive} (Demo)`,
        totalBytes: match.totalBytes,
        freeBytes: match.freeBytes,
        usedBytes: match.usedBytes,
        checkedAtIso: new Date().toISOString(),
      };
    },
    getScan: () => scan,
    getTelemetry: () => createDemoTelemetry(),
    getApps: () => demoApps,
    getJournal: () => ({ journalPath: '<demo-memory-only>', entries: [...journal] }),
    simulateDelete(confirmedIds: string[], mode: DeleteMode = 'recycle_bin'): DeleteSummary {
      const chosen = scan.candidates.filter(
        (c) => confirmedIds.includes(c.id) && !c.reportOnly && !c.dismOnly
      );
      const results = chosen.map((c) => ({
        id: c.id,
        path: c.path,
        sizeBytes: c.sizeBytes,
        status: 'dry_run' as const,
        mode,
        reason: 'Demo mode: simulated cleanup (zero disk I/O).',
      }));
      for (const r of results) {
        journal.unshift({
          entryId: `demo_jr_${r.id}_${Date.now()}`,
          timestampIso: new Date().toISOString(),
          dryRun: true,
          mode,
          id: r.id,
          path: r.path,
          sizeBytes: r.sizeBytes,
          status: r.status,
          reason: r.reason,
        });
      }
      return {
        dryRun: true,
        mode,
        freedBytes: results.reduce((s, r) => s + r.sizeBytes, 0),
        results,
        journalPath: '<demo-memory-only>',
      };
    },
    simulateReveal(targetIdOrPath: string) {
      const candidate = scan.candidates.find((c) => c.id === targetIdOrPath);
      const label = candidate ? candidate.path : targetIdOrPath;
      return {
        ok: true,
        simulated: true,
        reason: `Demo mode: would reveal ${label} in File Explorer.`,
      };
    },
    simulateRestore(id: string, originalPath?: string, sizeBytes?: number) {
      const entry = journal.find((e) => e.entryId === id || e.id === id);
      const resolvedPath = entry?.path ?? originalPath ?? '<demo-item>';
      const resolvedSize = entry?.sizeBytes ?? sizeBytes ?? 0;
      const reason = `Demo mode: simulated restore of ${resolvedPath}.`;
      journal.unshift({
        entryId: `demo_jr_rest_${id}_${Date.now()}`,
        timestampIso: new Date().toISOString(),
        dryRun: true,
        mode: 'recycle_bin',
        id: entry?.id ?? id,
        path: resolvedPath,
        sizeBytes: resolvedSize,
        status: 'restored',
        reason,
      });
      return { ok: true, simulated: true, reason };
    },
    simulateUninstallStage1(appId: string) {
      const app = demoApps.find((a) => a.id === appId);
      if (!app || app.isProtectedSystemApp) {
        return {
          ok: false,
          simulated: true,
          reason: 'Demo mode: unknown or protected application.',
          remainingLeftovers: [],
        };
      }
      return {
        ok: true,
        simulated: true,
        reason: `Demo mode: simulated Stage 1 uninstall for ${app.name}.`,
        remainingLeftovers: app.leftovers,
      };
    },
    simulateUninstallStage2(appId: string, leftoverIds: string[]) {
      const app = demoApps.find((a) => a.id === appId);
      if (!app) {
        return { ok: false, simulated: true, freedBytes: 0, backupFiles: [], results: [] };
      }
      const chosen = app.leftovers.filter((l) => l.id && leftoverIds.includes(l.id));
      const freedBytes = chosen.reduce((s, l) => s + l.sizeBytes, 0);
      return { ok: true, simulated: true, freedBytes, backupFiles: [], results: [] };
    },
  };
}
