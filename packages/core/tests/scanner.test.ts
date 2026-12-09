import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isSelectedForLevel, scanTargets } from '../src/scanner.js';
import type { ScanTargetDefinition } from '../src/types.js';

const tempDirs: string[] = [];

function createFixtureRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-scan-fixture-'));
  tempDirs.push(dir);
  return dir;
}

function writeAgedFile(filePath: string, sizeBytes: number, ageDays: number, nowMs: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(sizeBytes, 0x61));
  const mtime = new Date(nowMs - ageDays * 24 * 60 * 60 * 1000);
  fs.utimesSync(filePath, mtime, mtime);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('fixture-only scanner', () => {
  it('scans fixture targets read-only, filters by age/size, enforces denylist, and tags reportOnly/dismOnly', () => {
    const nowMs = Date.UTC(2026, 11, 2, 12, 0, 0);
    const root = createFixtureRoot();
    const fakeProfile = path.join(root, 'UserProfile');

    // Create isolated fixture files (never touching real system folders)
    writeAgedFile(path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'old.tmp'), 4096, 10, nowMs);
    writeAgedFile(path.join(fakeProfile, 'AppData', 'Local', 'npm-cache', 'pkg.tgz'), 8192, 5, nowMs);
    writeAgedFile(path.join(fakeProfile, 'AppData', 'Local', 'Docker', 'wsl', 'ext4.vhdx'), 16384, 30, nowMs);
    writeAgedFile(path.join(fakeProfile, 'Projects', 'old-app', 'node_modules', 'dep.js'), 12000, 90, nowMs);
    writeAgedFile(path.join(fakeProfile, 'Projects', 'active-app', 'node_modules', 'dep.js'), 12000, 2, nowMs);
    writeAgedFile(path.join(fakeProfile, 'Downloads', 'old-installer.exe'), 5000, 100, nowMs);
    writeAgedFile(path.join(fakeProfile, 'Downloads', 'fresh.zip'), 5000, 3, nowMs);
    writeAgedFile(path.join(fakeProfile, 'Documents', 'important.docx'), 2048, 200, nowMs);

    const targets: ScanTargetDefinition[] = [
      {
        id: 'fixture-temp',
        category: 'temp',
        groupTitle: 'User temporary files',
        paths: [path.join(fakeProfile, 'AppData', 'Local', 'Temp')],
        defaultLevel: 'safe',
        scanChildren: true,
      },
      {
        id: 'fixture-npm',
        category: 'package_cache',
        groupTitle: 'Package manager caches',
        paths: [path.join(fakeProfile, 'AppData', 'Local', 'npm-cache')],
        defaultLevel: 'safe',
      },
      {
        id: 'fixture-docker',
        category: 'virtual_disks',
        groupTitle: 'Docker & WSL virtual disks (report only)',
        paths: [path.join(fakeProfile, 'AppData', 'Local', 'Docker', 'wsl')],
        defaultLevel: 'manual',
        reportOnly: true,
        matchExtensions: ['.vhdx'],
        maxDepth: 2,
      },
      {
        id: 'fixture-dev',
        category: 'dev_artifacts',
        groupTitle: 'Old project build outputs',
        paths: [path.join(fakeProfile, 'Projects')],
        defaultLevel: 'aggressive',
        minAgeDays: 30,
        matchNames: ['node_modules', '.vs'],
        maxDepth: 3,
      },
      {
        id: 'fixture-downloads',
        category: 'old_downloads',
        groupTitle: 'Old Downloads',
        paths: [path.join(fakeProfile, 'Downloads')],
        defaultLevel: 'balanced',
        minAgeDays: 60,
        scanChildren: true,
      },
      {
        id: 'fixture-denylisted-docs',
        category: 'large_stale_files',
        groupTitle: 'Should be blocked by denylist',
        paths: [path.join(fakeProfile, 'Documents')],
        defaultLevel: 'manual',
        scanChildren: true,
      },
      {
        id: 'fixture-winsxs',
        category: 'winsxs',
        groupTitle: 'Windows Component Store (DISM only)',
        paths: [],
        defaultLevel: 'manual',
        requiresAdmin: true,
        dismOnly: true,
      },
    ];

    const result = scanTargets({
      targets,
      nowMs,
      denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
    });

    // Denylisted Documents file must be skipped
    expect(result.skippedDenylisted.length).toBe(1);
    expect(result.skippedDenylisted[0].path).toContain('important.docx');

    // Active project node_modules (2d old) and fresh download (3d old) filtered out by minAgeDays
    const names = result.candidates.map((c) => c.name);
    expect(names).toContain('old.tmp');
    expect(names).toContain('npm-cache');
    expect(names).toContain('ext4.vhdx');
    expect(names).toContain('node_modules');
    expect(names).toContain('old-installer.exe');
    expect(names).not.toContain('fresh.zip');

    // Docker VHDX is reportOnly and never auto-selected
    const vhdx = result.candidates.find((c) => c.name === 'ext4.vhdx')!;
    expect(vhdx.reportOnly).toBe(true);
    expect(isSelectedForLevel(vhdx, 'aggressive')).toBe(false);

    // WinSxS is dismOnly and requiresAdmin, never auto-selected
    const winsxs = result.candidates.find((c) => c.category === 'winsxs')!;
    expect(winsxs.dismOnly).toBe(true);
    expect(winsxs.requiresAdmin).toBe(true);
    expect(isSelectedForLevel(winsxs, 'aggressive')).toBe(false);

    // Level progression: safe -> balanced -> aggressive
    const tmp = result.candidates.find((c) => c.name === 'old.tmp')!;
    const oldDl = result.candidates.find((c) => c.name === 'old-installer.exe')!;
    const nm = result.candidates.find((c) => c.name === 'node_modules')!;

    expect(isSelectedForLevel(tmp, 'safe')).toBe(true);
    expect(isSelectedForLevel(oldDl, 'safe')).toBe(false);
    expect(isSelectedForLevel(oldDl, 'balanced')).toBe(true);
    expect(isSelectedForLevel(nm, 'balanced')).toBe(false);
    expect(isSelectedForLevel(nm, 'aggressive')).toBe(true);
  });
});
