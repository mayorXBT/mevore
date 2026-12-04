import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  checkCandidateActivity,
  getRunningWindowsProcesses,
  type ActivityGuardOptions,
} from './activityGuard.js';
import {
  getLocalDiskBytes,
  isCloudPlaceholderPath,
  readWindowsFileAttributes,
  type FileAttributeReader,
} from './cloudPlaceholder.js';
import { findCulprit } from './culprit.js';
import { checkDenylist, type DenylistOptions } from './denylist.js';
import type {
  CleanupLevel,
  LastUsedKind,
  ScanCandidate,
  ScanResult,
  ScanTargetDefinition,
} from './types.js';

export interface WindowsEnvPaths {
  tempDir: string;
  userProfile: string;
  localAppData: string;
  appData: string;
  systemDrive: string;
  projectRoots?: string[];
}

export function getDefaultWindowsEnv(): WindowsEnvPaths {
  const systemDrive = process.env.SystemDrive || 'C:';
  const userProfile = process.env.USERPROFILE || `${systemDrive}\\Users\\DefaultUser`;
  const localAppData = process.env.LOCALAPPDATA || path.win32.join(userProfile, 'AppData', 'Local');
  const appData = process.env.APPDATA || path.win32.join(userProfile, 'AppData', 'Roaming');
  const tempDir = process.env.TEMP || path.win32.join(localAppData, 'Temp');

  return {
    tempDir,
    userProfile,
    localAppData,
    appData,
    systemDrive,
    projectRoots: [
      path.win32.join(userProfile, 'source', 'repos'),
      path.win32.join(userProfile, 'Projects'),
      path.win32.join(userProfile, 'dev'),
    ],
  };
}

/**
 * Standard Windows 10/11 read-only scan target definitions.
 * Note: Docker/WSL virtual disks are strictly reportOnly; WinSxS is strictly dismOnly.
 */
export function buildDefaultWindowsTargets(env: WindowsEnvPaths = getDefaultWindowsEnv()): ScanTargetDefinition[] {
  const { tempDir, userProfile, localAppData, appData, systemDrive } = env;
  const winDir = `${systemDrive}\\Windows`;

  return [
    {
      id: 'user-temp',
      category: 'temp',
      groupTitle: 'User temporary files',
      paths: [tempDir],
      defaultLevel: 'safe',
      scanChildren: true,
    },
    {
      id: 'windows-temp',
      category: 'temp',
      groupTitle: 'Windows temporary files',
      paths: [path.win32.join(winDir, 'Temp')],
      defaultLevel: 'safe',
      requiresAdmin: true,
      scanChildren: true,
    },
    {
      id: 'windows-update-cache',
      category: 'windows_update',
      groupTitle: 'Windows Update cache',
      paths: [path.win32.join(winDir, 'SoftwareDistribution', 'Download')],
      defaultLevel: 'safe',
      requiresAdmin: true,
      scanChildren: true,
    },
    {
      id: 'delivery-optimization',
      category: 'delivery_optimization',
      groupTitle: 'Delivery Optimization cache',
      paths: [
        path.win32.join(
          winDir,
          'ServiceProfiles',
          'NetworkService',
          'AppData',
          'Local',
          'Microsoft',
          'Windows',
          'DeliveryOptimization',
          'Cache'
        ),
      ],
      defaultLevel: 'safe',
      requiresAdmin: true,
      scanChildren: true,
    },
    {
      id: 'windows-old',
      category: 'windows_old',
      groupTitle: 'Previous Windows installation (Windows.old)',
      paths: [`${systemDrive}\\Windows.old`],
      defaultLevel: 'balanced',
      requiresAdmin: true,
    },
    {
      id: 'recycle-bin',
      category: 'recycle_bin',
      groupTitle: 'Recycle Bin',
      paths: [`${systemDrive}\\$Recycle.Bin`],
      defaultLevel: 'balanced',
      scanChildren: true,
    },
    {
      id: 'crash-dumps-wer',
      category: 'crash_dumps',
      groupTitle: 'Crash dumps and WER reports',
      paths: [
        path.win32.join(localAppData, 'CrashDumps'),
        path.win32.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
        path.win32.join(localAppData, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
        path.win32.join(winDir, 'Minidump'),
      ],
      defaultLevel: 'safe',
      scanChildren: true,
    },
    {
      id: 'thumbnails-icon-cache',
      category: 'thumbnails',
      groupTitle: 'Thumbnail and icon caches',
      paths: [path.win32.join(localAppData, 'Microsoft', 'Windows', 'Explorer')],
      defaultLevel: 'safe',
      scanChildren: true,
      matchExtensions: ['.db'],
    },
    {
      id: 'browser-caches',
      category: 'browser_cache',
      groupTitle: 'Browser caches (Chrome / Edge / Firefox)',
      paths: [
        path.win32.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'),
        path.win32.join(localAppData, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'),
        path.win32.join(localAppData, 'Mozilla', 'Firefox', 'Profiles'),
      ],
      defaultLevel: 'safe',
    },
    {
      id: 'shader-caches',
      category: 'shader_cache',
      groupTitle: 'GPU & game shader caches (NVIDIA / AMD / DirectX)',
      paths: [
        path.win32.join(localAppData, 'NVIDIA', 'DXCache'),
        path.win32.join(localAppData, 'NVIDIA', 'GLCache'),
        path.win32.join(localAppData, 'AMD', 'DxCache'),
        path.win32.join(localAppData, 'D3DSCache'),
        path.win32.join(localAppData, 'Steam', 'shadercache'),
      ],
      defaultLevel: 'safe',
    },
    {
      id: 'package-caches',
      category: 'package_cache',
      groupTitle: 'Package manager caches',
      paths: [
        path.win32.join(localAppData, 'npm-cache'),
        path.win32.join(appData, 'npm-cache'),
        path.win32.join(localAppData, 'pnpm', 'store'),
        path.win32.join(localAppData, 'Yarn', 'Cache'),
        path.win32.join(localAppData, 'pip', 'Cache'),
        path.win32.join(localAppData, 'uv', 'cache'),
        path.win32.join(userProfile, '.nuget', 'packages'),
        path.win32.join(userProfile, '.cargo', 'registry', 'cache'),
        path.win32.join(userProfile, '.gradle', 'caches'),
        path.win32.join(userProfile, '.m2', 'repository'),
        path.win32.join(localAppData, 'go-build'),
        path.win32.join(tempDir, 'WinGet'),
        path.win32.join(tempDir, 'chocolatey'),
        path.win32.join(systemDrive, 'ProgramData', 'chocolatey', 'cache'),
        path.win32.join(userProfile, 'scoop', 'cache'),
      ],
      defaultLevel: 'safe',
    },
    {
      id: 'docker-wsl-vhdx',
      category: 'virtual_disks',
      groupTitle: 'Docker & WSL virtual disks (report only)',
      paths: [
        path.win32.join(localAppData, 'Docker', 'wsl'),
        path.win32.join(localAppData, 'Packages'),
      ],
      defaultLevel: 'manual',
      reportOnly: true,
      matchExtensions: ['.vhdx'],
      maxDepth: 3,
    },
    {
      id: 'dev-build-artifacts',
      category: 'dev_artifacts',
      groupTitle: 'Old project build outputs (.vs, node_modules, target, dist)',
      paths: env.projectRoots || [],
      defaultLevel: 'aggressive',
      minAgeDays: 30,
      matchNames: ['.vs', 'node_modules', 'target', 'dist', 'build', 'bin', 'obj'],
      maxDepth: 3,
    },
    {
      id: 'old-downloads',
      category: 'old_downloads',
      groupTitle: 'Old Downloads',
      paths: [path.win32.join(userProfile, 'Downloads')],
      defaultLevel: 'balanced',
      minAgeDays: 60,
      scanChildren: true,
    },
    {
      id: 'large-stale-files',
      category: 'large_stale_files',
      groupTitle: 'Large files untouched for 6+ months',
      paths: [path.win32.join(userProfile, 'Downloads')],
      defaultLevel: 'manual',
      minAgeDays: 180,
      minSizeBytes: 250 * 1024 * 1024,
      scanChildren: true,
    },
    {
      id: 'winsxs-dism',
      category: 'winsxs',
      groupTitle: 'Windows Component Store (WinSxS via DISM only)',
      paths: [],
      defaultLevel: 'manual',
      requiresAdmin: true,
      dismOnly: true,
    },
  ];
}

function makeCandidateId(category: string, candidatePath: string): string {
  return `${category}_${crypto.createHash('sha1').update(candidatePath.toLowerCase()).digest('hex').slice(0, 10)}`;
}

function computePathStats(
  targetPath: string,
  attributeReader: FileAttributeReader = readWindowsFileAttributes,
  maxFiles = 5000
): { sizeBytes: number; newestMtimeMs: number; lastUsedMs: number; lastUsedKind: LastUsedKind; isDirectory: boolean; fileCount: number } {
  let sizeBytes = 0;
  let newestMtimeMs = 0;
  let lastUsedMs = 0;
  let lastUsedKind: LastUsedKind = 'changed';
  let isDirectory = false;
  let fileCount = 0;

  try {
    const rootStat = fs.lstatSync(targetPath);
    isDirectory = rootStat.isDirectory();
    if (!isDirectory && rootStat.atimeMs > rootStat.mtimeMs + 60_000) {
      lastUsedMs = rootStat.atimeMs;
      lastUsedKind = 'opened';
    } else {
      lastUsedMs = rootStat.mtimeMs;
    }
  } catch {
    // ignore
  }

  const stack = [targetPath];
  while (stack.length > 0 && fileCount < maxFiles) {
    const current = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(current);
    } catch {
      continue;
    }

    if (stat.isSymbolicLink()) {
      continue;
    }

    if (stat.isFile()) {
      const localBytes = getLocalDiskBytes(current, stat.size, attributeReader);
      if (localBytes <= 0 && stat.size > 0) {
        // Cloud-only placeholder: count 0 local bytes and skip timestamp updates
        continue;
      }
      sizeBytes += localBytes;
      fileCount += 1;
      if (stat.mtimeMs > newestMtimeMs) {
        newestMtimeMs = stat.mtimeMs;
      }
      if (stat.atimeMs > stat.mtimeMs + 60_000 && stat.atimeMs > lastUsedMs) {
        lastUsedMs = stat.atimeMs;
        lastUsedKind = 'opened';
      } else if (stat.mtimeMs > lastUsedMs) {
        lastUsedMs = stat.mtimeMs;
      }
    } else if (stat.isDirectory()) {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        stack.push(path.join(current, entry.name));
      }
    }
  }

  return { sizeBytes, newestMtimeMs, lastUsedMs: lastUsedMs || newestMtimeMs, lastUsedKind, isDirectory, fileCount };
}

function discoverMatchingPaths(
  rootDir: string,
  target: ScanTargetDefinition
): string[] {
  if (!fs.existsSync(rootDir)) return [];

  // Recursive named-folder or extension discovery (e.g. .vs, node_modules, .vhdx)
  if ((target.matchNames && target.matchNames.length > 0) || (target.matchExtensions && !target.scanChildren)) {
    const found: string[] = [];
    const maxDepth = target.maxDepth ?? 3;
    const wantedNames = new Set((target.matchNames || []).map((n) => n.toLowerCase()));
    const wantedExts = new Set((target.matchExtensions || []).map((e) => e.toLowerCase()));

    const walk = (dir: string, depth: number) => {
      if (depth > maxDepth) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        const lower = entry.name.toLowerCase();

        if (entry.isDirectory() && wantedNames.has(lower)) {
          found.push(full);
          continue; // Don't recurse inside matched node_modules / .vs
        }

        if (entry.isFile() && wantedExts.size > 0) {
          const ext = path.extname(lower);
          if (wantedExts.has(ext)) {
            found.push(full);
          }
        } else if (entry.isDirectory()) {
          walk(full, depth + 1);
        }
      }
    };

    walk(rootDir, 1);
    return found;
  }

  // Direct children mode
  if (target.scanChildren) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      return [];
    }
    const wantedExts = target.matchExtensions
      ? new Set(target.matchExtensions.map((e) => e.toLowerCase()))
      : null;

    return entries
      .filter((entry) => {
        if (!wantedExts) return true;
        return wantedExts.has(path.extname(entry.name.toLowerCase()));
      })
      .map((entry) => path.join(rootDir, entry.name));
  }

  return [rootDir];
}

export interface ScanOptions {
  targets: ScanTargetDefinition[];
  nowMs?: number;
  denylistOptions?: DenylistOptions;
  activityGuard?: ActivityGuardOptions;
  attributeReader?: FileAttributeReader;
}

/**
 * Read-only scanner over provided target definitions.
 * Enforces the hard denylist on every discovered path (Pass 1)
 * and attaches quiet lock reasons from the activity guard.
 */
export function scanTargets(options: ScanOptions): ScanResult {
  const nowMs = options.nowMs ?? Date.now();
  const candidates: ScanCandidate[] = [];
  const skippedDenylisted: Array<{ path: string; reason: string }> = [];
  const errors: Array<{ path: string; message: string }> = [];
  const seenPaths = new Set<string>();

  const attributeReader = options.attributeReader ?? readWindowsFileAttributes;

  // Snapshot running processes once per scan so we avoid repeated OS calls.
  let cachedRunningProcesses: Set<string> | null = null;
  const effectiveGuardOptions: ActivityGuardOptions = {
    ...options.activityGuard,
    attributeReader: options.activityGuard?.attributeReader ?? attributeReader,
    runningProcesses:
      options.activityGuard?.runningProcesses ??
      (() => {
        if (cachedRunningProcesses === null) {
          cachedRunningProcesses = getRunningWindowsProcesses();
        }
        return cachedRunningProcesses;
      }),
  };

  for (const target of options.targets) {
    // Special DISM-only virtual entry for WinSxS
    if (target.dismOnly) {
      candidates.push({
        id: makeCandidateId(target.category, 'DISM::WinSxS'),
        path: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
        name: 'WinSxS Component Store Cleanup (DISM)',
        sizeBytes: 0,
        ageDays: 0,
        lastModifiedIso: new Date(nowMs).toISOString(),
        category: target.category,
        groupTitle: target.groupTitle,
        defaultLevel: 'manual',
        requiresAdmin: true,
        reportOnly: false,
        dismOnly: true,
        lockReason: 'Runs official DISM component cleanup only (requires Administrator).',
      });
      continue;
    }

    for (const rootPath of target.paths) {
      let matchedPaths: string[];
      try {
        matchedPaths = discoverMatchingPaths(rootPath, target);
      } catch (err) {
        errors.push({
          path: rootPath,
          message: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      for (const candidatePath of matchedPaths) {
        const key = candidatePath.toLowerCase();
        if (seenPaths.has(key)) continue;
        seenPaths.add(key);

        const guard = checkDenylist(candidatePath, options.denylistOptions);
        if (!guard.allowed) {
          skippedDenylisted.push({
            path: candidatePath,
            reason: guard.reason || 'Blocked by hard denylist.',
          });
          continue;
        }

        // Never include or open cloud-only placeholder files
        if (isCloudPlaceholderPath(candidatePath, attributeReader)) {
          continue;
        }

        const stats = computePathStats(candidatePath, attributeReader);
        if (stats.sizeBytes <= 0 && !target.reportOnly) continue;

        const ageDays =
          stats.newestMtimeMs > 0
            ? Math.max(0, Math.floor((nowMs - stats.newestMtimeMs) / (1000 * 60 * 60 * 24)))
            : 0;

        if (target.minAgeDays !== undefined && ageDays < target.minAgeDays) continue;
        if (target.minSizeBytes !== undefined && stats.sizeBytes < target.minSizeBytes) continue;

        const culpritSummary =
          stats.isDirectory && !target.dismOnly
            ? findCulprit(candidatePath, {
                category: target.category,
                nowMs,
                attributeReader,
              }).summary ?? undefined
            : undefined;

        const activityCheck = target.reportOnly
          ? { blocked: false }
          : checkCandidateActivity(
              {
                path: candidatePath,
                category: target.category,
                reportOnly: Boolean(target.reportOnly),
                dismOnly: false,
              },
              effectiveGuardOptions
            );

        candidates.push({
          id: makeCandidateId(target.category, candidatePath),
          path: candidatePath,
          name: path.basename(candidatePath),
          sizeBytes: stats.sizeBytes,
          ageDays,
          lastModifiedIso: new Date(stats.newestMtimeMs || nowMs).toISOString(),
          lastUsedIso: new Date(stats.lastUsedMs || stats.newestMtimeMs || nowMs).toISOString(),
          lastUsedKind: stats.lastUsedKind,
          culprit: culpritSummary,
          category: target.category,
          groupTitle: target.groupTitle,
          defaultLevel: target.defaultLevel,
          requiresAdmin: Boolean(target.requiresAdmin),
          reportOnly: Boolean(target.reportOnly),
          dismOnly: false,
          lockReason: target.reportOnly
            ? 'Report-only virtual disk (Docker/WSL). Compact or prune manually.'
            : activityCheck.blocked
              ? activityCheck.reason
              : undefined,
        });
      }
    }
  }

  candidates.sort((a, b) => b.sizeBytes - a.sizeBytes);

  const totalReclaimableBytes = candidates
    .filter((c) => !c.reportOnly && !c.dismOnly)
    .reduce((acc, c) => acc + c.sizeBytes, 0);

  return {
    scannedAtIso: new Date(nowMs).toISOString(),
    candidates,
    skippedDenylisted,
    errors,
    totalReclaimableBytes,
  };
}

const LEVEL_RANK: Record<CleanupLevel, number> = {
  safe: 1,
  balanced: 2,
  aggressive: 3,
};

/**
 * Determines whether a candidate should be pre-checked for a given cleanup level.
 * Report-only, DISM-only, locked, or AI-rejected items are NEVER auto-checked.
 */
export function isSelectedForLevel(candidate: ScanCandidate, level: CleanupLevel): boolean {
  if (candidate.reportOnly || candidate.dismOnly || candidate.lockReason) return false;
  if (candidate.defaultLevel === 'manual') return false;
  if (candidate.verdict && !candidate.verdict.safe_to_delete) return false;
  return LEVEL_RANK[candidate.defaultLevel] <= LEVEL_RANK[level];
}
