import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { discoverAppLeftovers, isProtectedSystemApp } from './apps.js';
import { appendJournalEntries, sendToWindowsRecycleBin, type RecycleFn } from './deleter.js';
import { checkDenylist, type DenylistOptions } from './denylist.js';
import type { AppLeftover, DeleteItemResult, InstalledApp, JournalEntry } from './types.js';

export type UninstallRunner = (uninstallCommand: string) => Promise<{ ok: boolean; detail: string }>;

export type RegCommandRunner = (args: string[]) => Promise<{ ok: boolean; output: string }>;

export interface Stage1UninstallRequest {
  app: InstalledApp;
  appData: string;
  localAppData: string;
  dryRun?: boolean;
  demo?: boolean;
}

export interface Stage1UninstallOptions {
  uninstallRunner?: UninstallRunner;
  denylistOptions?: DenylistOptions;
}

export interface Stage1UninstallResult {
  ok: boolean;
  simulated: boolean;
  reason: string;
  remainingLeftovers: AppLeftover[];
}

export interface Stage2CleanupRequest {
  app: InstalledApp;
  leftovers: AppLeftover[];
  backupDir: string;
  journalPath: string;
  dryRun?: boolean;
  demo?: boolean;
}

export interface Stage2CleanupOptions {
  recycleFn?: RecycleFn;
  regRunner?: RegCommandRunner;
  denylistOptions?: DenylistOptions;
  nowIso?: () => string;
}

export interface Stage2CleanupResult {
  ok: boolean;
  simulated: boolean;
  freedBytes: number;
  backupFiles: string[];
  results: DeleteItemResult[];
}

const PROTECTED_HKCU_SUBKEYS = [
  'hkcu\\software\\microsoft\\windows',
  'hkcu\\software\\microsoft\\windows nt',
  'hkcu\\software\\policies',
  'hkcu\\software\\classes',
];

/**
 * Only allows user-level `HKCU\Software\<VendorOrApp>` keys, strictly blocking
 * `HKLM`, non-Software hives, and core Windows subkeys.
 */
export function isAllowedUserRegistryKey(keyPath: string): boolean {
  const norm = keyPath.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  const lower = norm.toLowerCase();
  if (!lower.startsWith('hkcu\\software\\')) return false;
  const remainder = lower.slice('hkcu\\software\\'.length);
  if (!remainder || remainder.includes('..')) return false;
  if (PROTECTED_HKCU_SUBKEYS.some((p) => lower === p || lower.startsWith(`${p}\\`))) {
    return false;
  }
  return true;
}

function defaultUninstallRunner(uninstallCommand: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, detail: 'Running Windows uninstallers is only supported on Windows.' });
      return;
    }
    execFile(
      'cmd.exe',
      ['/d', '/s', '/c', uninstallCommand],
      { windowsHide: false, timeout: 10 * 60_000 },
      (err) => {
        if (err) {
          resolve({ ok: false, detail: err.message });
          return;
        }
        resolve({ ok: true, detail: 'Application uninstaller completed.' });
      }
    );
  });
}

function defaultRegRunner(args: string[]): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, output: 'reg.exe is only supported on Windows.' });
      return;
    }
    execFile('reg.exe', args, { windowsHide: true, timeout: 30_000 }, (err, stdout, stderr) => {
      if (err) {
        resolve({ ok: false, output: String(stderr || err.message) });
        return;
      }
      resolve({ ok: true, output: String(stdout) });
    });
  });
}

/**
 * Stage 1 of guided uninstall: refuses protected apps, runs the app's own registered
 * Windows uninstaller (or simulates in dry-run/demo), and re-scans AppData/LocalAppData
 * for remaining leftovers.
 */
export async function runAppUninstaller(
  request: Stage1UninstallRequest,
  options: Stage1UninstallOptions = {}
): Promise<Stage1UninstallResult> {
  const { app } = request;
  if (app.isProtectedSystemApp || isProtectedSystemApp(app.name, app.publisher)) {
    return {
      ok: false,
      simulated: false,
      reason: `Refused: "${app.name}" (${app.publisher}) is a protected system application.`,
      remainingLeftovers: [],
    };
  }

  if (!app.uninstallString || app.uninstallString.trim().toLowerCase() === 'protected') {
    return {
      ok: false,
      simulated: false,
      reason: `No registered uninstaller command found for "${app.name}".`,
      remainingLeftovers: [],
    };
  }

  if (request.demo || request.dryRun) {
    const remaining = request.demo
      ? app.leftovers
      : discoverAppLeftovers(app.name, {
          appData: request.appData,
          localAppData: request.localAppData,
          denylistOptions: options.denylistOptions,
        });
    return {
      ok: true,
      simulated: true,
      reason: request.demo
        ? `Demo mode: simulated Stage 1 uninstall for ${app.name}.`
        : `Dry run: would launch uninstaller for ${app.name}.`,
      remainingLeftovers: remaining,
    };
  }

  const runner = options.uninstallRunner ?? defaultUninstallRunner;
  const runOutcome = await runner(app.uninstallString);
  const remainingLeftovers = discoverAppLeftovers(app.name, {
    appData: request.appData,
    localAppData: request.localAppData,
    denylistOptions: options.denylistOptions,
  });

  return {
    ok: runOutcome.ok,
    simulated: false,
    reason: runOutcome.detail,
    remainingLeftovers,
  };
}

/**
 * Stage 2 of guided uninstall: moves confirmed AppData/LocalAppData folders to the
 * Recycle Bin (after hard denylist re-check) and removes confirmed `HKCU\Software\*`
 * registry keys ONLY after exporting a timestamped `.reg` backup to `backupDir`.
 * Never touches `HKLM` or protected publishers.
 */
export async function cleanupAppLeftovers(
  request: Stage2CleanupRequest,
  options: Stage2CleanupOptions = {}
): Promise<Stage2CleanupResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const dryRun = Boolean(request.dryRun || request.demo);
  const results: DeleteItemResult[] = [];
  const journalEntries: JournalEntry[] = [];
  const backupFiles: string[] = [];
  let freedBytes = 0;

  if (request.app.isProtectedSystemApp || isProtectedSystemApp(request.app.name, request.app.publisher)) {
    return { ok: false, simulated: dryRun, freedBytes: 0, backupFiles: [], results: [] };
  }

  const recycleFn = options.recycleFn ?? sendToWindowsRecycleBin;
  const regRunner = options.regRunner ?? defaultRegRunner;

  for (let i = 0; i < request.leftovers.length; i++) {
    const item = request.leftovers[i];
    const id = `leftover_${request.app.id}_${i}`;
    let res: DeleteItemResult;

    if (item.kind === 'registry') {
      if (!isAllowedUserRegistryKey(item.location)) {
        res = {
          id,
          path: item.location,
          sizeBytes: 0,
          status: 'blocked_policy',
          mode: 'recycle_bin',
          reason: 'Refused: only non-system HKCU\\Software\\* registry keys may be removed.',
        };
      } else if (dryRun) {
        res = {
          id,
          path: item.location,
          sizeBytes: 0,
          status: 'dry_run',
          mode: 'recycle_bin',
          reason: `Dry run: would export .reg backup and remove ${item.location}.`,
        };
      } else {
        fs.mkdirSync(request.backupDir, { recursive: true });
        const stamp = nowIso().replace(/[:.]/g, '-');
        const safeName = request.app.name.replace(/[^a-z0-9-_]+/gi, '_').slice(0, 40) || 'app';
        const backupFile = path.join(request.backupDir, `${safeName}-${stamp}-${i}.reg`);
        const exp = await regRunner(['export', item.location, backupFile, '/y']);
        if (!exp.ok || !fs.existsSync(backupFile)) {
          res = {
            id,
            path: item.location,
            sizeBytes: 0,
            status: 'error',
            mode: 'recycle_bin',
            reason: `Skipped key removal: failed to export .reg backup (${exp.output.trim() || 'unknown error'}).`,
          };
        } else {
          backupFiles.push(backupFile);
          const del = await regRunner(['delete', item.location, '/f']);
          res = del.ok
            ? {
                id,
                path: item.location,
                sizeBytes: 0,
                status: 'deleted',
                mode: 'recycle_bin',
                reason: `Removed HKCU key after saving backup to ${backupFile}.`,
              }
            : {
                id,
                path: item.location,
                sizeBytes: 0,
                status: 'error',
                mode: 'recycle_bin',
                reason: del.output.trim() || 'Failed to delete HKCU registry key.',
              };
        }
      }
    } else {
      const guard = checkDenylist(item.location, options.denylistOptions);
      if (!guard.allowed) {
        res = {
          id,
          path: item.location,
          sizeBytes: item.sizeBytes,
          status: 'blocked_denylist',
          mode: 'recycle_bin',
          reason: guard.reason || 'Blocked by hard denylist.',
        };
      } else if (dryRun) {
        freedBytes += item.sizeBytes;
        res = {
          id,
          path: item.location,
          sizeBytes: item.sizeBytes,
          status: 'dry_run',
          mode: 'recycle_bin',
          reason: 'Dry run: would move leftover folder to Recycle Bin.',
        };
      } else {
        try {
          await recycleFn(item.location);
          freedBytes += item.sizeBytes;
          res = {
            id,
            path: item.location,
            sizeBytes: item.sizeBytes,
            status: 'deleted',
            mode: 'recycle_bin',
            reason: 'Moved app leftover folder to Recycle Bin.',
          };
        } catch (err) {
          res = {
            id,
            path: item.location,
            sizeBytes: item.sizeBytes,
            status: 'error',
            mode: 'recycle_bin',
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      }
    }

    results.push(res);
    journalEntries.push({
      timestampIso: nowIso(),
      dryRun,
      mode: 'recycle_bin',
      id: res.id,
      path: res.path,
      sizeBytes: res.sizeBytes,
      status: res.status,
      reason: res.reason,
    });
  }

  if (!request.demo) {
    appendJournalEntries(request.journalPath, journalEntries);
  }

  return {
    ok: results.every((r) => r.status !== 'error'),
    simulated: dryRun,
    freedBytes,
    backupFiles,
    results,
  };
}
