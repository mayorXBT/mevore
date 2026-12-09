import { execFileSync } from 'node:child_process';

/** Win32 FILE_ATTRIBUTE_OFFLINE (0x00001000) */
export const FILE_ATTRIBUTE_OFFLINE = 0x1000;

/** Win32 FILE_ATTRIBUTE_RECALL_ON_OPEN (0x00040000) */
export const FILE_ATTRIBUTE_RECALL_ON_OPEN = 0x40000;

/** Win32 FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS (0x00400000) */
export const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS = 0x400000;

export const CLOUD_PLACEHOLDER_ATTRIBUTE_MASK =
  FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;

/**
 * Injectable reader returning the Windows NTFS file attribute bitmask for `targetPath`,
 * or null when attributes are unavailable (e.g. non-Windows platforms).
 * Must inspect metadata only and never open a file handle that could hydrate a placeholder.
 */
export type FileAttributeReader = (targetPath: string) => number | null;

const CLOUD_SYNC_PATH_HINT = /[/\\](onedrive(\s*-\s*[^/\\]+)?|iclouddrive|dropbox)[/\\]/i;

/**
 * Returns true if the path looks like it resides under a cloud-synced folder on Windows
 * (OneDrive, iCloud Drive, Dropbox, or configured OneDrive env roots).
 */
export function isPotentiallyCloudSyncedPath(targetPath: string): boolean {
  if (CLOUD_SYNC_PATH_HINT.test(targetPath)) {
    return true;
  }
  const normalized = targetPath.replace(/\//g, '\\').toLowerCase();
  for (const envKey of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial'] as const) {
    const root = process.env[envKey];
    if (root) {
      const normRoot = root.replace(/\//g, '\\').toLowerCase();
      if (normalized === normRoot || normalized.startsWith(`${normRoot}\\`)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Default Windows attribute reader using .NET `[System.IO.File]::GetAttributes`
 * (wraps Win32 `GetFileAttributesW`, which reads NTFS metadata without opening or hydrating placeholders).
 * Only invokes the OS check for paths under cloud-synced roots to avoid scan overhead.
 */
export function readWindowsFileAttributes(targetPath: string): number | null {
  if (process.platform !== 'win32') {
    return null;
  }
  if (!isPotentiallyCloudSyncedPath(targetPath)) {
    return null;
  }
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[int][System.IO.File]::GetAttributes($env:MEVORE_ATTR_TARGET)',
      ],
      {
        encoding: 'utf8',
        timeout: 2000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, MEVORE_ATTR_TARGET: targetPath },
      }
    );
    const parsed = Number.parseInt(out.trim(), 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function isCloudPlaceholderAttributes(attributes: number | null | undefined): boolean {
  if (typeof attributes !== 'number' || !Number.isFinite(attributes)) {
    return false;
  }
  return (attributes & CLOUD_PLACEHOLDER_ATTRIBUTE_MASK) !== 0;
}

export function isCloudPlaceholderPath(
  targetPath: string,
  reader: FileAttributeReader = readWindowsFileAttributes
): boolean {
  return isCloudPlaceholderAttributes(reader(targetPath));
}

/**
 * Returns local on-disk bytes for a file: 0 for cloud-only placeholders,
 * otherwise `logicalSizeBytes`.
 */
export function getLocalDiskBytes(
  targetPath: string,
  logicalSizeBytes: number,
  reader: FileAttributeReader = readWindowsFileAttributes
): number {
  if (isCloudPlaceholderPath(targetPath, reader)) {
    return 0;
  }
  return logicalSizeBytes;
}
