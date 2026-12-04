import { app, BrowserWindow, ipcMain, Menu, nativeImage, Notification, Tray } from 'electron';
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
  evaluateCandidatesWithAgent,
  FreeSpaceWatcher,
  getDefaultWindowsEnv,
  listWindowsDrives,
  listWindowsInstalledApps,
  readJournalEntries,
  restoreFromRecycleBin,
  revealInExplorer,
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
  type ScheduledRoutineConfig,
  type TrustedDeleteRequest,
} from '@mevore/core';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const IS_DEMO_MODE = process.argv.includes('--demo');
const demoSession = IS_DEMO_MODE ? createDemoSessionState() : null;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let watcher: FreeSpaceWatcher | null = null;
let latestFreeGbText = 'Checking disk...';
const scanSession = new ScanSessionStore();
const verdictCache = new VerdictCache();
const uninstallSession = new UninstallSessionStore();
const routineTimer = new ScheduledRoutineTimer();
let routineConfig: ScheduledRoutineConfig = {
  enabled: false,
  cadence: 'weekly',
  approvedCategories: ['temp', 'package_cache', 'shader_cache', 'thumbnails', 'crash_dumps'],
};
let currentDryRun = true;

function getJournalPath(): string {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'Mevore', 'logs', 'deletion-journal.jsonl');
}

function createTrayIcon() {
  // Minimal 16x16 PNG data URL (original cobalt diamond mark)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect width="32" height="32" rx="7" fill="#0F172A"/>
    <path d="M16 5 L26 16 L16 27 L6 16 Z" fill="#2563EB"/>
    <path d="M16 10 L21 16 L16 22 L11 16 Z" fill="#F8FAFC"/>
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
    backgroundColor: '#FFFFFF',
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
    mainWindow?.setBackgroundColor(theme === 'dark' ? '#000000' : '#FFFFFF');
  });
  ipcMain.handle('mevore:setThreshold', async (_event, thresholdGb: number) => {
    watcher?.setThresholdGb(thresholdGb);
  });
  ipcMain.handle('mevore:drives', async () => {
    if (demoSession) return demoSession.getDrives();
    return listWindowsDrives();
  });
  ipcMain.handle('mevore:setDrive', async (_event, drive: string) => {
    if (demoSession) return;
    watcher?.setDrive(drive);
    void watcher?.checkOnce();
  });

  ipcMain.handle('mevore:disk', async (_event, drive?: string) => {
    if (demoSession) return demoSession.getDiskSpace(drive);
    return defaultDiskSpaceProvider(drive || 'C:\\');
  });

  ipcMain.handle('mevore:scan', async (_event, agentConfig: AgentConfig, drive?: string) => {
    // Demo mode must never populate the real scanSession or read the disk.
    if (demoSession) return demoSession.getScan();
    const env = getDefaultWindowsEnv();
    const sysDrive = `${env.systemDrive.replace(/\\+$/, '')}\\`.toLowerCase();
    const targetDrive = (drive || sysDrive).toLowerCase();
    const targets =
      targetDrive === sysDrive
        ? buildDefaultWindowsTargets(env)
        : buildSecondaryDriveTargets(drive || targetDrive);
    const scanResult = scanTargets({
      targets,
      denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive },
    });
    const systemReports =
      targetDrive === sysDrive ? collectSystemStorageReports({ systemDrive: env.systemDrive }) : [];
    const bridge = new CliAgentBridge(agentConfig);
    const evaluated = await evaluateCandidatesWithAgent(scanResult.candidates, bridge, {
      concurrency: agentConfig.concurrency ?? 3,
      cache: verdictCache,
      providerKey: `${agentConfig.provider}:${agentConfig.customCommand ?? ''}`,
      batchMode: Boolean(agentConfig.batchMode),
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

  ipcMain.handle('mevore:dism', async (_event, dryRun: boolean) => {
    if (demoSession) return runDismComponentCleanup(true);
    return runElevatedDism({ dryRun: Boolean(dryRun), journalPath: getJournalPath() });
  });

  ipcMain.handle('mevore:telemetry', async () => {
    if (demoSession) return demoSession.getTelemetry();
    return collectWindowsTelemetry();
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

  ipcMain.handle('mevore:forceQuit', async (_event, pid: number, name: string) => {
    if (demoSession) return { ok: true, reason: `Demo mode: simulated quit of ${name} (PID ${pid}).` };
    return terminateUserProcess(pid, name);
  });

  ipcMain.handle('mevore:reveal', async (_event, targetPath: string, dryRun?: boolean) => {
    if (demoSession) return demoSession.simulateReveal(targetPath);
    return revealInExplorer(targetPath, { dryRun: Boolean(dryRun) });
  });

  ipcMain.handle(
    'mevore:restore',
    async (
      _event,
      req: { id: string; originalPath: string; sizeBytes: number; deletedAtIso?: string; dryRun?: boolean }
    ) => {
      if (demoSession) {
        return demoSession.simulateRestore(req.id, req.originalPath, req.sizeBytes);
      }
      return restoreFromRecycleBin({
        id: req.id,
        originalPath: req.originalPath,
        sizeBytes: req.sizeBytes,
        deletedAtIso: req.deletedAtIso,
        journalPath: getJournalPath(),
        dryRun: Boolean(req.dryRun),
      });
    }
  );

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
        ...cfg,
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
