import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyWindowsItem } from '../src/classifyWindows.js';
import { checkDenylist } from '../src/denylist.js';
import { executeDelete } from '../src/deleter.js';
import { buildDefaultWindowsTargets, isSelectedForLevel, scanTargets } from '../src/scanner.js';
import { collectSystemStorageReports } from '../src/systemReports.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-gpu-pkg-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('GPU shader caches, Windows package managers, and read-only system storage reports', () => {
  it('classifies NVIDIA/AMD/DirectX/Steam shader caches and Winget/Chocolatey/Scoop caches as regeneratable junk', () => {
    const shaderPaths = [
      'C:\\Users\\demo\\AppData\\Local\\NVIDIA\\DXCache',
      'C:\\Users\\demo\\AppData\\Local\\NVIDIA\\GLCache',
      'C:\\Users\\demo\\AppData\\Local\\AMD\\DxCache',
      'C:\\Users\\demo\\AppData\\Local\\D3DSCache',
      'D:\\SteamLibrary\\steamapps\\shadercache\\730',
    ];
    for (const p of shaderPaths) {
      const cls = classifyWindowsItem({ path: p, category: 'shader_cache', ageDays: 5 });
      expect(cls.label).toBe('junk');
      expect(cls.regeneratable).toBe(true);
    }

    const pkgPaths = [
      'C:\\Users\\demo\\AppData\\Local\\Temp\\WinGet',
      'C:\\ProgramData\\chocolatey\\cache',
      'C:\\Users\\demo\\scoop\\cache',
    ];
    for (const p of pkgPaths) {
      const cls = classifyWindowsItem({ path: p, category: 'package_cache', ageDays: 10 });
      expect(cls.label).toBe('junk');
      expect(cls.regeneratable).toBe(true);
    }
  });

  it('classifies shadow storage, Storage Sense, and Windows\\Installer as system items', () => {
    const installer = classifyWindowsItem({
      path: 'C:\\Windows\\Installer',
      category: 'system_telemetry',
      ageDays: 0,
    });
    expect(installer.label).toBe('system');
    expect(installer.regeneratable).toBe(false);

    const vss = classifyWindowsItem({
      path: 'vssadmin list shadowstorage',
      category: 'system_telemetry',
      ageDays: 0,
    });
    expect(vss.label).toBe('system');
    expect(vss.systemCommand).toBe('vssadmin list shadowstorage');
  });

  it('discovers shader and package manager caches as safe candidates in fixture env', () => {
    const root = createTempDir();
    const userProfile = path.join(root, 'User');
    const localAppData = path.join(userProfile, 'AppData', 'Local');
    const appData = path.join(userProfile, 'AppData', 'Roaming');
    const tempDir = path.join(localAppData, 'Temp');

    const dirs = [
      path.join(localAppData, 'NVIDIA', 'DXCache'),
      path.join(localAppData, 'NVIDIA', 'GLCache'),
      path.join(localAppData, 'AMD', 'DxCache'),
      path.join(localAppData, 'D3DSCache'),
      path.join(tempDir, 'WinGet'),
      path.join(userProfile, 'scoop', 'cache'),
    ];

    for (const d of dirs) {
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'blob.bin'), 'x'.repeat(2048));
    }

    const targets = buildDefaultWindowsTargets({
      tempDir,
      userProfile,
      localAppData,
      appData,
      systemDrive: 'C:',
      projectRoots: [],
    });

    const scan = scanTargets({
      targets,
      denylistOptions: { userProfile, systemDrive: 'C:' },
      activityGuard: { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) },
    });

    const foundPaths = new Set(scan.candidates.map((c) => c.path));
    expect(foundPaths.has(path.join(localAppData, 'NVIDIA', 'DXCache'))).toBe(true);
    expect(foundPaths.has(path.join(localAppData, 'AMD', 'DxCache'))).toBe(true);
    expect(foundPaths.has(path.join(localAppData, 'D3DSCache'))).toBe(true);
    expect(foundPaths.has(path.join(userProfile, 'scoop', 'cache'))).toBe(true);

    const dxCandidate = scan.candidates.find((c) => c.path.endsWith('DXCache'))!;
    expect(dxCandidate.defaultLevel).toBe('safe');
    expect(dxCandidate.reportOnly).toBe(false);
    expect(isSelectedForLevel(dxCandidate, 'safe')).toBe(true);
  });

  it('emits read-only report-only entries for hiberfil, pagefile, shadow storage, Storage Sense, and Windows\\Installer that can never be selected or deleted', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    const reports = collectSystemStorageReports({
      systemDrive: 'C:',
      provider: () => ({
        hiberfilBytes: 12 * 1024 ** 3,
        pagefileBytes: 8 * 1024 ** 3,
        shadowStorageBytes: 6 * 1024 ** 3,
        windowsInstallerBytes: 14 * 1024 ** 3,
        storageSenseEnabled: true,
      }),
    });

    expect(reports).toHaveLength(5);
    for (const item of reports) {
      expect(item.reportOnly).toBe(true);
      expect(item.defaultLevel).toBe('manual');
      expect(item.lockReason).toBeTruthy();
      expect(isSelectedForLevel(item, 'safe')).toBe(false);
      expect(isSelectedForLevel(item, 'balanced')).toBe(false);
      expect(isSelectedForLevel(item, 'aggressive')).toBe(false);
    }

    // Hard denylist must still block direct deletion of hiberfil, pagefile, and Windows\Installer
    const denyOpts = { userProfile: 'C:\\Users\\demo', systemDrive: 'C:', skipRealpath: true };
    expect(checkDenylist('C:\\Windows\\Installer', denyOpts).allowed).toBe(false);
    expect(checkDenylist('C:\\hiberfil.sys', denyOpts).allowed).toBe(false);
    expect(checkDenylist('C:\\pagefile.sys', denyOpts).allowed).toBe(false);

    // Even if forced into executeDelete, all report-only entries are blocked_policy
    const recycleMock = vi.fn();
    const summary = await executeDelete(
      {
        candidates: reports,
        confirmedIds: reports.map((r) => r.id),
        dryRun: false,
        journalPath,
      },
      { recycleFn: recycleMock, denylistOptions: denyOpts }
    );
    expect(recycleMock).not.toHaveBeenCalled();
    expect(summary.freedBytes).toBe(0);
    expect(summary.results.every((r) => r.status === 'blocked_policy')).toBe(true);
  });
});
