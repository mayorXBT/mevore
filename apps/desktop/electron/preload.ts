import { contextBridge, ipcRenderer } from 'electron';
import type {
  AgentConfig,
  EvaluationProgress,
  OffloadProgress,
  ScheduledRoutineConfig,
  TrustedDeleteRequest,
  TrustedOffloadRequest,
} from '@mevore/core';

contextBridge.exposeInMainWorld('mevoreApi', {
  isDemoMode: () => ipcRenderer.invoke('mevore:isDemo'),
  minimizeWindow: () => ipcRenderer.invoke('mevore:minimize'),
  closeWindow: () => ipcRenderer.invoke('mevore:close'),
  setTheme: (theme: 'light' | 'dark') => ipcRenderer.invoke('mevore:setTheme', theme),
  setThreshold: (thresholdGb: number) => ipcRenderer.invoke('mevore:setThreshold', thresholdGb),
  listDrives: () => ipcRenderer.invoke('mevore:drives'),
  listExternalDrives: () => ipcRenderer.invoke('mevore:externalDrives'),
  setActiveDrive: (drive: string) => ipcRenderer.invoke('mevore:setDrive', drive),
  getDiskSpace: (drive?: string) => ipcRenderer.invoke('mevore:disk', drive),
  scan: (config: AgentConfig, drive?: string) => ipcRenderer.invoke('mevore:scan', config, drive),
  executeDelete: (req: Omit<TrustedDeleteRequest, 'journalPath'>) => ipcRenderer.invoke('mevore:delete', req),
  executeOffload: (req: Omit<TrustedOffloadRequest, 'journalPath'>) => ipcRenderer.invoke('mevore:offload', req),
  cancelOffload: () => ipcRenderer.invoke('mevore:cancelOffload'),
  restoreArchiveItem: (journalEntryId: string, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:restoreArchive', journalEntryId, dryRun),
  runDism: (dryRun: boolean) => ipcRenderer.invoke('mevore:dism', dryRun),
  getTelemetry: () => ipcRenderer.invoke('mevore:telemetry'),
  getInstalledApps: () => ipcRenderer.invoke('mevore:apps'),
  getJournal: () => ipcRenderer.invoke('mevore:journal'),
  forceQuitProcess: (pid: number) => ipcRenderer.invoke('mevore:forceQuit', pid),
  revealInExplorer: (targetId: string, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:reveal', targetId, dryRun),
  restoreItem: (journalEntryId: string, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:restore', journalEntryId, dryRun),
  setCustomAgentCommand: (command?: string) =>
    ipcRenderer.invoke('mevore:setCustomAgentCommand', command),
  getLaunchAtSignIn: () => ipcRenderer.invoke('mevore:getLaunchAtSignIn'),
  setLaunchAtSignIn: (enabled: boolean) => ipcRenderer.invoke('mevore:setLaunchAtSignIn', enabled),
  checkUpdates: () => ipcRenderer.invoke('mevore:checkUpdates'),
  uninstallStage1: (appId: string, dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:uninstallStage1', appId, dryRun),
  uninstallStage2: (appId: string, leftoverIds: string[], dryRun?: boolean) =>
    ipcRenderer.invoke('mevore:uninstallStage2', appId, leftoverIds, dryRun),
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
  onOffloadProgress: (cb: (progress: OffloadProgress) => void) => {
    const listener = (_event: unknown, progress: OffloadProgress) => cb(progress);
    ipcRenderer.on('mevore:offload-progress', listener);
    return () => ipcRenderer.off('mevore:offload-progress', listener);
  },
});
