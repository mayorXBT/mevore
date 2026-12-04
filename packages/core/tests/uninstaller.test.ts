import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournalEntries } from '../src/deleter.js';
import type { InstalledApp } from '../src/types.js';
import {
  cleanupAppLeftovers,
  isAllowedUserRegistryKey,
  runAppUninstaller,
  UninstallSessionStore,
} from '../src/uninstaller.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-uninst-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const sampleApp: InstalledApp = {
  id: 'app_sample',
  name: 'SampleTool',
  publisher: 'Sample Corp',
  version: '2.0.0',
  installLocation: 'C:\\Users\\demo\\AppData\\Local\\SampleTool',
  uninstallString: '"C:\\Users\\demo\\AppData\\Local\\SampleTool\\uninstall.exe"',
  estimatedSizeBytes: 50 * 1024 * 1024,
  lastUsedIso: null,
  daysSinceUsed: 90,
  isProtectedSystemApp: false,
  leftovers: [],
};

const protectedApp: InstalledApp = {
  ...sampleApp,
  id: 'app_ms_vcredist',
  name: 'Microsoft Visual C++ 2022',
  publisher: 'Microsoft Corporation',
  isProtectedSystemApp: true,
};

describe('guided uninstaller (two-stage)', () => {
  it('refuses protected system apps and publishers in Stage 1', async () => {
    const root = createTempDir();
    const runner = vi.fn();
    const res = await runAppUninstaller(
      {
        app: protectedApp,
        appData: path.join(root, 'Roaming'),
        localAppData: path.join(root, 'Local'),
        dryRun: false,
      },
      { uninstallRunner: runner }
    );
    expect(res.ok).toBe(false);
    expect(res.reason.toLowerCase()).toContain('protected');
    expect(runner).not.toHaveBeenCalled();
  });

  it('simulates Stage 1 and Stage 2 in dryRun and demo modes without side effects', async () => {
    const root = createTempDir();
    const appData = path.join(root, 'Roaming');
    const localAppData = path.join(root, 'Local');
    const leftoverDir = path.join(appData, 'SampleTool');
    fs.mkdirSync(leftoverDir, { recursive: true });
    fs.writeFileSync(path.join(leftoverDir, 'cache.dat'), 'abc');

    const uninstallRunner = vi.fn();
    const stage1 = await runAppUninstaller(
      { app: sampleApp, appData, localAppData, dryRun: true },
      { uninstallRunner }
    );
    expect(stage1.ok).toBe(true);
    expect(stage1.simulated).toBe(true);
    expect(uninstallRunner).not.toHaveBeenCalled();
    expect(stage1.remainingLeftovers.some((l) => l.location === leftoverDir)).toBe(true);

    const recycleFn = vi.fn();
    const regRunner = vi.fn();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const stage2 = await cleanupAppLeftovers(
      {
        app: sampleApp,
        leftovers: [
          { kind: 'appdata', location: leftoverDir, sizeBytes: 3, safePreviewNote: 'folder' },
          { kind: 'registry', location: 'HKCU\\Software\\SampleTool', sizeBytes: 0, safePreviewNote: 'reg' },
        ],
        backupDir: path.join(root, 'backups'),
        journalPath,
        dryRun: true,
      },
      {
        recycleFn,
        regRunner,
        denylistOptions: { userProfile: root, systemDrive: 'C:' },
      }
    );

    expect(stage2.ok).toBe(true);
    expect(recycleFn).not.toHaveBeenCalled();
    expect(regRunner).not.toHaveBeenCalled();
    expect(readJournalEntries(journalPath)).toHaveLength(2);
  });

  it('enforces HKCU\\Software\\* only and never allows HKLM or system keys', () => {
    expect(isAllowedUserRegistryKey('HKCU\\Software\\SampleTool')).toBe(true);
    expect(isAllowedUserRegistryKey('HKLM\\Software\\SampleTool')).toBe(false);
    expect(isAllowedUserRegistryKey('HKCU\\Software\\Microsoft\\Windows')).toBe(false);
    expect(isAllowedUserRegistryKey('HKCU\\Environment')).toBe(false);
  });

  it('backs up HKCU key to timestamped .reg before deleting and recycles confirmed AppData folders', async () => {
    const root = createTempDir();
    const appData = path.join(root, 'Roaming');
    const leftoverDir = path.join(appData, 'SampleTool');
    const backupDir = path.join(root, 'backups');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.mkdirSync(leftoverDir, { recursive: true });
    fs.writeFileSync(path.join(leftoverDir, 'data.bin'), '1234');

    const callOrder: string[] = [];
    const recycleFn = vi.fn().mockImplementation(async (p: string) => {
      callOrder.push(`recycle:${p}`);
    });
    const regRunner = vi.fn().mockImplementation(async (args: string[]) => {
      callOrder.push(`reg:${args[0]}`);
      if (args[0] === 'export') {
        // Simulate reg.exe writing the backup file
        fs.writeFileSync(args[2], 'Windows Registry Editor Version 5.00\r\n', 'utf8');
      }
      return { ok: true, output: 'The operation completed successfully.' };
    });

    const summary = await cleanupAppLeftovers(
      {
        app: sampleApp,
        leftovers: [
          { kind: 'appdata', location: leftoverDir, sizeBytes: 4, safePreviewNote: 'folder' },
          { kind: 'registry', location: 'HKCU\\Software\\SampleTool', sizeBytes: 0, safePreviewNote: 'reg' },
          { kind: 'registry', location: 'HKLM\\Software\\SampleTool', sizeBytes: 0, safePreviewNote: 'blocked' },
        ],
        backupDir,
        journalPath,
        dryRun: false,
      },
      {
        recycleFn,
        regRunner,
        denylistOptions: { userProfile: root, systemDrive: 'C:' },
      }
    );

    expect(summary.ok).toBe(true);
    expect(recycleFn).toHaveBeenCalledWith(leftoverDir);
    expect(callOrder).toEqual([`recycle:${leftoverDir}`, 'reg:export', 'reg:delete']);
    expect(summary.backupFiles).toHaveLength(1);
    expect(fs.existsSync(summary.backupFiles[0])).toBe(true);
    expect(summary.results.find((r) => r.path === 'HKLM\\Software\\SampleTool')?.status).toBe('blocked_policy');
    expect(readJournalEntries(journalPath)).toHaveLength(3);
  });
});

describe('UninstallSessionStore main-process trust boundary', () => {
  it('rejects unknown appId in Stage 1 and Stage 2 and journals blocked_policy', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const store = new UninstallSessionStore();
    store.recordApps([sampleApp]);

    const uninstallRunner = vi.fn();
    const s1 = await store.executeStage1(
      {
        appId: 'forged_unknown_app',
        appData: path.join(root, 'Roaming'),
        localAppData: path.join(root, 'Local'),
        journalPath,
        dryRun: false,
      },
      { uninstallRunner }
    );
    expect(s1.ok).toBe(false);
    expect(s1.reason).toContain('not in the latest installed apps scan');
    expect(uninstallRunner).not.toHaveBeenCalled();

    const recycleFn = vi.fn();
    const regRunner = vi.fn();
    const s2 = await store.executeStage2(
      {
        appId: 'forged_unknown_app',
        leftoverIds: ['forged_leftover_1'],
        backupDir: path.join(root, 'backups'),
        journalPath,
        dryRun: false,
      },
      { recycleFn, regRunner }
    );
    expect(s2.ok).toBe(false);
    expect(s2.results[0].status).toBe('blocked_policy');
    expect(recycleFn).not.toHaveBeenCalled();
    expect(regRunner).not.toHaveBeenCalled();

    const entries = readJournalEntries(journalPath);
    expect(entries.length).toBeGreaterThanOrEqual(2);
    expect(entries.every((e) => e.status === 'blocked_policy')).toBe(true);
  });

  it('ignores forged uninstall commands mutated after scan and uses only stored main-process record', async () => {
    const root = createTempDir();
    const appData = path.join(root, 'Roaming');
    const localAppData = path.join(root, 'Local');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    const mutableApp: InstalledApp = {
      ...sampleApp,
      uninstallString: '"C:\\Users\\demo\\AppData\\Local\\SampleTool\\uninstall.exe"',
      leftovers: [],
    };
    const store = new UninstallSessionStore();
    store.recordApps([mutableApp]);

    // Simulate a compromised caller mutating the uninstallString after scan
    mutableApp.uninstallString = 'cmd.exe /c del /f /q C:\\Windows\\System32\\*';

    const uninstallRunner = vi.fn().mockResolvedValue({ ok: true, detail: 'Uninstalled.' });
    const res = await store.executeStage1(
      {
        appId: mutableApp.id,
        appData,
        localAppData,
        journalPath,
        dryRun: false,
      },
      { uninstallRunner }
    );

    expect(res.ok).toBe(true);
    expect(uninstallRunner).toHaveBeenCalledTimes(1);
    expect(uninstallRunner).toHaveBeenCalledWith(
      '"C:\\Users\\demo\\AppData\\Local\\SampleTool\\uninstall.exe"'
    );
    expect(uninstallRunner).not.toHaveBeenCalledWith(mutableApp.uninstallString);
  });

  it('rejects unknown leftoverIds and ignores forged folder paths or registry keys', async () => {
    const root = createTempDir();
    const appData = path.join(root, 'Roaming');
    const legitimateDir = path.join(appData, 'SampleTool');
    const forgedDir = path.join(appData, 'OtherAppKeepMe');
    const backupDir = path.join(root, 'backups');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(legitimateDir, { recursive: true });
    fs.mkdirSync(forgedDir, { recursive: true });
    fs.writeFileSync(path.join(legitimateDir, 'cache.dat'), 'old');
    fs.writeFileSync(path.join(forgedDir, 'keep.dat'), 'important');

    const appWithLeftovers: InstalledApp = {
      ...sampleApp,
      leftovers: [
        {
          id: 'lo_folder_1',
          kind: 'appdata',
          location: legitimateDir,
          sizeBytes: 3,
          safePreviewNote: 'folder',
        },
        {
          id: 'lo_reg_1',
          kind: 'registry',
          location: 'HKCU\\Software\\SampleTool',
          sizeBytes: 0,
          safePreviewNote: 'reg',
        },
      ],
    };

    const store = new UninstallSessionStore();
    store.recordApps([appWithLeftovers]);

    // Mutate caller's leftover objects with forged folder path and forged HKLM key
    appWithLeftovers.leftovers[0].location = forgedDir;
    appWithLeftovers.leftovers[1].location = 'HKLM\\Software\\Microsoft\\Windows';

    const recycleFn = vi.fn().mockResolvedValue(undefined);
    const regRunner = vi.fn().mockImplementation(async (args: string[]) => {
      if (args[0] === 'export') {
        fs.writeFileSync(args[2], 'Windows Registry Editor Version 5.00\r\n', 'utf8');
      }
      return { ok: true, output: 'ok' };
    });

    const summary = await store.executeStage2(
      {
        appId: appWithLeftovers.id,
        leftoverIds: ['lo_folder_1', 'lo_reg_1', 'forged_id_not_in_scan'],
        backupDir,
        journalPath,
        dryRun: false,
      },
      {
        recycleFn,
        regRunner,
        denylistOptions: { userProfile: root, systemDrive: 'C:' },
      }
    );

    // Must recycle ONLY the stored legitimateDir, never forgedDir
    expect(recycleFn).toHaveBeenCalledTimes(1);
    expect(recycleFn).toHaveBeenCalledWith(legitimateDir);
    expect(recycleFn).not.toHaveBeenCalledWith(forgedDir);

    // Must export & delete ONLY the stored HKCU key, never HKLM
    expect(regRunner).toHaveBeenCalledWith(expect.arrayContaining(['export', 'HKCU\\Software\\SampleTool']));
    expect(regRunner).toHaveBeenCalledWith(expect.arrayContaining(['delete', 'HKCU\\Software\\SampleTool']));
    expect(regRunner).not.toHaveBeenCalledWith(expect.arrayContaining(['HKLM\\Software\\Microsoft\\Windows']));

    // Unknown leftoverId must be refused and journaled as blocked_policy
    const unknownRes = summary.results.find((r) => r.id === 'forged_id_not_in_scan');
    expect(unknownRes?.status).toBe('blocked_policy');
    expect(readJournalEntries(journalPath)).toHaveLength(3);
  });

  it('blocks a leftover folder swapped to a protected directory via symlink/junction after scan', async () => {
    const root = createTempDir();
    const fakeDocs = path.join(root, 'Documents');
    const leftoverDir = path.join(root, 'AppData', 'Roaming', 'SampleTool');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(fakeDocs, { recursive: true });
    fs.writeFileSync(path.join(fakeDocs, 'keep.txt'), 'secret');
    fs.mkdirSync(leftoverDir, { recursive: true });
    fs.writeFileSync(path.join(leftoverDir, 'a.tmp'), 'tmp');

    const store = new UninstallSessionStore();
    store.recordApps([
      {
        ...sampleApp,
        leftovers: [
          {
            id: 'lo_swap_1',
            kind: 'appdata',
            location: leftoverDir,
            sizeBytes: 3,
            safePreviewNote: 'folder',
          },
        ],
      },
    ]);

    // Swap leftoverDir with symlink/junction to protected Documents
    fs.rmSync(leftoverDir, { recursive: true, force: true });
    fs.symlinkSync(fakeDocs, leftoverDir, process.platform === 'win32' ? 'junction' : 'dir');

    const recycleFn = vi.fn();
    const summary = await store.executeStage2(
      {
        appId: sampleApp.id,
        leftoverIds: ['lo_swap_1'],
        backupDir: path.join(root, 'backups'),
        journalPath,
        dryRun: false,
      },
      {
        recycleFn,
        denylistOptions: { userProfile: root, systemDrive: 'C:' },
      }
    );

    expect(recycleFn).not.toHaveBeenCalled();
    expect(summary.results[0].status).toBe('blocked_denylist');
    expect(fs.existsSync(path.join(fakeDocs, 'keep.txt'))).toBe(true);
  });
});
