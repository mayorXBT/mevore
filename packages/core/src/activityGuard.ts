import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  isCloudPlaceholderPath,
  readWindowsFileAttributes,
  type FileAttributeReader,
} from './cloudPlaceholder.js';
import type { ScanCandidate } from './types.js';

export type RunningProcessProvider = () => Set<string>;

export interface FileLockProbeResult {
  locked: boolean;
  reason?: string;
}

export type FileLockProbe = (targetPath: string) => FileLockProbeResult;

export interface GitCommandResult {
  ok: boolean;
  stdout: string;
}

export type GitStatusRunner = (repoRoot: string, args: string[]) => GitCommandResult;

export interface ActivityGuardOptions {
  /** Override running process snapshot provider (returns lowercase process names, e.g. "chrome.exe"). */
  runningProcesses?: RunningProcessProvider;
  /** Override file-lock probe for tests or platform integrations. */
  fileLockProbe?: FileLockProbe;
  /** Override read-only git command runner for tests. */
  gitStatusRunner?: GitStatusRunner;
  /** Optional Windows NTFS attribute reader so cloud-only placeholders are never opened. */
  attributeReader?: FileAttributeReader;
  /** Set false to disable activity guard checks. Defaults to true. */
  enabled?: boolean;
}

export type ActivityBlockKind = 'browser_running' | 'dirty_git' | 'file_locked';

export interface ActivityGuardResult {
  blocked: boolean;
  kind?: ActivityBlockKind;
  reason?: string;
}

interface BrowserMatch {
  exe: string;
  displayName: string;
}

const BROWSER_CACHE_SIGNATURES: Array<{ pattern: RegExp; exe: string; displayName: string }> = [
  { pattern: /[/\\]google[/\\]chrome[/\\]/i, exe: 'chrome.exe', displayName: 'Chrome' },
  { pattern: /[/\\]microsoft[/\\]edge[/\\]/i, exe: 'msedge.exe', displayName: 'Edge' },
  { pattern: /[/\\]mozilla[/\\]firefox[/\\]/i, exe: 'firefox.exe', displayName: 'Firefox' },
];

export function detectOwningBrowser(targetPath: string): BrowserMatch | null {
  for (const sig of BROWSER_CACHE_SIGNATURES) {
    if (sig.pattern.test(targetPath)) {
      return { exe: sig.exe, displayName: sig.displayName };
    }
  }
  return null;
}

/**
 * Returns a lowercase set of currently running Windows process image names (e.g. "chrome.exe").
 * On non-Windows platforms or if tasklist fails, returns an empty set without throwing.
 */
export function getRunningWindowsProcesses(): Set<string> {
  if (process.platform !== 'win32') {
    return new Set();
  }
  try {
    const out = execFileSync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const names = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('"')) continue;
      const endQuote = trimmed.indexOf('"', 1);
      if (endQuote > 1) {
        names.add(trimmed.slice(1, endQuote).toLowerCase());
      }
    }
    return names;
  } catch {
    return new Set();
  }
}

/**
 * Walks up from `targetPath` to locate an enclosing Git repository or Git worktree root
 * (identified by a `.git` directory or `.git` file). Returns null if not inside a Git repo.
 */
export function findGitRoot(targetPath: string): string | null {
  let current: string;
  try {
    const stat = fs.lstatSync(targetPath);
    current = stat.isDirectory() ? targetPath : path.dirname(targetPath);
  } catch {
    return null;
  }

  let prev = '';
  while (current && current !== prev) {
    const dotGit = path.join(current, '.git');
    try {
      fs.lstatSync(dotGit);
      return current;
    } catch {
      // keep walking up
    }
    prev = current;
    current = path.dirname(current);
  }

  return null;
}

function defaultGitRunner(repoRoot: string, args: string[]): GitCommandResult {
  try {
    const stdout = execFileSync('git', ['-C', repoRoot, ...args], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return { ok: true, stdout };
  } catch {
    return { ok: false, stdout: '' };
  }
}

/**
 * Runs read-only Git checks on `repoRoot` and refuses deletion if uncommitted changes,
 * untracked files, or unpushed commits exist.
 */
export function checkGitWorktreeClean(
  repoRoot: string,
  runner: GitStatusRunner = defaultGitRunner
): ActivityGuardResult {
  const status = runner(repoRoot, ['status', '--porcelain']);
  if (!status.ok) {
    return {
      blocked: true,
      kind: 'dirty_git',
      reason: 'Unable to verify Git repository status — skipped for safety',
    };
  }

  const lines = status.stdout
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);

  if (lines.length > 0) {
    const hasTrackedChanges = lines.some((l) => !l.startsWith('??'));
    return {
      blocked: true,
      kind: 'dirty_git',
      reason: hasTrackedChanges
        ? 'Git repository has uncommitted changes — commit or stash before cleaning'
        : 'Git repository has untracked files — review before cleaning',
    };
  }

  // Check for unpushed commits when an upstream branch is configured.
  const ahead = runner(repoRoot, ['rev-list', '--count', '@{u}..HEAD']);
  if (ahead.ok) {
    const count = Number.parseInt(ahead.stdout.trim(), 10);
    if (Number.isFinite(count) && count > 0) {
      return {
        blocked: true,
        kind: 'dirty_git',
        reason: `Git repository has ${count} unpushed ${count === 1 ? 'commit' : 'commits'} — push before cleaning`,
      };
    }
  }

  return { blocked: false };
}

function isLockErrno(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EBUSY' || code === 'ETXTBSY' || code === 'EPERM' || code === 'EACCES';
}

function probeSingleFile(
  filePath: string,
  attributeReader: FileAttributeReader
): FileLockProbeResult {
  if (isCloudPlaceholderPath(filePath, attributeReader)) {
    return { locked: false };
  }
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      return { locked: false };
    }
    // Skip read-only files so POSIX mode 0444 does not trigger false EACCES positives
    if ((stat.mode & 0o200) === 0) {
      return { locked: false };
    }
    const fd = fs.openSync(filePath, 'r+');
    fs.closeSync(fd);
    return { locked: false };
  } catch (err) {
    if (isLockErrno(err)) {
      return {
        locked: true,
        reason: 'In use by another app — close it to clean',
      };
    }
    return { locked: false };
  }
}

/**
 * Non-destructive handle probe for files and directories.
 * Never modifies file contents, never opens cloud-only placeholders, and never throws raw filesystem errors.
 */
export function probePathLock(
  targetPath: string,
  maxSampleFiles = 24,
  attributeReader: FileAttributeReader = readWindowsFileAttributes
): FileLockProbeResult {
  let rootStat: fs.Stats;
  try {
    rootStat = fs.lstatSync(targetPath);
  } catch {
    return { locked: false };
  }

  if (rootStat.isSymbolicLink()) {
    return { locked: false };
  }

  if (rootStat.isFile()) {
    return probeSingleFile(targetPath, attributeReader);
  }

  if (!rootStat.isDirectory()) {
    return { locked: false };
  }

  const stack = [targetPath];
  let checked = 0;

  while (stack.length > 0 && checked < maxSampleFiles) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch (err) {
      if (isLockErrno(err)) {
        return {
          locked: true,
          reason: 'Folder is in use or access-restricted — close active apps to clean',
        };
      }
      continue;
    }

    for (const entry of entries) {
      if (checked >= maxSampleFiles) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(current, entry.name);
      if (entry.isFile()) {
        checked += 1;
        const probe = probeSingleFile(full, attributeReader);
        if (probe.locked) {
          return probe;
        }
      } else if (entry.isDirectory()) {
        stack.push(full);
      }
    }
  }

  return { locked: false };
}

/**
 * Evaluates whether a scan candidate is currently active or protected by a live safety guard:
 * 1. Owning browser is running (for browser caches)
 * 2. Candidate lies inside a Git repository/worktree with uncommitted, untracked, or unpushed work
 * 3. Active file lock detected by non-destructive probe
 */
export function checkCandidateActivity(
  candidate: Pick<ScanCandidate, 'path' | 'category' | 'reportOnly' | 'dismOnly'>,
  options: ActivityGuardOptions = {}
): ActivityGuardResult {
  if (options.enabled === false || candidate.reportOnly || candidate.dismOnly) {
    return { blocked: false };
  }

  // 1. Running browser check
  const browser = detectOwningBrowser(candidate.path);
  if (browser && (candidate.category === 'browser_cache' || browser !== null)) {
    const running = options.runningProcesses ? options.runningProcesses() : getRunningWindowsProcesses();
    if (running.has(browser.exe)) {
      return {
        blocked: true,
        kind: 'browser_running',
        reason: `${browser.displayName} is running — close it to clean this cache`,
      };
    }
  }

  // 2. Read-only dirty-git check
  const gitRoot = findGitRoot(candidate.path);
  if (gitRoot) {
    const gitCheck = checkGitWorktreeClean(gitRoot, options.gitStatusRunner);
    if (gitCheck.blocked) {
      return gitCheck;
    }
  }

  // 3. Non-destructive file-lock probe
  const lockProbe =
    options.fileLockProbe ??
    ((p: string) => probePathLock(p, 24, options.attributeReader ?? readWindowsFileAttributes));
  const lock = lockProbe(candidate.path);
  if (lock.locked) {
    return {
      blocked: true,
      kind: 'file_locked',
      reason: lock.reason || 'In use by another app — close it to clean',
    };
  }

  return { blocked: false };
}
