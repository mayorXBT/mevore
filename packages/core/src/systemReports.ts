import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ScanCandidate } from './types.js';

export interface SystemStorageMetrics {
  hiberfilBytes: number;
  pagefileBytes: number;
  shadowStorageBytes: number;
  windowsInstallerBytes: number;
  storageSenseEnabled: boolean | null;
}

export type SystemStorageReportProvider = (systemDrive: string) => SystemStorageMetrics;

export interface CollectSystemReportsOptions {
  systemDrive?: string;
  nowMs?: number;
  provider?: SystemStorageReportProvider;
}

function safeFileSize(filePath: string): number {
  try {
    return fs.lstatSync(filePath).size;
  } catch {
    return 0;
  }
}

function shallowDirSize(dirPath: string, maxFiles = 3000): number {
  let total = 0;
  let count = 0;
  const stack = [dirPath];
  while (stack.length > 0 && count < maxFiles) {
    const curr = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (count >= maxFiles) break;
      if (e.isSymbolicLink()) continue;
      const full = path.join(curr, e.name);
      if (e.isFile()) {
        total += safeFileSize(full);
        count += 1;
      } else if (e.isDirectory()) {
        stack.push(full);
      }
    }
  }
  return total;
}

function readStorageSenseEnabled(): boolean | null {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync(
      'reg.exe',
      ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\StorageSense\\Parameters\\StoragePolicy', '/v', '01'],
      { encoding: 'utf8', timeout: 2000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    if (/0x1\b/i.test(out)) return true;
    if (/0x0\b/i.test(out)) return false;
    return null;
  } catch {
    return null;
  }
}

export function defaultSystemStorageReportProvider(systemDrive = 'C:'): SystemStorageMetrics {
  const drive = systemDrive.replace(/\\+$/, '');
  if (process.platform !== 'win32') {
    return {
      hiberfilBytes: 0,
      pagefileBytes: 0,
      shadowStorageBytes: 0,
      windowsInstallerBytes: 0,
      storageSenseEnabled: null,
    };
  }
  return {
    hiberfilBytes: safeFileSize(`${drive}\\hiberfil.sys`),
    pagefileBytes: safeFileSize(`${drive}\\pagefile.sys`),
    shadowStorageBytes: 0,
    windowsInstallerBytes: shallowDirSize(`${drive}\\Windows\\Installer`),
    storageSenseEnabled: readStorageSenseEnabled(),
  };
}

/**
 * Produces strictly read-only / report-only system storage telemetry entries
 * for hibernation, pagefile, Volume Shadow Copies, Windows Storage Sense, and
 * `C:\Windows\Installer`. None of these entries can ever be selected or deleted.
 */
export function collectSystemStorageReports(
  options: CollectSystemReportsOptions = {}
): ScanCandidate[] {
  const drive = (options.systemDrive || process.env.SystemDrive || 'C:').replace(/\\+$/, '');
  const nowIso = new Date(options.nowMs ?? Date.now()).toISOString();
  const provider = options.provider ?? defaultSystemStorageReportProvider;
  const metrics = provider(drive);
  const groupTitle = 'Windows system storage (read-only telemetry)';
  const out: ScanCandidate[] = [];

  if (metrics.hiberfilBytes > 0) {
    out.push({
      id: 'sys_report_hiberfil',
      path: `${drive}\\hiberfil.sys`,
      name: 'hiberfil.sys (Hibernation)',
      sizeBytes: metrics.hiberfilBytes,
      ageDays: 0,
      lastModifiedIso: nowIso,
      category: 'system_telemetry',
      groupTitle,
      defaultLevel: 'manual',
      requiresAdmin: true,
      reportOnly: true,
      dismOnly: false,
      lockReason: 'Read-only system file. Disable hibernation with: powercfg /h off',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: 'Windows hibernation file · disable safely with powercfg /h off',
        regeneratable: false,
        label: 'system',
        systemCommand: 'powercfg /h off',
      },
    });
  }

  if (metrics.pagefileBytes > 0) {
    out.push({
      id: 'sys_report_pagefile',
      path: `${drive}\\pagefile.sys`,
      name: 'pagefile.sys (Virtual Memory)',
      sizeBytes: metrics.pagefileBytes,
      ageDays: 0,
      lastModifiedIso: nowIso,
      category: 'system_telemetry',
      groupTitle,
      defaultLevel: 'manual',
      requiresAdmin: true,
      reportOnly: true,
      dismOnly: false,
      lockReason: 'Read-only Windows paging file. Managed by Windows System Properties.',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: 'Windows virtual memory file · never delete directly',
        regeneratable: false,
        label: 'system',
      },
    });
  }

  if (metrics.shadowStorageBytes > 0) {
    out.push({
      id: 'sys_report_shadowstorage',
      path: 'vssadmin list shadowstorage',
      name: 'Volume Shadow Copies & Restore Points',
      sizeBytes: metrics.shadowStorageBytes,
      ageDays: 0,
      lastModifiedIso: nowIso,
      category: 'system_telemetry',
      groupTitle,
      defaultLevel: 'manual',
      requiresAdmin: true,
      reportOnly: true,
      dismOnly: false,
      lockReason: 'Read-only shadow storage report. Manage via System Protection or vssadmin.',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: 'Volume Shadow Copies · inspect with vssadmin list shadowstorage',
        regeneratable: false,
        label: 'system',
        systemCommand: 'vssadmin list shadowstorage',
      },
    });
  }

  if (metrics.windowsInstallerBytes > 0) {
    out.push({
      id: 'sys_report_windows_installer',
      path: `${drive}\\Windows\\Installer`,
      name: 'Windows\\Installer (MSI Repair Cache)',
      sizeBytes: metrics.windowsInstallerBytes,
      ageDays: 0,
      lastModifiedIso: nowIso,
      category: 'system_telemetry',
      groupTitle,
      defaultLevel: 'manual',
      requiresAdmin: true,
      reportOnly: true,
      dismOnly: false,
      lockReason: 'Protected MSI repair cache — read-only report; deleting breaks app repairs.',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: 'Windows MSI repair cache · read-only report; never delete directly',
        regeneratable: false,
        label: 'system',
      },
    });
  }

  if (metrics.storageSenseEnabled !== null) {
    out.push({
      id: 'sys_report_storage_sense',
      path: 'ms-settings:storagesense',
      name: `Windows Storage Sense (${metrics.storageSenseEnabled ? 'Enabled' : 'Disabled'})`,
      sizeBytes: 0,
      ageDays: 0,
      lastModifiedIso: nowIso,
      category: 'system_telemetry',
      groupTitle,
      defaultLevel: 'manual',
      requiresAdmin: false,
      reportOnly: true,
      dismOnly: false,
      lockReason: metrics.storageSenseEnabled
        ? 'Windows Storage Sense is already auto-cleaning Temp/Recycle Bin.'
        : 'Windows Storage Sense is off. Configure in Windows Settings > Storage.',
      verdict: {
        safe_to_delete: false,
        confidence: 0.99,
        reason: metrics.storageSenseEnabled
          ? 'Windows Storage Sense is enabled in Settings > Storage'
          : 'Windows Storage Sense is disabled in Settings > Storage',
        regeneratable: false,
        label: 'system',
      },
    });
  }

  return out;
}
