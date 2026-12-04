import { execFile } from 'node:child_process';
import path from 'node:path';
import type { ScanTargetDefinition } from './types.js';

export interface WindowsDriveInfo {
  drive: string;
  label: string;
  kind: 'fixed' | 'removable';
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  isSystemDrive: boolean;
}

export type DriveListProvider = () => Promise<WindowsDriveInfo[]>;

export interface ListDrivesOptions {
  provider?: DriveListProvider;
  systemDrive?: string;
}

function normalizeDriveRoot(drive: string): string {
  const cleaned = drive.trim().replace(/\//g, '\\').replace(/\\+$/, '');
  if (/^[a-z]:$/i.test(cleaned)) {
    return `${cleaned.toUpperCase()}\\`;
  }
  return cleaned.endsWith('\\') ? cleaned : `${cleaned}\\`;
}

/**
 * Queries mounted Windows Fixed and Removable volumes via .NET DriveInfo.
 * Returns an empty array on non-Windows platforms.
 */
export function defaultWindowsDriveListProvider(
  systemDrive = process.env.SystemDrive || 'C:'
): Promise<WindowsDriveInfo[]> {
  if (process.platform !== 'win32') {
    return Promise.resolve([]);
  }
  const sysRoot = normalizeDriveRoot(systemDrive).toLowerCase();

  return new Promise((resolve) => {
    const script = [
      "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and ($_.DriveType -eq 'Fixed' -or $_.DriveType -eq 'Removable') } | ForEach-Object {",
      '  [PSCustomObject]@{',
      '    drive = $_.Name',
      '    label = $_.VolumeLabel',
      "    kind = if ($_.DriveType -eq 'Removable') { 'removable' } else { 'fixed' }",
      '    totalBytes = [int64]$_.TotalSize',
      '    freeBytes = [int64]$_.AvailableFreeSpace',
      '  }',
      '} | ConvertTo-Json -Compress',
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 10_000 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          const drives: WindowsDriveInfo[] = [];
          for (const row of rows) {
            if (!row?.drive) continue;
            const drive = normalizeDriveRoot(String(row.drive));
            const totalBytes = Math.max(0, Number(row.totalBytes) || 0);
            const freeBytes = Math.max(0, Number(row.freeBytes) || 0);
            drives.push({
              drive,
              label: String(row.label || '').trim() || (row.kind === 'removable' ? 'Removable Disk' : 'Local Disk'),
              kind: row.kind === 'removable' ? 'removable' : 'fixed',
              totalBytes,
              freeBytes,
              usedBytes: Math.max(0, totalBytes - freeBytes),
              isSystemDrive: drive.toLowerCase() === sysRoot,
            });
          }
          resolve(drives);
        } catch {
          resolve([]);
        }
      }
    );
  });
}

/**
 * Lists all mounted fixed and removable Windows volumes, sorted with the system drive first
 * and remaining volumes alphabetically.
 */
export async function listWindowsDrives(
  options: ListDrivesOptions = {}
): Promise<WindowsDriveInfo[]> {
  const provider =
    options.provider ?? (() => defaultWindowsDriveListProvider(options.systemDrive));
  const raw = await provider();
  return [...raw].sort((a, b) => {
    if (a.isSystemDrive !== b.isSystemDrive) return a.isSystemDrive ? -1 : 1;
    return a.drive.localeCompare(b.drive);
  });
}

/**
 * Builds read-only scan target definitions for a secondary (non-system) drive volume:
 * drive-local Recycle Bin, Steam/Epic shader caches, stale project build outputs,
 * and large untouched files.
 */
export function buildSecondaryDriveTargets(driveRoot: string): ScanTargetDefinition[] {
  const join = /^[a-z]:\\?$/i.test(driveRoot.trim()) ? path.win32.join : path.join;
  const root = driveRoot.trim();
  const tag = root.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'vol';

  return [
    {
      id: `recycle-bin-${tag}`,
      category: 'recycle_bin',
      groupTitle: 'Recycle Bin',
      paths: [join(root, '$Recycle.Bin')],
      defaultLevel: 'balanced',
      scanChildren: true,
    },
    {
      id: `game-shaders-${tag}`,
      category: 'package_cache',
      groupTitle: 'Game shader caches (Steam / Epic)',
      paths: [
        join(root, 'SteamLibrary', 'steamapps', 'shadercache'),
        join(root, 'Steam', 'steamapps', 'shadercache'),
        join(root, 'Games', 'SteamLibrary', 'steamapps', 'shadercache'),
      ],
      defaultLevel: 'safe',
      scanChildren: true,
    },
    {
      id: `dev-artifacts-${tag}`,
      category: 'dev_artifacts',
      groupTitle: 'Old project build outputs (.vs, node_modules, target, dist)',
      paths: [
        join(root, 'Projects'),
        join(root, 'dev'),
        join(root, 'repos'),
        join(root, 'src'),
        join(root, 'code'),
      ],
      defaultLevel: 'aggressive',
      minAgeDays: 30,
      matchNames: ['.vs', 'node_modules', 'target', 'dist', 'build', 'bin', 'obj'],
      maxDepth: 3,
    },
    {
      id: `large-stale-${tag}`,
      category: 'large_stale_files',
      groupTitle: 'Large files untouched for 6+ months',
      paths: [join(root, 'Downloads'), join(root, 'Temp')],
      defaultLevel: 'manual',
      minAgeDays: 180,
      minSizeBytes: 250 * 1024 * 1024,
      scanChildren: true,
    },
  ];
}
