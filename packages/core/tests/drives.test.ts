import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDenylist } from '../src/denylist.js';
import {
  buildSecondaryDriveTargets,
  listWindowsDrives,
  type WindowsDriveInfo,
} from '../src/drives.js';
import { scanTargets } from '../src/scanner.js';
import { FreeSpaceWatcher } from '../src/watcher.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-drive-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('multi-drive support', () => {
  it('lists fixed and removable volumes via injectable provider with system drive first', async () => {
    const fakeDrives: WindowsDriveInfo[] = [
      {
        drive: 'E:\\',
        label: 'USB Backup',
        kind: 'removable',
        totalBytes: 128 * 1024 ** 3,
        freeBytes: 80 * 1024 ** 3,
        usedBytes: 48 * 1024 ** 3,
        isSystemDrive: false,
      },
      {
        drive: 'C:\\',
        label: 'Windows',
        kind: 'fixed',
        totalBytes: 512 * 1024 ** 3,
        freeBytes: 34 * 1024 ** 3,
        usedBytes: 478 * 1024 ** 3,
        isSystemDrive: true,
      },
      {
        drive: 'D:\\',
        label: 'Games',
        kind: 'fixed',
        totalBytes: 1000 * 1024 ** 3,
        freeBytes: 220 * 1024 ** 3,
        usedBytes: 780 * 1024 ** 3,
        isSystemDrive: false,
      },
    ];

    const drives = await listWindowsDrives({ provider: async () => fakeDrives });
    expect(drives.map((d) => d.drive)).toEqual(['C:\\', 'D:\\', 'E:\\']);
    expect(drives[0].isSystemDrive).toBe(true);
  });

  it('enforces hard denylist on secondary volumes (drive roots, System Volume Information, Windows, Program Files)', () => {
    const opts = { userProfile: 'C:\\Users\\demo', systemDrive: 'C:', skipRealpath: true };
    expect(checkDenylist('D:\\', opts).allowed).toBe(false);
    expect(checkDenylist('D:\\System Volume Information\\tracking.log', opts).allowed).toBe(false);
    expect(checkDenylist('D:\\Windows\\System32\\kernel32.dll', opts).allowed).toBe(false);
    expect(checkDenylist('D:\\Program Files\\SomeApp\\app.exe', opts).allowed).toBe(false);
    expect(checkDenylist('D:\\Program Files (x86)\\Legacy\\app.exe', opts).allowed).toBe(false);
    expect(checkDenylist('E:\\Boot\\BCD', opts).allowed).toBe(false);

    // Legitimate secondary-drive cache / project artifacts remain allowed
    expect(checkDenylist('D:\\SteamLibrary\\steamapps\\shadercache\\12345', opts).allowed).toBe(true);
    expect(checkDenylist('D:\\Projects\\old-app\\node_modules', opts).allowed).toBe(true);
  });

  it('builds and scans secondary-drive targets on a fixture volume', () => {
    const fakeVolume = createTempDir('mevore-vol-d-');
    const shaderDir = path.join(fakeVolume, 'SteamLibrary', 'steamapps', 'shadercache', '730');
    const oldNodeModules = path.join(fakeVolume, 'Projects', 'legacy-web', 'node_modules');
    fs.mkdirSync(shaderDir, { recursive: true });
    fs.mkdirSync(oldNodeModules, { recursive: true });

    const shaderFile = path.join(shaderDir, 'dx11.cache');
    const pkgFile = path.join(oldNodeModules, 'index.js');
    fs.writeFileSync(shaderFile, 's'.repeat(4096));
    fs.writeFileSync(pkgFile, 'p'.repeat(4096));

    // Backdate node_modules to 60 days ago so aggressive dev_artifacts picks it up
    const oldTime = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    fs.utimesSync(pkgFile, oldTime, oldTime);

    const targets = buildSecondaryDriveTargets(fakeVolume);
    const result = scanTargets({
      targets,
      denylistOptions: { userProfile: 'C:\\Users\\demo', systemDrive: 'C:' },
      activityGuard: { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) },
    });

    const paths = result.candidates.map((c) => c.path);
    expect(paths.some((p) => p.includes('shadercache'))).toBe(true);
    expect(paths.some((p) => p.endsWith('node_modules'))).toBe(true);
  });

  it('allows FreeSpaceWatcher to switch monitored drive dynamically', async () => {
    const calls: string[] = [];
    const watcher = new FreeSpaceWatcher({
      drive: 'C:\\',
      thresholdGb: 50,
      provider: async (drive) => {
        calls.push(drive);
        return {
          drive,
          totalBytes: 500 * 1024 ** 3,
          freeBytes: drive === 'D:\\' ? 10 * 1024 ** 3 : 200 * 1024 ** 3,
          usedBytes: drive === 'D:\\' ? 490 * 1024 ** 3 : 300 * 1024 ** 3,
          checkedAtIso: new Date().toISOString(),
        };
      },
      onLowSpace: () => {},
    });

    const first = await watcher.checkOnce(1000);
    expect(first.lowSpaceTriggered).toBe(false);

    watcher.setDrive('D:\\');
    const second = await watcher.checkOnce(2000);
    expect(second.snapshot.drive).toBe('D:\\');
    expect(second.lowSpaceTriggered).toBe(true);
    expect(calls).toEqual(['C:\\', 'D:\\']);
  });
});
