import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgentConfig,
  AppLeftover,
  EvaluationProgress,
  InstalledApp,
  ScheduledRoutineConfig,
  TrustedDeleteRequest,
} from '@mevore/core';

contextBridge.exposeInMainWorld('mevoreApi', {
  isDemoMode: () => ipcRenderer.invoke('mevore:isDemo'),
  minimizeWindow: () => ipcRenderer.invoke('mevore:minimize'),
  closeWindow: () => ipcRenderer.invoke('mevore:close'),
  setTheme: (theme: 'light' | 'dark') => ipcRenderer.invoke('mevore:setTheme', theme),
  setThreshold: (thresholdGb: number) => ipcRenderer.invoke('mevore:setThreshold', thresholdGb),
  listDrives: () => ipcRenderer.invoke('mevore:drives'),
  setActiveDrive: (drive: string) => ipcRenderer.invoke('mevore:setDrive', drive),
  getDiskSpace: (drive?: string) => ipcRenderer.invoke('mevore:disk', drive),
  scan: (config: AgentConfig, drive?: string) => ipcRenderer.invoke('mevore:scan', config, drive),
  executeDelete: (req: Omit<TrustedDeleteRequest, 'journalPath'>) => ipcRenderer.invoke('mevore:delete', req),
  runDism: (dryRun: boolean) => ipcRenderer.invoke('mevore:dism', dryRun),
  getTelemetry: () => ipcRenderer.invoke('mevore:telemetry'),
  getInstalledApps: () => ipcRenderer.invoke('mevore:apps'),
  getJournal: () => ipcRenderer.invoke('mevore:journal'),
  forceQuitProcess: (pid: number, name: string) => ipcRenderer.invoke('mevore:forceQuit', pid, name),
  revealInExplorer: (targetPath: string, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:reveal', targetPath, dryRun),
  restoreItem: (req: {
    id: string;
    originalPath: string;
    sizeBytes: number;
    deletedAtIso?: string;
    dryRun?: boolean;
  }) => ipcRenderer.invoke('mevore:restore', req),
  getLaunchAtSignIn: () => ipcRenderer.invoke('mevore:getLaunchAtSignIn'),
  setLaunchAtSignIn: (enabled: boolean) => ipcRenderer.invoke('mevore:setLaunchAtSignIn', enabled),
  checkUpdates: () => ipcRenderer.invoke('mevore:checkUpdates'),
  uninstallStage1: (app: InstalledApp, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:uninstallStage1', app, dryRun),
  uninstallStage2: (app: InstalledApp, leftovers: AppLeftover[], dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:uninstallStage2', app, leftovers, dryRun),
  setScheduledRoutine: (cfg: Partial<ScheduledRoutineConfig>, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:setScheduledRoutine', cfg, dryRun),
  onTriggerScan: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('mevore:trigger-scan', listener);
    return () => ipcRenderer.off('mevore:trigger-scan', listener);
  },
  onScanProgress: (cb: (progress: EvaluationProgress) => void) => {
    const listener = (_event: unknown, progress: EvaluationProgress) => cb(progress);
    ipcRenderer.on('mevore:scan-progress', listener);
    return () => ipcRenderer.off('mevore:scan-progress', listener);
  },
});
