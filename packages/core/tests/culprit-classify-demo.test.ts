import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyWindowsItem,
  formatShortAge,
  isWholeUnit,
} from '../src/classifyWindows.js';
import { findCulprit } from '../src/culprit.js';
import { createDemoSessionState } from '../src/demo.js';
import { ScanSessionStore } from '../src/session.js';

const TEST_USER_PROFILE = ['C:', 'Users', 'Dev'].join('\\');

const tempDirs: string[] = [];

function createFixtureDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-culprit-fixture-'));
  tempDirs.push(dir);
  return dir;
}

function writeSizedFile(filePath: string, bytes: number): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.alloc(bytes, 0x78));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('culprit finder (fixture-only)', () => {
  it('follows dominant child (> 50%) and stops at whole units like node_modules', () => {
    const root = createFixtureDir();
    // Create nested project where apps/web/node_modules holds ~85% of total size
    writeSizedFile(path.join(root, 'apps', 'web', 'node_modules', 'big-pkg', 'bundle.js'), 9000);
    writeSizedFile(path.join(root, 'apps', 'web', 'src', 'index.ts'), 500);
    writeSizedFile(path.join(root, 'docs', 'readme.md'), 500);

    const res = findCulprit(root);
    expect(res.summary).not.toBeNull();
    expect(res.summary!.relativePath).toBe('apps/web/node_modules/');
    expect(res.summary!.isFile).toBe(false);
    expect(res.summary!.sharePercent).toBeGreaterThanOrEqual(80);
    expect(res.summary!.label).toBe('junk');
    // Must stop at node_modules and NOT drill into big-pkg/bundle.js
    expect(res.chain[res.chain.length - 1].path.endsWith('node_modules')).toBe(true);
  });

  it('ends at a single dominating file when one file holds > 50% of the deepest folder', () => {
    const root = createFixtureDir();
    writeSizedFile(path.join(root, 'exports', '2026', 'Screen Recording 2026-01-10.mp4'), 12000);
    writeSizedFile(path.join(root, 'exports', '2026', 'notes.txt'), 400);
    writeSizedFile(path.join(root, 'other', 'small.txt'), 300);

    const res = findCulprit(root);
    expect(res.summary).not.toBeNull();
    expect(res.summary!.isFile).toBe(true);
    expect(res.summary!.relativePath).toBe('exports/2026/Screen Recording 2026-01-10.mp4');
    expect(res.summary!.sharePercent).toBeGreaterThan(90);
  });

  it('returns null summary and top 3 children when no child holds > 50%', () => {
    const root = createFixtureDir();
    writeSizedFile(path.join(root, 'a', 'f.bin'), 3000);
    writeSizedFile(path.join(root, 'b', 'f.bin'), 3000);
    writeSizedFile(path.join(root, 'c', 'f.bin'), 3000);
    writeSizedFile(path.join(root, 'd', 'f.bin'), 1000);

    const res = findCulprit(root);
    expect(res.summary).toBeNull();
    expect(res.top).toHaveLength(3);
  });
});

describe('Windows classify rules & verdict labels', () => {
  it('classifies junk patterns (build caches, node_modules, installers)', () => {
    for (const dir of ['node_modules', '.next', '.nuxt', '.turbo', '__pycache__', '.gradle']) {
      const c = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Projects\\app\\${dir}`, ageDays: 45, isDirectory: true });
      expect(c.label, `expected ${dir} to be junk`).toBe('junk');
      expect(isWholeUnit(`${TEST_USER_PROFILE}\\Projects\\app\\${dir}`)).toBe(true);
    }

    const msi = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Downloads\\NodeSetup.msi`, ageDays: 90, isDirectory: false });
    expect(msi.label).toBe('junk');
    const exe = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Downloads\\Setup.exe`, ageDays: 90, isDirectory: false });
    expect(exe.label).toBe('junk');
    const iso = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Downloads\\Win11.iso`, ageDays: 90, isDirectory: false });
    expect(iso.label).toBe('junk');
  });

  it('classifies unused patterns (.venv, build output, old archives, old screen recordings)', () => {
    expect(classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\proj\\.venv`, ageDays: 60, isDirectory: true }).label).toBe('unused');
    expect(classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\proj\\dist`, ageDays: 60, isDirectory: true }).label).toBe('unused');
    expect(classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Downloads\\backup.zip`, ageDays: 90, isDirectory: false }).label).toBe('unused');
    expect(
      classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\Videos\\Screen Recording 2026-08-01.mp4`, ageDays: 30, isDirectory: false }).label
    ).toBe('unused');
  });

  it('classifies system items and names official Windows commands (DISM, docker prune, wsl --manage)', () => {
    const winsxs = classifyWindowsItem({ path: 'C:\\Windows\\WinSxS', category: 'winsxs', ageDays: 0 });
    expect(winsxs.label).toBe('system');
    expect(winsxs.systemCommand).toContain('DISM');

    const docker = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\AppData\\Local\\Docker\\wsl\\disk\\docker_data.vhdx`, category: 'virtual_disks', ageDays: 2 });
    expect(docker.label).toBe('system');
    expect(docker.systemCommand).toContain('docker system prune');

    const wsl = classifyWindowsItem({ path: `${TEST_USER_PROFILE}\\AppData\\Local\\Packages\\Ubuntu\\LocalState\\ext4.vhdx`, category: 'virtual_disks', ageDays: 10 });
    expect(wsl.label).toBe('system');
    expect(wsl.systemCommand).toContain('wsl --manage');
  });

  it('formats compact short ages accurately', () => {
    expect(formatShortAge(0)).toBe('today');
    expect(formatShortAge(7)).toBe('7d');
    expect(formatShortAge(155)).toBe('5mo');
    expect(formatShortAge(400)).toBe('1y');
  });
});

describe('--demo mode', () => {
  it('provides synthetic disk data and simulates deletions in memory without disk I/O', () => {
    const demo = createDemoSessionState();
    const disk = demo.getDiskSpace();
    expect(disk.drive).toContain('Demo');

    const scan = demo.getScan();
    expect(scan.candidates.length).toBeGreaterThan(3);
    expect(scan.candidates.some((c) => Boolean(c.culprit))).toBe(true);
    expect(scan.candidates.some((c) => c.verdict?.label === 'system' && Boolean(c.verdict.systemCommand))).toBe(true);

    const del = demo.simulateDelete(['demo_pkg_npm'], 'recycle_bin');
    expect(del.dryRun).toBe(true);
    expect(del.journalPath).toBe('<demo-memory-only>');
    expect(del.results).toHaveLength(1);
    expect(demo.getJournal().entries).toHaveLength(1);
  });

  it('cannot trigger a real delete or populate the real ScanSessionStore', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    const demo = createDemoSessionState();
    const realScanSession = new ScanSessionStore();

    // Reading demo scan must never populate the real ScanSessionStore
    const demoScan = demo.getScan();
    expect(realScanSession.size()).toBe(0);

    // Even if a demo candidate ID is sent to the real ScanSessionStore deleter,
    // the trust boundary refuses it and never invokes recycleFn or permanentDeleteFn.
    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const permanentMock = vi.fn().mockResolvedValue(undefined);
    const firstDemoId = demoScan.candidates[0].id;

    const realResult = await realScanSession.executeConfirmedDelete(
      {
        confirmedIds: [firstDemoId],
        mode: 'permanent',
        allowPermanentDelete: true,
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
        permanentDeleteFn: permanentMock,
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(permanentMock).not.toHaveBeenCalled();
    expect(realResult.freedBytes).toBe(0);
    expect(realResult.results[0].status).toBe('blocked_policy');
  });
});
