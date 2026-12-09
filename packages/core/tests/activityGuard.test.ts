import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkCandidateActivity } from '../src/activityGuard.js';
import { readJournalEntries } from '../src/deleter.js';
import { isSelectedForLevel, scanTargets } from '../src/scanner.js';
import { ScanSessionStore } from '../src/session.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-guard-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: string[]): void {
  execFileSync('git', args, {
    cwd,
    stdio: 'pipe',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
}

function makeCandidate(overrides: Partial<ScanCandidate> & { id: string; path: string }): ScanCandidate {
  return {
    name: path.basename(overrides.path),
    sizeBytes: 1024,
    ageDays: 45,
    lastModifiedIso: '2026-10-01T00:00:00.000Z',
    category: 'temp',
    groupTitle: 'User temporary files',
    defaultLevel: 'safe',
    requiresAdmin: false,
    reportOnly: false,
    dismOnly: false,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('activityGuard', () => {
  it('locks Chrome, Edge, and Firefox caches when the owning browser is running', () => {
    const chromeCache = 'C:\\Users\\demo\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Cache';
    const edgeCache = 'C:\\Users\\demo\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default\\Cache';
    const firefoxCache = 'C:\\Users\\demo\\AppData\\Local\\Mozilla\\Firefox\\Profiles\\abc.default';

    const chromeRunning = checkCandidateActivity(
      { path: chromeCache, category: 'browser_cache', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(['chrome.exe']), fileLockProbe: () => ({ locked: false }) }
    );
    expect(chromeRunning.blocked).toBe(true);
    expect(chromeRunning.kind).toBe('browser_running');
    expect(chromeRunning.reason).toBe('Chrome is running — close it to clean this cache');

    const edgeRunning = checkCandidateActivity(
      { path: edgeCache, category: 'browser_cache', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(['msedge.exe']), fileLockProbe: () => ({ locked: false }) }
    );
    expect(edgeRunning.blocked).toBe(true);
    expect(edgeRunning.kind).toBe('browser_running');
    expect(edgeRunning.reason).toContain('Edge is running');

    const firefoxRunning = checkCandidateActivity(
      { path: firefoxCache, category: 'browser_cache', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(['firefox.exe']), fileLockProbe: () => ({ locked: false }) }
    );
    expect(firefoxRunning.blocked).toBe(true);
    expect(firefoxRunning.kind).toBe('browser_running');
    expect(firefoxRunning.reason).toContain('Firefox is running');

    const noneRunning = checkCandidateActivity(
      { path: chromeCache, category: 'browser_cache', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(['notepad.exe']), fileLockProbe: () => ({ locked: false }) }
    );
    expect(noneRunning.blocked).toBe(false);
  });

  it('refuses deletion when a candidate directory is inside a Git repo with uncommitted changes or untracked files', () => {
    const repoDir = createTempDir('mevore-git-dirty-');
    runGit(repoDir, ['init']);
    fs.writeFileSync(path.join(repoDir, 'README.md'), 'initial\n');
    runGit(repoDir, ['add', 'README.md']);
    runGit(repoDir, ['commit', '-m', 'init']);

    const buildDir = path.join(repoDir, 'dist');
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(path.join(buildDir, 'bundle.js'), 'console.log(1);');

    // Untracked file inside repo makes worktree dirty
    const untrackedCheck = checkCandidateActivity(
      { path: buildDir, category: 'dev_artifacts', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) }
    );
    expect(untrackedCheck.blocked).toBe(true);
    expect(untrackedCheck.kind).toBe('dirty_git');
    expect(untrackedCheck.reason?.toLowerCase()).toContain('git');

    // Ignore dist and modify tracked file -> uncommitted changes
    fs.writeFileSync(path.join(repoDir, '.gitignore'), 'dist/\n');
    runGit(repoDir, ['add', '.gitignore']);
    runGit(repoDir, ['commit', '-m', 'ignore dist']);

    const cleanCheck = checkCandidateActivity(
      { path: buildDir, category: 'dev_artifacts', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) }
    );
    expect(cleanCheck.blocked).toBe(false);

    fs.writeFileSync(path.join(repoDir, 'README.md'), 'modified\n');
    const modifiedCheck = checkCandidateActivity(
      { path: buildDir, category: 'dev_artifacts', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) }
    );
    expect(modifiedCheck.blocked).toBe(true);
    expect(modifiedCheck.kind).toBe('dirty_git');
    expect(modifiedCheck.reason).toContain('uncommitted');
  });

  it('refuses deletion when a Git repo has unpushed commits ahead of its upstream', () => {
    const baseDir = createTempDir('mevore-git-upstream-');
    const remoteDir = path.join(baseDir, 'remote.git');
    const localDir = path.join(baseDir, 'local');
    fs.mkdirSync(remoteDir, { recursive: true });
    runGit(remoteDir, ['init', '--bare']);

    runGit(baseDir, ['clone', remoteDir, localDir]);
    fs.writeFileSync(path.join(localDir, '.gitignore'), 'dist/\n');
    fs.writeFileSync(path.join(localDir, 'app.ts'), 'export const x = 1;\n');
    runGit(localDir, ['add', '.']);
    runGit(localDir, ['commit', '-m', 'initial']);
    runGit(localDir, ['push', '-u', 'origin', 'HEAD']);

    const distDir = path.join(localDir, 'dist');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(distDir, 'out.js'), 'ok');

    // Synced with upstream -> allowed
    const synced = checkCandidateActivity(
      { path: distDir, category: 'dev_artifacts', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) }
    );
    expect(synced.blocked).toBe(false);

    // Local commit not pushed -> blocked
    fs.writeFileSync(path.join(localDir, 'app.ts'), 'export const x = 2;\n');
    runGit(localDir, ['add', 'app.ts']);
    runGit(localDir, ['commit', '-m', 'local unpushed work']);

    const unpushed = checkCandidateActivity(
      { path: distDir, category: 'dev_artifacts', reportOnly: false, dismOnly: false },
      { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) }
    );
    expect(unpushed.blocked).toBe(true);
    expect(unpushed.kind).toBe('dirty_git');
    expect(unpushed.reason).toContain('unpushed');
  }, 15_000);

  it('surfaces a quiet lock reason when the file-lock probe reports an active lock', () => {
    const dir = createTempDir('mevore-lock-');
    const filePath = path.join(dir, 'active.log');
    fs.writeFileSync(filePath, 'running');

    const result = checkCandidateActivity(
      { path: filePath, category: 'temp', reportOnly: false, dismOnly: false },
      {
        runningProcesses: () => new Set(),
        fileLockProbe: () => ({ locked: true, reason: 'In use by another app — close it to clean' }),
      }
    );
    expect(result.blocked).toBe(true);
    expect(result.kind).toBe('file_locked');
    expect(result.reason).toBe('In use by another app — close it to clean');
  });

  it('attaches lockReason during scanTargets and prevents auto-selection', () => {
    const root = createTempDir('mevore-scan-guard-');
    const fakeProfile = path.join(root, 'User');
    const chromeCache = path.join(fakeProfile, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache');
    fs.mkdirSync(chromeCache, { recursive: true });
    fs.writeFileSync(path.join(chromeCache, 'data_1'), 'x'.repeat(2048));

    const scan = scanTargets({
      targets: [
        {
          id: 'browser-caches',
          category: 'browser_cache',
          groupTitle: 'Browser caches',
          paths: [chromeCache],
          defaultLevel: 'safe',
        },
      ],
      denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
      activityGuard: {
        runningProcesses: () => new Set(['chrome.exe']),
        fileLockProbe: () => ({ locked: false }),
      },
    });

    expect(scan.candidates).toHaveLength(1);
    expect(scan.candidates[0].lockReason).toBe('Chrome is running — close it to clean this cache');
    expect(isSelectedForLevel(scan.candidates[0], 'safe')).toBe(false);
    expect(isSelectedForLevel(scan.candidates[0], 'aggressive')).toBe(false);
  });

  it('re-checks activity guard inside ScanSessionStore immediately before delete', async () => {
    const root = createTempDir('mevore-session-guard-');
    const fakeProfile = path.join(root, 'User');
    const chromeCache = path.join(fakeProfile, 'AppData', 'Local', 'Google', 'Chrome', 'User Data', 'Default', 'Cache');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.mkdirSync(chromeCache, { recursive: true });
    fs.writeFileSync(path.join(chromeCache, 'data_1'), 'cache-data');

    // At scan time, Chrome was NOT running so candidate had no lockReason.
    const candidate = makeCandidate({
      id: 'browser_chrome_1',
      path: chromeCache,
      category: 'browser_cache',
      groupTitle: 'Browser caches',
      sizeBytes: 10,
    });

    const store = new ScanSessionStore();
    store.recordScan([candidate]);

    // Before delete, Chrome starts running!
    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['browser_chrome_1'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
        activityGuard: {
          runningProcesses: () => new Set(['chrome.exe']),
          fileLockProbe: () => ({ locked: false }),
        },
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(summary.freedBytes).toBe(0);
    expect(summary.results).toHaveLength(1);
    expect(summary.results[0].status).toBe('blocked_policy');
    expect(summary.results[0].reason).toBe('Chrome is running — close it to clean this cache');
    expect(fs.existsSync(path.join(chromeCache, 'data_1'))).toBe(true);

    const journal = readJournalEntries(journalPath);
    expect(journal).toHaveLength(1);
    expect(journal[0].status).toBe('blocked_policy');
    expect(journal[0].reason).toBe('Chrome is running — close it to clean this cache');
  });
});
