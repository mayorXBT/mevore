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
