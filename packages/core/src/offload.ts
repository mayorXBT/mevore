import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkCandidateActivity,
  type ActivityGuardOptions,
} from './activityGuard.js';
import { createBlake3, hashFileBlake3 } from './blake3.js';
import {
  isCloudPlaceholderPath,
  type FileAttributeReader,
} from './cloudPlaceholder.js';
import {
  appendJournalEntries,
  sendToWindowsRecycleBin,
  type PermanentDeleteFn,
  type RecycleFn,
} from './deleter.js';
import { checkDenylist, type DenylistOptions } from './denylist.js';
import { isDriveExcluded, type WindowsDriveInfo } from './drives.js';
import type { DeleteMode, JournalEntry, ScanCandidate } from './types.js';

export const ARCHIVE_ROOT_FOLDER = 'Mevore-Archive';
export const FAT32_MAX_FILE_BYTES = 4_294_967_295; // 4 GiB - 1 byte
export const DEFAULT_FREE_SPACE_HEADROOM = 1.1;
export const RECYCLE_BIN_ORIGINALS_NOTICE =
  'Originals moved to the Recycle Bin stay on C:. Space on C: is freed only after you empty the Recycle Bin.';

export interface FileTimestamps {
  birthtimeMs: number;
  mtimeMs: number;
  atimeMs: number;
}

export interface ArchivedFileRecord {
  relativePath: string;
  sizeBytes: number;
  blake3: string;
  timestamps: FileTimestamps;
}

export interface ArchiveManifestEntry {
  id: string;
  originalPath: string;
  archiveRelativePath: string;
  isDirectory: boolean;
  sizeBytes: number;
  fileCount: number;
  timestamps: FileTimestamps;
  files: ArchivedFileRecord[];
  archivedAtIso: string;
}

export interface ArchiveBatchManifest {
  schemaVersion: 1;
  date: string;
  volumeLabel: string;
  volumeSerial: string;
  archiveRoot: string;
  entries: ArchiveManifestEntry[];
}

export interface OffloadProgress {
  itemId: string;
  currentFile: string;
  bytesCopied: number;
  totalBytes: number;
  phase: 'copying' | 'verifying' | 'promoting' | 'removing_original';
}

export type CreationTimeSetterFn = (
  targetPath: string,
  birthtimeMs: number,
  isDirectory: boolean
) => Promise<void>;

export interface OffloadOptions {
  /** Permanent delete after verified copy is default (archive is the backup). Recycle Bin is opt-in only. */
  removeOriginalsMode?: DeleteMode;
  dryRun?: boolean;
  demo?: boolean;
  journalPath: string;
  /** Optional AbortSignal for mid-file cancellation. */
  signal?: AbortSignal;
  /** Chunk size for streaming copy + hash (default 1 MiB). */
  chunkBytes?: number;
  /** Free space headroom multiplier required on target drive (default 1.1x). */
  freeSpaceHeadroom?: number;
  denylistOptions?: DenylistOptions;
  activityGuard?: ActivityGuardOptions;
  fileAttributeReader?: FileAttributeReader;
  recycleFn?: RecycleFn;
  permanentDeleteFn?: PermanentDeleteFn;
  setCreationTimeFn?: CreationTimeSetterFn;
  onProgress?: (progress: OffloadProgress) => void;
  nowIso?: () => string;
}

export interface OffloadItemResult {
  id: string;
  sourcePath: string;
  archivePath: string | null;
  manifestPath: string | null;
  sizeBytes: number;
  freedOnSourceBytes: number;
  fileCount: number;
  status:
    | 'archived'
    | 'dry_run'
    | 'blocked_denylist'
    | 'blocked_policy'
    | 'cancelled'
    | 'error';
  removeOriginalsMode: DeleteMode;
  reason: string;
}

export interface OffloadSummary {
  dryRun: boolean;
  removeOriginalsMode: DeleteMode;
  /** Notice shown when Recycle Bin opt-in is used: space on C: returns only when bin is emptied. */
  recycleBinNotice: string | null;
  targetDrive: string;
  volumeSerial: string;
  volumeLabel: string;
  manifestPath: string | null;
  archivedBytes: number;
  /** Space actually freed on the source drive (reported ONLY after originals are permanently removed). */
  freedOnSourceBytes: number;
  results: OffloadItemResult[];
  journalPath: string;
}

export interface RestoreArchiveOptions {
  /** Override destination root instead of restoring directly to manifest originalPath. */
  destinationOverridePath?: string;
  overwrite?: boolean;
  dryRun?: boolean;
  demo?: boolean;
  journalPath?: string;
  signal?: AbortSignal;
  chunkBytes?: number;
  setCreationTimeFn?: CreationTimeSetterFn;
  nowIso?: () => string;
}

export interface RestoreArchiveResult {
  ok: boolean;
  simulated: boolean;
  entryId: string;
  restoredPath: string;
  fileCount: number;
  restoredBytes: number;
  reason: string;
}

const SET_CREATION_TIME_PS_SCRIPT = [
  '$p = $env:MEVORE_TIME_PATH',
  '$ms = [int64]$env:MEVORE_CREATION_UTC_MS',
  '$isDir = $env:MEVORE_TIME_IS_DIR -eq "1"',
  'if (-not $p) { exit 0 }',
  '$dt = [DateTimeOffset]::FromUnixTimeMilliseconds($ms).UtcDateTime',
  'if ($isDir) {',
  '  [System.IO.Directory]::SetCreationTimeUtc($p, $dt)',
  '} else {',
  '  [System.IO.File]::SetCreationTimeUtc($p, $dt)',
  '}',
].join('\n');

/**
 * Applies Windows extended-length path prefix (`\\?\`) when a local path is long
 * (or already near MAX_PATH), enabling safe I/O on paths > 260 characters.
 */
export function toLongPath(inputPath: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return inputPath;
  if (!inputPath || inputPath.startsWith('\\\\?\\') || inputPath.startsWith('\\\\.\\')) {
    return inputPath;
  }
  const normalized = path.win32.resolve(inputPath.replace(/\//g, '\\'));
  if (normalized.length < 240) return normalized;
  if (normalized.startsWith('\\\\')) {
    return `\\\\?\\UNC\\${normalized.slice(2)}`;
  }
  return `\\\\?\\${normalized}`;
}

function defaultSetCreationTime(
  targetPath: string,
  birthtimeMs: number,
  isDirectory: boolean
): Promise<void> {
  if (process.platform !== 'win32' || !Number.isFinite(birthtimeMs) || birthtimeMs <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', SET_CREATION_TIME_PS_SCRIPT],
      {
        windowsHide: true,
        timeout: 10_000,
        env: {
          ...process.env,
          MEVORE_TIME_PATH: toLongPath(targetPath),
          MEVORE_CREATION_UTC_MS: String(Math.floor(birthtimeMs)),
          MEVORE_TIME_IS_DIR: isDirectory ? '1' : '0',
        },
      },
      () => resolve()
    );
  });
}

function captureTimestamps(stat: fs.Stats): FileTimestamps {
  return {
    birthtimeMs: Math.floor(stat.birthtimeMs || stat.mtimeMs),
    mtimeMs: Math.floor(stat.mtimeMs),
    atimeMs: Math.floor(stat.atimeMs),
  };
}

async function applyTimestamps(
  targetPath: string,
  ts: FileTimestamps,
  isDirectory: boolean,
  setCreationTimeFn: CreationTimeSetterFn
): Promise<void> {
  const fsPath = toLongPath(targetPath);
  try {
    await setCreationTimeFn(targetPath, ts.birthtimeMs, isDirectory);
  } catch {
    // Best-effort creation time preservation
  }
  try {
    await fs.promises.utimes(fsPath, new Date(ts.atimeMs), new Date(ts.mtimeMs));
  } catch {
    // Best-effort atime/mtime preservation on directories where OS may restrict it
  }
}

function createAbortError(): Error {
  const err = new Error('Offload operation cancelled by user.');
  err.name = 'AbortError';
  return err;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

interface DiscoveredFile {
  absolutePath: string;
  relativePath: string;
  sizeBytes: number;
  timestamps: FileTimestamps;
}

interface DiscoveredTree {
  isDirectory: boolean;
  rootTimestamps: FileTimestamps;
  files: DiscoveredFile[];
  directories: Array<{ relativePath: string; timestamps: FileTimestamps }>;
  totalBytes: number;
  largestFileBytes: number;
}

function discoverCandidateTree(
  sourcePath: string,
  fileAttributeReader?: FileAttributeReader
): DiscoveredTree {
  const fsSource = toLongPath(sourcePath);
  const rootStat = fs.lstatSync(fsSource);
  if (rootStat.isSymbolicLink()) {
    throw new Error('Refusing to offload a symbolic link or junction directly.');
  }
  if (isCloudPlaceholderPath(sourcePath, fileAttributeReader)) {
    throw new Error('Item is a cloud-only placeholder and cannot be offloaded without hydrating.');
  }

  const rootTimestamps = captureTimestamps(rootStat);
  if (!rootStat.isDirectory()) {
    return {
      isDirectory: false,
      rootTimestamps,
      files: [
        {
          absolutePath: sourcePath,
          relativePath: path.basename(sourcePath),
          sizeBytes: rootStat.size,
          timestamps: rootTimestamps,
        },
      ],
      directories: [],
      totalBytes: rootStat.size,
      largestFileBytes: rootStat.size,
    };
  }

  const files: DiscoveredFile[] = [];
  const directories: Array<{ relativePath: string; timestamps: FileTimestamps }> = [];
  let totalBytes = 0;
  let largestFileBytes = 0;

  const walk = (dirAbs: string, relPrefix: string) => {
    const entries = fs.readdirSync(toLongPath(dirAbs), { withFileTypes: true });
    for (const entry of entries) {
      const childAbs = path.join(dirAbs, entry.name);
      const childRel = relPrefix ? path.posix.join(relPrefix, entry.name) : entry.name;
      const st = fs.lstatSync(toLongPath(childAbs));
      if (st.isSymbolicLink()) {
        throw new Error(`Refusing to follow nested symlink/junction during offload: ${childRel}`);
      }
      if (isCloudPlaceholderPath(childAbs, fileAttributeReader)) {
        throw new Error(`Nested cloud-only placeholder found during offload: ${childRel}`);
      }
      const ts = captureTimestamps(st);
      if (st.isDirectory()) {
        directories.push({ relativePath: childRel, timestamps: ts });
        walk(childAbs, childRel);
      } else if (st.isFile()) {
        files.push({
          absolutePath: childAbs,
          relativePath: childRel,
          sizeBytes: st.size,
          timestamps: ts,
        });
        totalBytes += st.size;
        if (st.size > largestFileBytes) largestFileBytes = st.size;
      }
    }
  };

  walk(sourcePath, '');
  return {
    isDirectory: true,
    rootTimestamps,
    files,
    directories,
    totalBytes,
    largestFileBytes,
  };
}

/**
 * Mirrors a source path into a safe relative archive path (stripping drive letter & leading slashes).
 * E.g. `C:\Users\me\Downloads\app.iso` -> `Users/me/Downloads/app.iso`
 */
export function buildArchiveRelativePath(sourcePath: string): string {
  const normalized = sourcePath.replace(/\\/g, '/').replace(/^[a-zA-Z]:\//, '').replace(/^\/+/, '');
  const segments = normalized
    .split('/')
    .filter((s) => s.length > 0 && s !== '.' && s !== '..');
  return segments.length > 0 ? segments.join('/') : path.basename(sourcePath) || 'item';
}

function joinWithPosixRel(basePath: string, relPosix: string): string {
  const parts = relPosix.split('/').filter(Boolean);
  return path.join(basePath, ...parts);
}

/**
 * Copies a single file in chunks while computing source BLAKE3 on the fly,
 * checking `signal.aborted` between every chunk so large files can be cancelled mid-file.
 */
async function copyFileChunkedWithBlake3(
  srcPath: string,
  destPath: string,
  options: {
    chunkBytes: number;
    signal?: AbortSignal;
    onChunk?: (bytesCopied: number) => void;
  }
): Promise<{ sizeBytes: number; blake3: string }> {
  const fsSrc = toLongPath(srcPath);
  const fsDest = toLongPath(destPath);
  await fs.promises.mkdir(toLongPath(path.dirname(destPath)), { recursive: true });

  const hasher = createBlake3();
  const srcHandle = await fs.promises.open(fsSrc, 'r');
  let destHandle: fs.promises.FileHandle | null = null;
  let totalCopied = 0;

  try {
    destHandle = await fs.promises.open(fsDest, 'w');
    const buf = Buffer.allocUnsafe(options.chunkBytes);

    while (true) {
      if (options.signal?.aborted) {
        throw createAbortError();
      }
      const { bytesRead } = await srcHandle.read(buf, 0, options.chunkBytes, null);
      if (bytesRead === 0) break;

      const slice = buf.subarray(0, bytesRead);
      hasher.update(slice);

      let written = 0;
      while (written < bytesRead) {
        if (options.signal?.aborted) {
          throw createAbortError();
        }
        const res = await destHandle.write(slice, written, bytesRead - written, null);
        written += res.bytesWritten;
      }
      totalCopied += bytesRead;
      options.onChunk?.(totalCopied);
    }

    await destHandle.sync();
    return { sizeBytes: totalCopied, blake3: hasher.digestHex() };
  } catch (err) {
    if (destHandle) {
      try {
        await destHandle.close();
      } catch {
        // ignore close error
      }
      destHandle = null;
    }
    try {
      await fs.promises.rm(fsDest, { force: true });
    } catch {
      // ignore partial cleanup error
    }
    throw err;
  } finally {
    try {
      await srcHandle.close();
    } catch {
      // ignore
    }
    if (destHandle) {
      try {
        await destHandle.close();
      } catch {
        // ignore
      }
    }
  }
}

export function readArchiveManifest(manifestPath: string): ArchiveBatchManifest | null {
  const fsPath = toLongPath(manifestPath);
  if (!fs.existsSync(fsPath)) return null;
  const raw = fs.readFileSync(fsPath, 'utf8');
  const parsed = JSON.parse(raw) as ArchiveBatchManifest;
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.entries)) {
    throw new Error('Invalid Mevore archive batch-manifest.json format.');
  }
  return parsed;
}

function writeArchiveManifestAtomic(
  manifestPath: string,
  manifest: ArchiveBatchManifest
): void {
  const dir = path.dirname(manifestPath);
  fs.mkdirSync(toLongPath(dir), { recursive: true });
  const tempPath = `${manifestPath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(toLongPath(tempPath), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.renameSync(toLongPath(tempPath), toLongPath(manifestPath));
}

function appendOrUpdateManifestEntry(
  manifestPath: string,
  meta: { date: string; volumeLabel: string; volumeSerial: string; archiveRoot: string },
  entry: ArchiveManifestEntry
): void {
  let manifest: ArchiveBatchManifest;
  try {
    manifest = readArchiveManifest(manifestPath) ?? {
      schemaVersion: 1,
      date: meta.date,
      volumeLabel: meta.volumeLabel,
      volumeSerial: meta.volumeSerial,
      archiveRoot: meta.archiveRoot,
      entries: [],
    };
  } catch {
    manifest = {
      schemaVersion: 1,
      date: meta.date,
      volumeLabel: meta.volumeLabel,
      volumeSerial: meta.volumeSerial,
      archiveRoot: meta.archiveRoot,
      entries: [],
    };
  }

  manifest.entries.push(entry);
  writeArchiveManifestAtomic(manifestPath, manifest);
}

export function validateOffloadTargetDrive(
  targetDrive: WindowsDriveInfo
): { ok: true } | { ok: false; reason: string } {
  if (isDriveExcluded(targetDrive)) {
    if (targetDrive.isBitLockerLocked) {
      return { ok: false, reason: 'Target drive is BitLocker-locked and cannot be used for archive offload.' };
    }
    if (targetDrive.isNetwork) {
      return { ok: false, reason: 'Network drives are excluded from archive offload.' };
    }
    return { ok: false, reason: 'Target drive is read-only and cannot be used for archive offload.' };
  }
  if (targetDrive.isSystemDrive) {
    return { ok: false, reason: 'System drive cannot be used as an external archive destination.' };
  }
  if (!targetDrive.isExternal && targetDrive.kind !== 'removable') {
    return { ok: false, reason: 'Target drive is not a removable or external drive.' };
  }
  return { ok: true };
}

/**
 * Offloads confirmed candidates to a validated external archive drive using
 * crash-safe Copy -> BLAKE3 Verify -> Atomic Promote -> Manifest Write -> Remove Original.
 *
 * - Default original removal mode is `permanent` (archive is the backup).
 * - `recycle_bin` is opt-in only, and reports `freedOnSourceBytes = 0` with an explicit notice
 *   that space on C: returns only when the Recycle Bin is emptied.
 * - Reports `freedOnSourceBytes` ONLY after originals are actually removed.
 */
export async function executeOffloadToExternalDrive(
  candidates: ScanCandidate[],
  targetDrive: WindowsDriveInfo,
  options: OffloadOptions
): Promise<OffloadSummary> {
  const removeOriginalsMode: DeleteMode =
    options.removeOriginalsMode === 'recycle_bin' ? 'recycle_bin' : 'permanent';
  const recycleBinNotice =
    removeOriginalsMode === 'recycle_bin' ? RECYCLE_BIN_ORIGINALS_NOTICE : null;
  const dryRun = Boolean(options.dryRun);
  const demo = Boolean(options.demo);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const chunkBytes = Math.max(4096, options.chunkBytes ?? 1024 * 1024);
  const headroom = Math.max(1, options.freeSpaceHeadroom ?? DEFAULT_FREE_SPACE_HEADROOM);
  const setCreationTimeFn = options.setCreationTimeFn ?? defaultSetCreationTime;
  const permanentDeleteFn: PermanentDeleteFn =
    options.permanentDeleteFn ??
    (async (targetPath: string) => {
      await fs.promises.rm(toLongPath(targetPath), { recursive: true, force: false });
    });
  const recycleFn: RecycleFn = options.recycleFn ?? sendToWindowsRecycleBin;

  const dateFolder = nowIso().slice(0, 10);
  const archiveBase = path.join(targetDrive.drive, ARCHIVE_ROOT_FOLDER);
  const dateArchiveRoot = path.join(archiveBase, dateFolder);
  const manifestPath = path.join(dateArchiveRoot, 'batch-manifest.json');
  const volumeSerial = targetDrive.volumeSerial ?? '';
  const volumeLabel = targetDrive.label;

  const results: OffloadItemResult[] = [];
  const journalEntries: JournalEntry[] = [];
  let archivedBytes = 0;
  let freedOnSourceBytes = 0;

  const driveCheck = validateOffloadTargetDrive(targetDrive);
  if (!driveCheck.ok) {
    for (const c of candidates) {
      results.push({
        id: c.id,
        sourcePath: c.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: c.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason: driveCheck.reason,
      });
      if (!demo) {
        journalEntries.push({
          timestampIso: nowIso(),
          dryRun,
          mode: removeOriginalsMode,
          id: c.id,
          path: c.path,
          sizeBytes: c.sizeBytes,
          status: 'blocked_policy',
          reason: driveCheck.reason,
        });
      }
    }
    if (!demo) appendJournalEntries(options.journalPath, journalEntries);
    return {
      dryRun,
      removeOriginalsMode,
      recycleBinNotice,
      targetDrive: targetDrive.drive,
      volumeSerial,
      volumeLabel,
      manifestPath: null,
      archivedBytes: 0,
      freedOnSourceBytes: 0,
      results,
      journalPath: options.journalPath,
    };
  }

  let remainingFreeBytes = targetDrive.freeBytes;
  const isFat32 = (targetDrive.fileSystem ?? '').toUpperCase() === 'FAT32';

  for (const candidate of candidates) {
    if (options.signal?.aborted) {
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'cancelled',
        removeOriginalsMode,
        reason: 'Offload cancelled before starting this item.',
      });
      if (!demo) {
        journalEntries.push({
          timestampIso: nowIso(),
          dryRun,
          mode: removeOriginalsMode,
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'cancelled',
          reason: 'Offload cancelled before starting this item.',
        });
      }
      continue;
    }

    // 1. Hard denylist
    const deny = checkDenylist(candidate.path, options.denylistOptions);
    if (!deny.allowed) {
      const reason = `Blocked by hard denylist: ${deny.reason ?? 'protected path'}`;
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'blocked_denylist',
        removeOriginalsMode,
        reason,
      });
      if (!demo) {
        journalEntries.push({
          timestampIso: nowIso(),
          dryRun,
          mode: removeOriginalsMode,
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'blocked_denylist',
          reason,
        });
      }
      continue;
    }

    // 2. Policy checks (reportOnly / dismOnly)
    if (candidate.reportOnly || candidate.dismOnly) {
      const reason = 'Report-only or DISM-only item cannot be offloaded to an external drive.';
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason,
      });
      if (!demo) {
        journalEntries.push({
          timestampIso: nowIso(),
          dryRun,
          mode: removeOriginalsMode,
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'blocked_policy',
          reason,
        });
      }
      continue;
    }

    // 3. Activity guard (running browser / dirty git / locked file)
    const activity = checkCandidateActivity(candidate, options.activityGuard);
    if (activity.blocked) {
      const reason = `Blocked by activity guard: ${activity.reason}`;
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason,
      });
      if (!demo) {
        journalEntries.push({
          timestampIso: nowIso(),
          dryRun,
          mode: removeOriginalsMode,
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'blocked_policy',
          reason,
        });
      }
      continue;
    }

    // Demo mode simulates cleanly without touching filesystem
    if (demo) {
      const rel = buildArchiveRelativePath(candidate.path);
      const dest = joinWithPosixRel(dateArchiveRoot, rel);
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: dest,
        manifestPath,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 1,
        status: 'dry_run',
        removeOriginalsMode,
        reason: `Demo mode: would archive to ${dest} and ${removeOriginalsMode === 'permanent' ? 'permanently delete' : 'recycle'} original.`,
      });
      continue;
    }

    // 4. Discover tree & check cloud placeholders, FAT32 4 GB limit, and free space headroom
    let tree: DiscoveredTree;
    try {
      tree = discoverCandidateTree(candidate.path, options.fileAttributeReader);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: candidate.sizeBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: nowIso(),
        dryRun,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: candidate.sizeBytes,
        status: 'blocked_policy',
        reason,
      });
      continue;
    }

    if (isFat32 && tree.largestFileBytes > FAT32_MAX_FILE_BYTES) {
      const reason = `Target drive ${targetDrive.drive} uses FAT32, which cannot store files larger than 4 GB.`;
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: tree.totalBytes,
        freedOnSourceBytes: 0,
        fileCount: tree.files.length,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: nowIso(),
        dryRun,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: tree.totalBytes,
        status: 'blocked_policy',
        reason,
      });
      continue;
    }

    const requiredBytes = Math.ceil(tree.totalBytes * headroom);
    if (requiredBytes > remainingFreeBytes) {
      const reason = `Insufficient free space on ${targetDrive.drive} (need ${requiredBytes} bytes with headroom, ${remainingFreeBytes} available).`;
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: tree.totalBytes,
        freedOnSourceBytes: 0,
        fileCount: tree.files.length,
        status: 'blocked_policy',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: nowIso(),
        dryRun,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: tree.totalBytes,
        status: 'blocked_policy',
        reason,
      });
      continue;
    }

    const archiveRelativePath = buildArchiveRelativePath(candidate.path);
    const finalArchivePath = joinWithPosixRel(dateArchiveRoot, archiveRelativePath);

    if (dryRun) {
      const reason = `Dry run: would copy ${tree.files.length} file(s) to ${finalArchivePath}, verify BLAKE3, write manifest, and ${removeOriginalsMode === 'permanent' ? 'permanently delete' : 'recycle'} original.`;
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: finalArchivePath,
        manifestPath,
        sizeBytes: tree.totalBytes,
        freedOnSourceBytes: 0,
        fileCount: tree.files.length,
        status: 'dry_run',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: nowIso(),
        dryRun: true,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: tree.totalBytes,
        status: 'archived',
        reason,
        archivePath: finalArchivePath,
        volumeSerial,
        volumeLabel,
        manifestPath,
      });
      continue;
    }

    // 5. Stage -> Chunked Copy + BLAKE3 -> Independent Readback Verify -> Timestamps -> Promote -> Manifest -> Remove Original
    const batchStagingDir = path.join(archiveBase, '.staging', `batch-${crypto.randomUUID()}`);
    const stagedTargetPath = joinWithPosixRel(batchStagingDir, archiveRelativePath);
    const verifiedRecords: ArchivedFileRecord[] = [];
    let copiedSoFar = 0;

    try {
      if (tree.isDirectory) {
        await fs.promises.mkdir(toLongPath(stagedTargetPath), { recursive: true });
        for (const dir of tree.directories) {
          await fs.promises.mkdir(toLongPath(joinWithPosixRel(stagedTargetPath, dir.relativePath)), {
            recursive: true,
          });
        }
      }

      for (const file of tree.files) {
        const destFile = tree.isDirectory
          ? joinWithPosixRel(stagedTargetPath, file.relativePath)
          : stagedTargetPath;

        const baseCopied = copiedSoFar;
        const { sizeBytes, blake3: sourceHash } = await copyFileChunkedWithBlake3(
          file.absolutePath,
          destFile,
          {
            chunkBytes,
            signal: options.signal,
            onChunk: (fileBytes) => {
              options.onProgress?.({
                itemId: candidate.id,
                currentFile: file.relativePath,
                bytesCopied: baseCopied + fileBytes,
                totalBytes: tree.totalBytes,
                phase: 'copying',
              });
            },
          }
        );

        options.onProgress?.({
          itemId: candidate.id,
          currentFile: file.relativePath,
          bytesCopied: baseCopied + sizeBytes,
          totalBytes: tree.totalBytes,
          phase: 'verifying',
        });

        // Independent readback verification on destination
        const destStat = await fs.promises.stat(toLongPath(destFile));
        if (destStat.size !== file.sizeBytes || sizeBytes !== file.sizeBytes) {
          throw new Error(
            `Size verification failed for ${file.relativePath}: expected ${file.sizeBytes}, got ${destStat.size}.`
          );
        }
        const destHash = await hashFileBlake3(toLongPath(destFile), {
          signal: options.signal,
          chunkBytes,
        });
        if (destHash !== sourceHash) {
          throw new Error(`BLAKE3 verification mismatch for ${file.relativePath}. Original left untouched.`);
        }

        await applyTimestamps(destFile, file.timestamps, false, setCreationTimeFn);

        verifiedRecords.push({
          relativePath: file.relativePath,
          sizeBytes: file.sizeBytes,
          blake3: destHash,
          timestamps: file.timestamps,
        });
        copiedSoFar += file.sizeBytes;
      }

      // Preserve directory timestamps bottom-up so child writes don't clobber parent mtime
      if (tree.isDirectory) {
        const sortedDirs = [...tree.directories].sort(
          (a, b) => b.relativePath.split('/').length - a.relativePath.split('/').length
        );
        for (const dir of sortedDirs) {
          await applyTimestamps(
            joinWithPosixRel(stagedTargetPath, dir.relativePath),
            dir.timestamps,
            true,
            setCreationTimeFn
          );
        }
        await applyTimestamps(stagedTargetPath, tree.rootTimestamps, true, setCreationTimeFn);
      }

      // Promote staged entry into final date archive path (handle collision cleanly with suffix)
      options.onProgress?.({
        itemId: candidate.id,
        currentFile: path.basename(candidate.path),
        bytesCopied: tree.totalBytes,
        totalBytes: tree.totalBytes,
        phase: 'promoting',
      });

      let promotedPath = finalArchivePath;
      let promotedRel = archiveRelativePath;
      if (fs.existsSync(toLongPath(promotedPath))) {
        const suffix = `-${Date.now()}`;
        promotedPath = `${finalArchivePath}${suffix}`;
        promotedRel = `${archiveRelativePath}${suffix}`;
      }
      await fs.promises.mkdir(toLongPath(path.dirname(promotedPath)), { recursive: true });
      await fs.promises.rename(toLongPath(stagedTargetPath), toLongPath(promotedPath));

      // Re-apply root timestamps after promotion if directory
      if (tree.isDirectory) {
        await applyTimestamps(promotedPath, tree.rootTimestamps, true, setCreationTimeFn);
      }

      // Clean up empty staging batch folder
      await fs.promises.rm(toLongPath(batchStagingDir), { recursive: true, force: true });

      const archivedAtIso = nowIso();
      appendOrUpdateManifestEntry(
        manifestPath,
        {
          date: dateFolder,
          volumeLabel,
          volumeSerial,
          archiveRoot: dateArchiveRoot,
        },
        {
          id: candidate.id,
          originalPath: candidate.path,
          archiveRelativePath: promotedRel,
          isDirectory: tree.isDirectory,
          sizeBytes: tree.totalBytes,
          fileCount: verifiedRecords.length,
          timestamps: tree.rootTimestamps,
          files: verifiedRecords,
          archivedAtIso,
        }
      );

      // Remove original ONLY after copy + BLAKE3 verify + promote + manifest write succeeded
      options.onProgress?.({
        itemId: candidate.id,
        currentFile: path.basename(candidate.path),
        bytesCopied: tree.totalBytes,
        totalBytes: tree.totalBytes,
        phase: 'removing_original',
      });

      let itemFreedOnSource = 0;
      if (removeOriginalsMode === 'permanent') {
        await permanentDeleteFn(candidate.path);
        // Report space freed on C: ONLY after permanent removal actually succeeds
        itemFreedOnSource = tree.totalBytes;
      } else {
        await recycleFn(candidate.path);
        // Recycle Bin lives on C:, so 0 bytes are freed on C: until the bin is emptied
        itemFreedOnSource = 0;
      }

      remainingFreeBytes = Math.max(0, remainingFreeBytes - tree.totalBytes);
      archivedBytes += tree.totalBytes;
      freedOnSourceBytes += itemFreedOnSource;

      const reason =
        removeOriginalsMode === 'permanent'
          ? `Verified (${verifiedRecords.length} file(s), BLAKE3) and archived to ${promotedPath}; original removed.`
          : `Verified (${verifiedRecords.length} file(s), BLAKE3) and archived to ${promotedPath}; original moved to Recycle Bin (empty bin to free C: space).`;

      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: promotedPath,
        manifestPath,
        sizeBytes: tree.totalBytes,
        freedOnSourceBytes: itemFreedOnSource,
        fileCount: verifiedRecords.length,
        status: 'archived',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: archivedAtIso,
        dryRun: false,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: tree.totalBytes,
        status: 'archived',
        reason,
        archivePath: promotedPath,
        volumeSerial,
        volumeLabel,
        manifestPath,
      });
    } catch (err) {
      // Clean up partial staging files immediately; source original is 100% untouched
      try {
        await fs.promises.rm(toLongPath(batchStagingDir), { recursive: true, force: true });
      } catch {
        // ignore staging cleanup failure
      }
      const cancelled = isAbortError(err);
      const reason = err instanceof Error ? err.message : String(err);
      results.push({
        id: candidate.id,
        sourcePath: candidate.path,
        archivePath: null,
        manifestPath: null,
        sizeBytes: tree.totalBytes,
        freedOnSourceBytes: 0,
        fileCount: 0,
        status: cancelled ? 'cancelled' : 'error',
        removeOriginalsMode,
        reason,
      });
      journalEntries.push({
        timestampIso: nowIso(),
        dryRun: false,
        mode: removeOriginalsMode,
        id: candidate.id,
        path: candidate.path,
        sizeBytes: tree.totalBytes,
        status: cancelled ? 'cancelled' : 'error',
        reason,
      });
    }
  }

  if (!demo) {
    appendJournalEntries(options.journalPath, journalEntries);
  }

  return {
    dryRun,
    removeOriginalsMode,
    recycleBinNotice,
    targetDrive: targetDrive.drive,
    volumeSerial,
    volumeLabel,
    manifestPath: results.some((r) => r.status === 'archived' || r.status === 'dry_run')
      ? manifestPath
      : null,
    archivedBytes,
    freedOnSourceBytes,
    results,
    journalPath: options.journalPath,
  };
}

/**
 * Restores an archived item directly from `batch-manifest.json` on the external drive
 * (requires no local PC journal). Verifies every file's BLAKE3 digest before copying back
 * and preserves created, modified, and accessed timestamps.
 */
export async function restoreFromArchiveManifest(
  manifestPath: string,
  entryId: string,
  options: RestoreArchiveOptions = {}
): Promise<RestoreArchiveResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const chunkBytes = Math.max(4096, options.chunkBytes ?? 1024 * 1024);
  const setCreationTimeFn = options.setCreationTimeFn ?? defaultSetCreationTime;

  const manifest = readArchiveManifest(manifestPath);
  if (!manifest) {
    return {
      ok: false,
      simulated: false,
      entryId,
      restoredPath: '',
      fileCount: 0,
      restoredBytes: 0,
      reason: `Archive manifest not found at ${manifestPath}.`,
    };
  }

  const entry = manifest.entries.find((e) => e.id === entryId);
  if (!entry) {
    return {
      ok: false,
      simulated: false,
      entryId,
      restoredPath: '',
      fileCount: 0,
      restoredBytes: 0,
      reason: `Entry "${entryId}" was not found in archive manifest.`,
    };
  }

  const manifestDir = path.dirname(manifestPath);
  const archivedItemRoot = joinWithPosixRel(manifestDir, entry.archiveRelativePath);
  const restoreTarget = options.destinationOverridePath ?? entry.originalPath;

  if (options.demo || options.dryRun) {
    return {
      ok: true,
      simulated: true,
      entryId,
      restoredPath: restoreTarget,
      fileCount: entry.fileCount,
      restoredBytes: entry.sizeBytes,
      reason: `${options.demo ? 'Demo mode' : 'Dry run'}: would restore ${entry.fileCount} file(s) to ${restoreTarget}.`,
    };
  }

  if (!options.overwrite && fs.existsSync(toLongPath(restoreTarget))) {
    return {
      ok: false,
      simulated: false,
      entryId,
      restoredPath: restoreTarget,
      fileCount: 0,
      restoredBytes: 0,
      reason: `Destination already exists: ${restoreTarget}. Pass overwrite: true or choose another destination.`,
    };
  }

  const createdFiles: string[] = [];
  try {
    if (entry.isDirectory) {
      await fs.promises.mkdir(toLongPath(restoreTarget), { recursive: true });
    }

    for (const file of entry.files) {
      const srcFile = entry.isDirectory
        ? joinWithPosixRel(archivedItemRoot, file.relativePath)
        : archivedItemRoot;
      const destFile = entry.isDirectory
        ? joinWithPosixRel(restoreTarget, file.relativePath)
        : restoreTarget;

      // Verify archived file integrity against manifest BEFORE copying back
      const actualArchiveHash = await hashFileBlake3(toLongPath(srcFile), {
        signal: options.signal,
        chunkBytes,
      });
      if (actualArchiveHash !== file.blake3) {
        throw new Error(`Archive integrity check failed (BLAKE3 mismatch) for ${file.relativePath}.`);
      }

      const { blake3: copiedHash } = await copyFileChunkedWithBlake3(srcFile, destFile, {
        chunkBytes,
        signal: options.signal,
      });
      createdFiles.push(destFile);

      if (copiedHash !== file.blake3) {
        throw new Error(`Restored file BLAKE3 verification failed for ${file.relativePath}.`);
      }
      await applyTimestamps(destFile, file.timestamps, false, setCreationTimeFn);
    }

    if (entry.isDirectory) {
      await applyTimestamps(restoreTarget, entry.timestamps, true, setCreationTimeFn);
    }

    if (options.journalPath) {
      appendJournalEntries(options.journalPath, [
        {
          timestampIso: nowIso(),
          dryRun: false,
          mode: 'permanent',
          id: entry.id,
          path: restoreTarget,
          sizeBytes: entry.sizeBytes,
          status: 'restored',
          reason: `Restored ${entry.fileCount} file(s) from external archive (${manifest.volumeLabel || manifest.volumeSerial}).`,
          archivePath: archivedItemRoot,
          volumeSerial: manifest.volumeSerial,
          volumeLabel: manifest.volumeLabel,
          manifestPath,
        },
      ]);
    }

    return {
      ok: true,
      simulated: false,
      entryId,
      restoredPath: restoreTarget,
      fileCount: entry.fileCount,
      restoredBytes: entry.sizeBytes,
      reason: `Restored ${entry.fileCount} verified file(s) to ${restoreTarget}.`,
    };
  } catch (err) {
    // Clean up partial restored files on cancel or error
    for (const f of createdFiles) {
      try {
        await fs.promises.rm(toLongPath(f), { force: true });
      } catch {
        // ignore
      }
    }
    return {
      ok: false,
      simulated: false,
      entryId,
      restoredPath: restoreTarget,
      fileCount: 0,
      restoredBytes: 0,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
