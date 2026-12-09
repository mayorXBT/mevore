import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, Tray } from 'electron';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDefaultWindowsTargets,
  buildSecondaryDriveTargets,
  checkForMevoreUpdate,
  CliAgentBridge,
  collectSystemStorageReports,
  collectWindowsTelemetry,
  createDemoSessionState,
  defaultDiskSpaceProvider,
  DriveRegistry,
  evaluateCandidatesWithAgent,
  filterRoutineEligibleCategories,
  FreeSpaceWatcher,
  getDefaultWindowsEnv,
  listExternalArchiveDrives,
  listWindowsDrives,
  listWindowsInstalledApps,
  MainSettingsStore,
  ProcessRegistry,
  readJournalEntries,
  RECYCLE_BIN_ORIGINALS_NOTICE,
  restoreFromArchiveManifest,
  restoreFromJournalById,
  revealById,
  runDismComponentCleanup,
  runElevatedDism,
  runScheduledRoutineOnce,
  ScanSessionStore,
  scanTargets,
  ScheduledRoutineTimer,
  terminateUserProcess,
  UninstallSessionStore,
  VerdictCache,
  type AgentConfig,
  type OffloadProgress,
  type ScheduledRoutineConfig,
  type TrustedDeleteRequest,
  type TrustedOffloadRequest,
  type WindowsDriveInfo,
} from '@mevore/core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IS_DEMO_MODE = process.argv.includes('--demo');
const demoSession = IS_DEMO_MODE ? createDemoSessionState() : null;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let watcher: FreeSpaceWatcher | null = null;
let latestFreeGbText = 'Checking disk...';
function getMevoreDataDir(): string {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Mevore');
}

function getJournalPath(): string {
  return path.join(getMevoreDataDir(), 'logs', 'deletion-journal.jsonl');
}

const scanSession = new ScanSessionStore();
const verdictCache = new VerdictCache();
const uninstallSession = new UninstallSessionStore();
const mainSettings = new MainSettingsStore({
  storagePath: path.join(getMevoreDataDir(), 'settings.json'),
});
const driveRegistry = new DriveRegistry(`${(process.env.SystemDrive || 'C:').replace(/\\+$/, '')}\\`);
const processRegistry = new ProcessRegistry();
const routineTimer = new ScheduledRoutineTimer();
let lastExternalDrives: WindowsDriveInfo[] = [];
let activeOffloadController: AbortController | null = null;
let routineConfig: ScheduledRoutineConfig = {
  enabled: false,
  cadence: 'weekly',
  approvedCategories: ['temp', 'package_cache', 'shader_cache', 'thumbnails', 'crash_dumps'],
};
let currentDryRun = true;

function createTrayIcon() {
  // Original 2:1 isometric cube mark (vermilion top, slate-ink sides)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <polygon points="16,4 27,10 16,16 5,10" fill="#E0522D" stroke="#1A202C" stroke-width="1.5" stroke-linejoin="round"/>
    <polygon points="5,10 16,16 16,28 5,22" fill="#D4E0E7" stroke="#1A202C" stroke-width="1.5" stroke-linejoin="round"/>
    <polygon points="27,10 16,16 16,28 27,22" fill="#9BB1BF" stroke="#1A202C" stroke-width="1.5" stroke-linejoin="round"/>
  </svg>`;
  return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`);
}

function updateTrayMenu() {
  if (!tray) return;
  const menu = Menu.buildFromTemplate([
    { label: `Mevore — ${latestFreeGbText}`, enabled: false },
    { type: 'separator' },
    {
      label: 'Open Mevore',
      click: () => {
        if (!mainWindow) createWindow();
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: 'Scan now (Read-only)',
      click: () => {
        if (!mainWindow) createWindow();
        mainWindow?.show();
        mainWindow?.webContents.send('mevore:trigger-scan');
      },
    },
    { type: 'separator' },
    { label: 'Quit Mevore', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip(`Mevore (${latestFreeGbText})`);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 452,
    height: 740,
    minWidth: 400,
    minHeight: 580,
    backgroundColor: '#F6F3EC',
    title: 'Mevore',
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc() {
  ipcMain.handle('mevore:isDemo', async () => IS_DEMO_MODE);
  ipcMain.handle('mevore:minimize', async () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('mevore:close', async () => {
    mainWindow?.hide();
  });
  ipcMain.handle('mevore:setTheme', async (_event, theme: 'light' | 'dark') => {
    mainWindow?.setBackgroundColor(theme === 'dark' ? '#14171E' : '#F6F3EC');
  });
  ipcMain.handle('mevore:setThreshold', async (_event, thresholdGb: number) => {
    watcher?.setThresholdGb(thresholdGb);
  });
  ipcMain.handle('mevore:drives', async () => {
    if (demoSession) return demoSession.getDrives();
    const detected = await listWindowsDrives();
    driveRegistry.recordDrives(detected);
    lastExternalDrives = detected.filter(
      (d) => !d.isSystemDrive && (d.isExternal === true || d.kind === 'removable')
    );
    return detected;
  });
  ipcMain.handle('mevore:externalDrives', async () => {
    if (demoSession) {
      return [
        {
          drive: 'E:\\',
          label: 'External SSD (Demo)',
          kind: 'removable' as const,
          totalBytes: 1000 * 1024 ** 3,
          freeBytes: 612 * 1024 ** 3,
          usedBytes: 388 * 1024 ** 3,
          isSystemDrive: false,
          fileSystem: 'exFAT',
          volumeSerial: 'DEMO-E001',
          isExternal: true,
        },
      ];
    }
    lastExternalDrives = await listExternalArchiveDrives();
    return lastExternalDrives;
  });
  ipcMain.handle('mevore:setDrive', async (_event, drive: string) => {
    if (demoSession) return { ok: true };
    const validated = driveRegistry.validateDrive(drive, getJournalPath());
    if (!validated.ok) return { ok: false, reason: validated.reason };
    watcher?.setDrive(validated.drive);
    void watcher?.checkOnce();
    return { ok: true, drive: validated.drive };
  });

  ipcMain.handle('mevore:disk', async (_event, drive?: string) => {
    if (demoSession) return demoSession.getDiskSpace(drive);
    const validated = driveRegistry.validateDrive(drive, getJournalPath());
    return defaultDiskSpaceProvider(validated.drive);
  });

  ipcMain.handle('mevore:setCustomAgentCommand', async (_event, command?: string) => {
    if (demoSession) return { ok: true, reason: 'Demo mode: custom command ignored.' };
    if (command === undefined || command === '') {
      return mainSettings.clearCustomAgentCommand(getJournalPath());
    }
    return mainSettings.setCustomAgentCommandConfirmed(command, {
      journalPath: getJournalPath(),
      confirmFn: async (validatedCommand) => {
        const opts = {
          type: 'warning' as const,
          buttons: ['Cancel', 'Allow'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
          title: 'Allow custom command?',
          message: 'Allow Mevore to run this custom command during scans?',
          detail: validatedCommand,
        };
        const result = mainWindow
          ? await dialog.showMessageBox(mainWindow, opts)
          : await dialog.showMessageBox(opts);
        return result.response === 1;
      },
    });
  });

  ipcMain.handle('mevore:scan', async (_event, agentConfig: Partial<AgentConfig>, drive?: string) => {
    // Demo mode must never populate the real scanSession or read the disk.
    if (demoSession) return demoSession.getScan();
    const env = getDefaultWindowsEnv();
    const journalPath = getJournalPath();
    const driveCheck = driveRegistry.validateDrive(drive, journalPath);
    if (!driveCheck.ok) {
      return {
        scannedAtIso: new Date().toISOString(),
        candidates: [],
        skippedDenylisted: [],
        errors: [{ path: String(drive ?? ''), message: driveCheck.reason || 'Invalid drive.' }],
        totalReclaimableBytes: 0,
      };
    }
    const sysDrive = `${env.systemDrive.replace(/\\+$/, '')}\\`.toLowerCase();
    const targetDrive = driveCheck.drive.toLowerCase();
    const targets =
      targetDrive === sysDrive
        ? buildDefaultWindowsTargets(env)
        : buildSecondaryDriveTargets(driveCheck.drive);
    const scanResult = scanTargets({
      targets,
      denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive },
    });
    const systemReports =
      targetDrive === sysDrive ? collectSystemStorageReports({ systemDrive: env.systemDrive }) : [];
    // Trust boundary: strip any renderer-supplied customCommand; use only mainSettings.
    const safeConfig = mainSettings.resolveAgentConfigForScan(agentConfig, journalPath);
    const bridge = new CliAgentBridge(safeConfig);
    const evaluated = await evaluateCandidatesWithAgent(scanResult.candidates, bridge, {
      concurrency: safeConfig.concurrency ?? 3,
      cache: verdictCache,
      providerKey: `${safeConfig.provider}:${safeConfig.customCommand ?? ''}`,
      batchMode: Boolean(safeConfig.batchMode),
      onProgress: (progress) => {
        mainWindow?.webContents.send('mevore:scan-progress', progress);
      },
    });
    const combined = [...evaluated, ...systemReports];
    scanSession.recordScan(combined);
    return {
      ...scanResult,
      candidates: combined,
    };
  });

  ipcMain.handle('mevore:delete', async (_event, req: Omit<TrustedDeleteRequest, 'journalPath'>) => {
    const confirmedIds = Array.isArray(req?.confirmedIds)
      ? req.confirmedIds.filter((id): id is string => typeof id === 'string')
      : [];
    // Demo mode never reaches the real deleter or scanSession.
    if (demoSession) {
      return demoSession.simulateDelete(confirmedIds, req?.mode);
    }
    const env = getDefaultWindowsEnv();
    // Trust boundary: accept ONLY confirmedIds and mode flags; paths are resolved solely from main-process scanSession.
    return scanSession.executeConfirmedDelete(
      {
        confirmedIds,
        mode: req?.mode,
        allowPermanentDelete: req?.allowPermanentDelete,
        dryRun: req?.dryRun,
        journalPath: getJournalPath(),
      },
      { denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive } }
    );
  });

  ipcMain.handle('mevore:offload', async (_event, req: Omit<TrustedOffloadRequest, 'journalPath'>) => {
    const confirmedIds = Array.isArray(req?.confirmedIds)
      ? req.confirmedIds.filter((id): id is string => typeof id === 'string')
      : [];
    const targetDrive = typeof req?.targetDrive === 'string' ? req.targetDrive : '';
    const removeOriginalsMode = req?.removeOriginalsMode === 'recycle_bin' ? 'recycle_bin' : 'permanent';
    if (demoSession) {
      const recycleBinNotice =
        removeOriginalsMode === 'recycle_bin' ? RECYCLE_BIN_ORIGINALS_NOTICE : null;
      return {
        dryRun: true,
        removeOriginalsMode,
        recycleBinNotice,
        targetDrive: targetDrive || 'E:\\',
        volumeSerial: 'DEMO-E001',
        volumeLabel: 'External SSD (Demo)',
        manifestPath: 'E:\\Mevore-Archive\\demo\\batch-manifest.json',
        archivedBytes: 0,
        freedOnSourceBytes: 0,
        results: confirmedIds.map((id) => ({
          id,
          sourcePath: id,
          archivePath: `E:\\Mevore-Archive\\demo\\${id}`,
          manifestPath: 'E:\\Mevore-Archive\\demo\\batch-manifest.json',
          sizeBytes: 0,
          freedOnSourceBytes: 0,
          fileCount: 1,
          status: 'dry_run' as const,
          removeOriginalsMode,
          reason: 'Demo mode: simulated external-drive offload.',
        })),
        journalPath: getJournalPath(),
      };
    }

    if (lastExternalDrives.length === 0) {
      lastExternalDrives = await listExternalArchiveDrives();
    }
    const env = getDefaultWindowsEnv();
    const controller = new AbortController();
    activeOffloadController = controller;
    try {
      return await scanSession.executeConfirmedOffload(
        {
          confirmedIds,
          targetDrive,
          removeOriginalsMode,
          dryRun: Boolean(req?.dryRun),
          demo: false,
          journalPath: getJournalPath(),
        },
        lastExternalDrives,
        {
          signal: controller.signal,
          denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive },
          onProgress: (progress: OffloadProgress) => {
            mainWindow?.webContents.send('mevore:offload-progress', progress);
          },
        }
      );
    } finally {
      if (activeOffloadController === controller) {
        activeOffloadController = null;
      }
    }
  });

  ipcMain.handle('mevore:cancelOffload', async () => {
    activeOffloadController?.abort();
    return { ok: true };
  });

  ipcMain.handle('mevore:restoreArchive', async (_event, journalEntryId: string, dryRun?: boolean) => {
    const safeEntryId = typeof journalEntryId === 'string' ? journalEntryId : '';
    if (demoSession) {
      return {
        ok: true,
        simulated: true,
        entryId: safeEntryId,
        restoredPath: 'Demo',
        fileCount: 1,
        restoredBytes: 0,
        reason: 'Demo mode: simulated bring-back from external archive.',
      };
    }
    const journalPath = getJournalPath();
    const entries = readJournalEntries(journalPath);
    const entry = entries.find(
      (e) => e.entryId === safeEntryId || (!e.entryId && e.id === safeEntryId)
    );
    if (!entry || entry.status !== 'archived' || !entry.manifestPath) {
      return {
        ok: false,
        simulated: false,
        entryId: safeEntryId,
        restoredPath: '',
        fileCount: 0,
        restoredBytes: 0,
        reason: 'Refused: journal entry is not an archived external-drive item.',
      };
    }
    return restoreFromArchiveManifest(entry.manifestPath, entry.id, {
      dryRun: Boolean(dryRun),
      journalPath,
    });
  });

  ipcMain.handle('mevore:dism', async (_event, dryRun: boolean) => {
    if (demoSession) return runDismComponentCleanup(true);
    return runElevatedDism({ dryRun: Boolean(dryRun), journalPath: getJournalPath() });
  });

  ipcMain.handle('mevore:telemetry', async () => {
    if (demoSession) return demoSession.getTelemetry();
    const snapshot = await collectWindowsTelemetry();
    processRegistry.recordProcesses(snapshot.processes);
    return snapshot;
  });

  ipcMain.handle('mevore:apps', async () => {
    if (demoSession) return demoSession.getApps();
    const env = getDefaultWindowsEnv();
    const installed = await listWindowsInstalledApps({
      appData: env.appData,
      localAppData: env.localAppData,
    });
    uninstallSession.recordApps(installed);
    return installed;
  });

  ipcMain.handle('mevore:journal', async () => {
    if (demoSession) return demoSession.getJournal();
    return {
      journalPath: getJournalPath(),
      entries: readJournalEntries(getJournalPath())
        .slice(-100)
        .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso)),
    };
  });

  ipcMain.handle('mevore:forceQuit', async (_event, pid: number) => {
    const safePid = typeof pid === 'number' ? pid : -1;
    if (demoSession) return { ok: true, reason: `Demo mode: simulated quit of PID ${safePid}.` };
    // Trust boundary: resolve PID and system-process status solely from main-process processRegistry.
    const check = processRegistry.resolveQuitTarget(safePid, getJournalPath());
    if (!check.ok || !check.process) {
      return { ok: false, reason: check.reason || 'Refused: unknown or protected process.' };
    }
    return terminateUserProcess(check.process.pid, check.process.name);
  });

  ipcMain.handle('mevore:reveal', async (_event, targetId: string, dryRun?: boolean) => {
    const safeId = typeof targetId === 'string' ? targetId : '';
    if (demoSession) return demoSession.simulateReveal(safeId);
    // Trust boundary: accept ONLY targetId; resolve and validate path solely in main.
    return revealById({
      targetId: safeId,
      scanSession,
      journalPath: getJournalPath(),
      driveRegistry,
      dryRun: Boolean(dryRun),
    });
  });

  ipcMain.handle('mevore:restore', async (_event, journalEntryId: string, dryRun?: boolean) => {
    const safeEntryId = typeof journalEntryId === 'string' ? journalEntryId : '';
    if (demoSession) {
      return demoSession.simulateRestore(safeEntryId);
    }
    // Trust boundary: accept ONLY journalEntryId; resolve Recycle Bin entry solely from main journal.
    return restoreFromJournalById({
      journalEntryId: safeEntryId,
      journalPath: getJournalPath(),
      dryRun: Boolean(dryRun),
    });
  });

  ipcMain.handle('mevore:getLaunchAtSignIn', async () => {
    if (demoSession) return false;
    return Boolean(app.getLoginItemSettings().openAtLogin);
  });

  ipcMain.handle('mevore:setLaunchAtSignIn', async (_event, enabled: boolean) => {
    if (demoSession) return false;
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled) });
    return Boolean(app.getLoginItemSettings().openAtLogin);
  });

  ipcMain.handle('mevore:checkUpdates', async () => {
    return checkForMevoreUpdate({
      currentVersion: app.getVersion() || '0.1.0',
      demo: Boolean(demoSession),
    });
  });

  ipcMain.handle('mevore:uninstallStage1', async (_event, appId: string, dryRun?: boolean) => {
    const safeAppId = typeof appId === 'string' ? appId : '';
    if (demoSession) {
      return demoSession.simulateUninstallStage1(safeAppId);
    }
    const env = getDefaultWindowsEnv();
    // Trust boundary: accept ONLY appId; uninstall command is resolved solely from main-process uninstallSession.
    return uninstallSession.executeStage1(
      {
        appId: safeAppId,
        appData: env.appData,
        localAppData: env.localAppData,
        journalPath: getJournalPath(),
        dryRun: Boolean(dryRun),
      },
      { denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive } }
    );
  });

  ipcMain.handle(
    'mevore:uninstallStage2',
    async (_event, appId: string, leftoverIds: string[], dryRun?: boolean) => {
      const safeAppId = typeof appId === 'string' ? appId : '';
      const safeLeftoverIds = Array.isArray(leftoverIds)
        ? leftoverIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (demoSession) {
        return demoSession.simulateUninstallStage2(safeAppId, safeLeftoverIds);
      }
      const env = getDefaultWindowsEnv();
      const backupDir = path.join(env.localAppData, 'Mevore', 'backups');
      // Trust boundary: accept ONLY appId and leftoverIds; folder paths and HKCU keys come solely from uninstallSession.
      return uninstallSession.executeStage2(
        {
          appId: safeAppId,
          leftoverIds: safeLeftoverIds,
          backupDir,
          journalPath: getJournalPath(),
          dryRun: Boolean(dryRun),
        },
        { denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive } }
      );
    }
  );

  ipcMain.handle(
    'mevore:setScheduledRoutine',
    async (_event, cfg: Partial<ScheduledRoutineConfig>, dryRunFlag?: boolean) => {
      if (typeof dryRunFlag === 'boolean') currentDryRun = dryRunFlag;
      routineConfig = {
        ...routineConfig,
        enabled: Boolean(cfg?.enabled ?? routineConfig.enabled),
        approvedCategories: Array.isArray(cfg?.approvedCategories)
          ? filterRoutineEligibleCategories(cfg.approvedCategories)
          : routineConfig.approvedCategories,
        cadence: 'weekly',
      };
      routineTimer.stop();
      if (routineConfig.enabled && !demoSession && !currentDryRun) {
        routineTimer.start(async () => {
          const env = getDefaultWindowsEnv();
          await runScheduledRoutineOnce(
            {
              config: routineConfig,
              dryRun: currentDryRun,
              demo: Boolean(demoSession),
              journalPath: getJournalPath(),
              targets: buildDefaultWindowsTargets(env),
            },
            {
              denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive },
              onSummary: (summary) => {
                if (summary.freedBytes > 0 && Notification.isSupported()) {
                  const freedMb = (summary.freedBytes / 1024 ** 2).toFixed(1);
                  new Notification({
                    title: 'Mevore: Weekly safe cleanup finished',
                    body: `Moved ${freedMb} MB of safe caches to the Recycle Bin.`,
                  }).show();
                }
              },
            }
          );
        });
      }
      return routineConfig;
    }
  );
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();

  tray = new Tray(createTrayIcon());
  tray.on('click', () => {
    if (!mainWindow) createWindow();
    mainWindow?.show();
    mainWindow?.focus();
  });
  updateTrayMenu();

  if (demoSession) {
    const snap = demoSession.getDiskSpace();
    latestFreeGbText = `${(snap.freeBytes / 1024 ** 3).toFixed(1)} GB free (Demo)`;
    updateTrayMenu();
    return;
  }

  watcher = new FreeSpaceWatcher({
    drive: 'C:\\',
    thresholdGb: 40,
    pollIntervalMs: 60_000,
    onUpdate: (snap) => {
      const freeGb = (snap.freeBytes / 1024 ** 3).toFixed(1);
      latestFreeGbText = `${freeGb} GB free on C:`;
      updateTrayMenu();
      mainWindow?.webContents.send('mevore:disk-update', snap);
    },
    onLowSpace: (snap) => {
      const freeGb = (snap.freeBytes / 1024 ** 3).toFixed(1);
      if (Notification.isSupported()) {
        new Notification({
          title: 'Mevore: Low disk space on C:',
          body: `${freeGb} GB free. Open Mevore to review safe cleanup candidates.`,
        }).show();
      }
    },
  });
  watcher.start();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    watcher?.stop();
    routineTimer.stop();
    app.quit();
  }
});
