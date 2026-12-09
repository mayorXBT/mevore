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
  /** Filesystem format (e.g. 'NTFS', 'exFAT', 'FAT32'). */
  fileSystem?: string;
  /** Volume serial number so archives can be re-located even if the drive letter changes. */
  volumeSerial?: string;
  /** True when the drive is removable or connected over an external bus (USB, Thunderbolt, SD, etc.). */
  isExternal?: boolean;
  /** True when the underlying disk or partition is read-only. */
  isReadOnly?: boolean;
  /** True when BitLocker reports the volume as locked. */
  isBitLockerLocked?: boolean;
  /** True when the drive is a mapped network share. */
  isNetwork?: boolean;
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
      '$lockedLetters = @{}',
      'try {',
      '  Get-BitLockerVolume -ErrorAction Stop | Where-Object { $_.LockStatus -eq "Locked" -or $_.LockStatus -eq 1 } | ForEach-Object {',
      '    $mp = ($_.MountPoint + "").TrimEnd("\\").ToUpperInvariant()',
      '    if ($mp) { $lockedLetters[$mp] = $true }',
      '  }',
      '} catch {}',
      '$diskMeta = @{}',
      'try {',
      '  Get-Partition -ErrorAction Stop | Where-Object { $_.DriveLetter } | ForEach-Object {',
      '    $dl = ($_.DriveLetter.ToString().ToUpperInvariant() + ":")',
      '    $disk = $null',
      '    try { $disk = Get-Disk -Number $_.DiskNumber -ErrorAction Stop } catch {}',
      '    $bus = if ($disk) { [string]$disk.BusType } else { "" }',
      '    $ro = [bool]$_.IsReadOnly -or ($disk -and [bool]$disk.IsReadOnly)',
      '    $ext = $bus -in @("USB", "SD", "MMC", "Thunderbolt", "IEEE1394", "1394")',
      '    $diskMeta[$dl] = @{ isReadOnly = $ro; isExternal = $ext }',
      '  }',
      '} catch {}',
      '$serials = @{}',
      'try {',
      '  Get-CimInstance -ClassName Win32_LogicalDisk -ErrorAction Stop | ForEach-Object {',
      '    if ($_.DeviceID) { $serials[$_.DeviceID.ToUpperInvariant()] = [string]$_.VolumeSerialNumber }',
      '  }',
      '} catch {}',
      "[System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and ($_.DriveType -eq 'Fixed' -or $_.DriveType -eq 'Removable') } | ForEach-Object {",
      '  $dl = $_.Name.TrimEnd("\\").ToUpperInvariant()',
      '  $meta = $diskMeta[$dl]',
      '  $isRemovable = ($_.DriveType -eq "Removable")',
      '  [PSCustomObject]@{',
      '    drive = $_.Name',
      '    label = $_.VolumeLabel',
      "    kind = if ($isRemovable) { 'removable' } else { 'fixed' }",
      '    totalBytes = [int64]$_.TotalSize',
      '    freeBytes = [int64]$_.AvailableFreeSpace',
      '    fileSystem = [string]$_.DriveFormat',
      '    volumeSerial = if ($serials.ContainsKey($dl)) { $serials[$dl] } else { "" }',
      '    isExternal = $isRemovable -or ($meta -and [bool]$meta.isExternal)',
      '    isReadOnly = ($meta -and [bool]$meta.isReadOnly)',
      '    isBitLockerLocked = $lockedLetters.ContainsKey($dl)',
      "    isNetwork = ($_.DriveType -eq 'Network')",
      '  }',
      '} | ConvertTo-Json -Compress',
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 12_000 },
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
            const kind = row.kind === 'removable' ? 'removable' : 'fixed';
            drives.push({
              drive,
              label: String(row.label || '').trim() || (kind === 'removable' ? 'Removable Disk' : 'Local Disk'),
              kind,
              totalBytes,
              freeBytes,
              usedBytes: Math.max(0, totalBytes - freeBytes),
              isSystemDrive: drive.toLowerCase() === sysRoot,
              fileSystem: row.fileSystem ? String(row.fileSystem).trim() : undefined,
              volumeSerial: row.volumeSerial ? String(row.volumeSerial).trim() : undefined,
              isExternal: Boolean(row.isExternal ?? kind === 'removable'),
              isReadOnly: Boolean(row.isReadOnly),
              isBitLockerLocked: Boolean(row.isBitLockerLocked),
              isNetwork: Boolean(row.isNetwork),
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
 * Returns true if a drive is excluded from Mevore's drive list:
 * BitLocker-locked, network, or read-only volumes are always excluded.
 */
export function isDriveExcluded(drive: WindowsDriveInfo): boolean {
  return Boolean(drive.isBitLockerLocked || drive.isNetwork || drive.isReadOnly);
}

/**
 * Lists all mounted local writable, unlocked fixed and removable Windows volumes,
 * excluding BitLocker-locked, network, and read-only drives.
 * Sorted with the system drive first and remaining volumes alphabetically.
 */
export async function listWindowsDrives(
  options: ListDrivesOptions = {}
): Promise<WindowsDriveInfo[]> {
  const provider =
    options.provider ?? (() => defaultWindowsDriveListProvider(options.systemDrive));
  const raw = await provider();
  return raw
    .filter((d) => !isDriveExcluded(d))
    .sort((a, b) => {
      if (a.isSystemDrive !== b.isSystemDrive) return a.isSystemDrive ? -1 : 1;
      return a.drive.localeCompare(b.drive);
    });
}

/**
 * Lists eligible external/removable archive target drives (non-system, local,
 * writable, and unlocked).
 */
export async function listExternalArchiveDrives(
  options: ListDrivesOptions = {}
): Promise<WindowsDriveInfo[]> {
  const drives = await listWindowsDrives(options);
  return drives.filter((d) => !d.isSystemDrive && (d.isExternal === true || d.kind === 'removable'));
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
