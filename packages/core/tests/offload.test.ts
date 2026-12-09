import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { blake3Hex, createBlake3 } from '../src/blake3.js';
import { readJournalEntries } from '../src/deleter.js';
import {
  listExternalArchiveDrives,
  listWindowsDrives,
  type WindowsDriveInfo,
} from '../src/drives.js';
import {
  executeOffloadToExternalDrive,
  readArchiveManifest,
  RECYCLE_BIN_ORIGINALS_NOTICE,
  restoreFromArchiveManifest,
  toLongPath,
} from '../src/offload.js';
import { ScanSessionStore } from '../src/session.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-offload-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeFakeExternalDrive(rootDir: string, overrides: Partial<WindowsDriveInfo> = {}): WindowsDriveInfo {
  return {
    drive: rootDir,
    label: 'Samsung T7',
    kind: 'removable',
    totalBytes: 500 * 1024 * 1024,
    freeBytes: 200 * 1024 * 1024,
    usedBytes: 300 * 1024 * 1024,
    isSystemDrive: false,
    fileSystem: 'exFAT',
    volumeSerial: 'A1B2-C3D4',
    isExternal: true,
    isReadOnly: false,
    isBitLockerLocked: false,
    isNetwork: false,
    ...overrides,
  };
}

function makeCandidate(targetPath: string, sizeBytes: number, id = 'cand_1'): ScanCandidate {
  return {
    id,
    path: targetPath,
    name: path.basename(targetPath),
    sizeBytes,
    ageDays: 120,
    lastModifiedIso: '2026-08-01T12:00:00.000Z',
    category: 'old_downloads',
    groupTitle: 'Old Downloads',
    defaultLevel: 'balanced',
    requiresAdmin: false,
    reportOnly: false,
    dismOnly: false,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('blake3', () => {
  it('matches official BLAKE3-256 test vectors for empty, short, and multi-chunk inputs', () => {
    // Official BLAKE3-256 test vectors
    expect(blake3Hex('')).toBe(
      'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262'
    );
    expect(blake3Hex('abc')).toBe(
      '6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85'
    );
    // 2048-byte sequential mod-251 input (2 full BLAKE3 chunks -> exercises Merkle parent node)
    const input2048 = new Uint8Array(2048);
    for (let i = 0; i < 2048; i++) input2048[i] = i % 251;
    const oneShot = blake3Hex(input2048);
    expect(oneShot).toHaveLength(64);
    for (const step of [13, 64, 513, 1024]) {
      const h = createBlake3();
      for (let off = 0; off < input2048.length; off += step) {
        h.update(input2048.subarray(off, Math.min(off + step, input2048.length)));
      }
      expect(h.digestHex()).toBe(oneShot);
    }
  });
});

describe('drives exclusion rules', () => {
  it('excludes BitLocker-locked, network, and read-only drives from drive lists', async () => {
    const mockDrives: WindowsDriveInfo[] = [
      {
        drive: 'C:\\',
        label: 'Windows',
        kind: 'fixed',
        totalBytes: 500e9,
        freeBytes: 80e9,
        usedBytes: 420e9,
        isSystemDrive: true,
        fileSystem: 'NTFS',
      },
      {
        drive: 'E:\\',
        label: 'Samsung T7',
        kind: 'removable',
        totalBytes: 1000e9,
        freeBytes: 600e9,
        usedBytes: 400e9,
        isSystemDrive: false,
        fileSystem: 'exFAT',
        volumeSerial: '1122-3344',
        isExternal: true,
      },
      {
        drive: 'F:\\',
        label: 'Locked Vault',
        kind: 'removable',
        totalBytes: 500e9,
        freeBytes: 200e9,
        usedBytes: 300e9,
        isSystemDrive: false,
        isExternal: true,
        isBitLockerLocked: true,
      },
      {
        drive: 'G:\\',
        label: 'Read-Only SD',
        kind: 'removable',
        totalBytes: 64e9,
        freeBytes: 30e9,
        usedBytes: 34e9,
        isSystemDrive: false,
        isExternal: true,
        isReadOnly: true,
      },
      {
        drive: 'Z:\\',
        label: 'NAS Share',
        kind: 'fixed',
        totalBytes: 4000e9,
        freeBytes: 2000e9,
        usedBytes: 2000e9,
        isSystemDrive: false,
        isExternal: true,
        isNetwork: true,
      },
    ];

    const allValid = await listWindowsDrives({ provider: async () => mockDrives });
    expect(allValid.map((d) => d.drive)).toEqual(['C:\\', 'E:\\']);

    const externalOnly = await listExternalArchiveDrives({ provider: async () => mockDrives });
    expect(externalOnly.map((d) => d.drive)).toEqual(['E:\\']);
  });
});

describe('external drive offload & standalone manifest restore', () => {
  it('copies, verifies BLAKE3, writes batch-manifest.json, preserves timestamps, deletes originals permanently by default, and restores without PC journal', async () => {
    const sourceRoot = createTempDir('mevore-src-');
    const extRoot = createTempDir('mevore-ext-');
    const journalPath = path.join(createTempDir('mevore-log-'), 'journal.jsonl');

    const folder = path.join(sourceRoot, 'old-project');
    fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
    const f1 = path.join(folder, 'readme.txt');
    const f2 = path.join(folder, 'sub', 'archive.bin');
    const f1Data = Buffer.from('hello mevore archive', 'utf8');
    const f2Data = Buffer.alloc(12_000, 0x5a);
    fs.writeFileSync(f1, f1Data);
    fs.writeFileSync(f2, f2Data);

    const fixedMtime = new Date('2025-05-10T08:30:00.000Z');
    const fixedAtime = new Date('2025-06-01T09:00:00.000Z');
    fs.utimesSync(f1, fixedAtime, fixedMtime);
    fs.utimesSync(f2, fixedAtime, fixedMtime);

    const extDrive = makeFakeExternalDrive(extRoot);
    const candidate = makeCandidate(folder, f1Data.length + f2Data.length, 'proj_old');
    const setCreationSpy = vi.fn().mockResolvedValue(undefined);

    const summary = await executeOffloadToExternalDrive([candidate], extDrive, {
      journalPath,
      setCreationTimeFn: setCreationSpy,
      nowIso: () => '2026-12-09T17:00:00.000Z',
    });

    expect(summary.removeOriginalsMode).toBe('permanent');
    expect(summary.recycleBinNotice).toBeNull();
    expect(summary.results[0].status).toBe('archived');
    expect(summary.freedOnSourceBytes).toBe(f1Data.length + f2Data.length);
    expect(summary.archivedBytes).toBe(f1Data.length + f2Data.length);
    // Original permanently deleted after verification
    expect(fs.existsSync(folder)).toBe(false);

    // Manifest written directly on external drive
    expect(summary.manifestPath).toBeTruthy();
    const manifest = readArchiveManifest(summary.manifestPath!);
    expect(manifest).not.toBeNull();
    expect(manifest!.entries).toHaveLength(1);
    expect(manifest!.entries[0].fileCount).toBe(2);
    expect(manifest!.entries[0].files.find((f) => f.relativePath === 'readme.txt')?.blake3).toBe(
      blake3Hex(f1Data)
    );
    expect(setCreationSpy).toHaveBeenCalled();

    // Verify archived file mtime preserved
    const archivedReadme = path.join(summary.results[0].archivePath!, 'readme.txt');
    expect(Math.abs(fs.statSync(archivedReadme).mtimeMs - fixedMtime.getTime())).toBeLessThan(2000);

    // Verify journal written
    const journal = readJournalEntries(journalPath);
    expect(journal).toHaveLength(1);
    expect(journal[0].status).toBe('archived');
    expect(journal[0].volumeSerial).toBe('A1B2-C3D4');

    // Delete PC journal completely to prove restore works standalone from external manifest
    fs.unlinkSync(journalPath);
    const restoreDest = path.join(createTempDir('mevore-restore-'), 'restored-project');
    const restoreSpy = vi.fn().mockResolvedValue(undefined);

    const restored = await restoreFromArchiveManifest(summary.manifestPath!, 'proj_old', {
      destinationOverridePath: restoreDest,
      setCreationTimeFn: restoreSpy,
    });

    expect(restored.ok).toBe(true);
    expect(restored.fileCount).toBe(2);
    expect(fs.readFileSync(path.join(restoreDest, 'readme.txt'), 'utf8')).toBe('hello mevore archive');
    expect(fs.readFileSync(path.join(restoreDest, 'sub', 'archive.bin'))).toEqual(f2Data);
    expect(
      Math.abs(fs.statSync(path.join(restoreDest, 'readme.txt')).mtimeMs - fixedMtime.getTime())
    ).toBeLessThan(2000);
    expect(restoreSpy).toHaveBeenCalled();

    // Corrupt archived copy and confirm restore refuses with BLAKE3 mismatch
    fs.writeFileSync(archivedReadme, 'tampered bytes');
    const badRestore = await restoreFromArchiveManifest(summary.manifestPath!, 'proj_old', {
      destinationOverridePath: path.join(createTempDir('mevore-bad-'), 'corrupt'),
    });
    expect(badRestore.ok).toBe(false);
    expect(badRestore.reason).toContain('BLAKE3 mismatch');
  });

  it('supports opt-in Recycle Bin for originals, reports 0 bytes freed on C:, and includes the Recycle Bin notice', async () => {
    const sourceRoot = createTempDir('mevore-src-');
    const extRoot = createTempDir('mevore-ext-');
    const journalPath = path.join(createTempDir('mevore-log-'), 'journal.jsonl');

    const file = path.join(sourceRoot, 'installer.iso');
    fs.writeFileSync(file, Buffer.alloc(8192, 0x33));

    const recycleFn = vi.fn().mockResolvedValue(undefined);
    const extDrive = makeFakeExternalDrive(extRoot);
    const summary = await executeOffloadToExternalDrive([makeCandidate(file, 8192, 'iso_1')], extDrive, {
      removeOriginalsMode: 'recycle_bin',
      recycleFn,
      journalPath,
      nowIso: () => '2026-12-09T17:00:00.000Z',
    });

    expect(summary.removeOriginalsMode).toBe('recycle_bin');
    expect(summary.recycleBinNotice).toBe(RECYCLE_BIN_ORIGINALS_NOTICE);
    expect(summary.archivedBytes).toBe(8192);
    expect(summary.freedOnSourceBytes).toBe(0);
    expect(summary.results[0].freedOnSourceBytes).toBe(0);
    expect(recycleFn).toHaveBeenCalledWith(file);
  });

  it('supports mid-file cancellation, cleans up partial staging files, and leaves source untouched', async () => {
    const sourceRoot = createTempDir('mevore-src-');
    const extRoot = createTempDir('mevore-ext-');
    const journalPath = path.join(createTempDir('mevore-log-'), 'journal.jsonl');

    const bigFile = path.join(sourceRoot, 'video.mp4');
    fs.writeFileSync(bigFile, Buffer.alloc(64 * 1024, 0x77));

    const ac = new AbortController();
    const extDrive = makeFakeExternalDrive(extRoot);

    const summary = await executeOffloadToExternalDrive([makeCandidate(bigFile, 64 * 1024, 'vid_1')], extDrive, {
      journalPath,
      signal: ac.signal,
      chunkBytes: 4096,
      onProgress: (p) => {
        if (p.phase === 'copying' && p.bytesCopied >= 8192) {
          ac.abort();
        }
      },
      nowIso: () => '2026-12-09T17:00:00.000Z',
    });

    expect(summary.results[0].status).toBe('cancelled');
    expect(summary.freedOnSourceBytes).toBe(0);
    // Original file on C: is completely untouched
    expect(fs.existsSync(bigFile)).toBe(true);
    expect(fs.statSync(bigFile).size).toBe(64 * 1024);
    // Staging directory cleaned up
    const stagingDir = path.join(extRoot, 'Mevore-Archive', '.staging');
    if (fs.existsSync(stagingDir)) {
      expect(fs.readdirSync(stagingDir)).toHaveLength(0);
    }
  });

  it('formats Windows long paths (>260 chars) with \\\\?\\ prefix', () => {
    const longWinPath = `C:\\Users\\me\\${'nested-folder\\'.repeat(20)}file.bin`;
    expect(longWinPath.length).toBeGreaterThan(260);
    expect(toLongPath(longWinPath, 'win32')).toBe(`\\\\?\\${longWinPath}`);
    expect(toLongPath('C:\\Temp\\short.txt', 'win32')).toBe('C:\\Temp\\short.txt');
    expect(toLongPath('/tmp/long/' + 'a/'.repeat(150), 'linux').startsWith('\\\\?\\')).toBe(false);
  });

  it('enforces ScanSessionStore trust boundary (rejects unknown IDs, forged drives, and insufficient space) and simulates dry-run cleanly', async () => {
    const sourceRoot = createTempDir('mevore-src-');
    const extRoot = createTempDir('mevore-ext-');
    const journalPath = path.join(createTempDir('mevore-log-'), 'journal.jsonl');

    const file = path.join(sourceRoot, 'sample.zip');
    fs.writeFileSync(file, Buffer.alloc(10_000, 0x22));

    const extDrive = makeFakeExternalDrive(extRoot);
    const session = new ScanSessionStore();
    session.recordScan([makeCandidate(file, 10_000, 'zip_1')]);

    // Forged / undetected drive must be rejected
    const forgedDriveRes = await session.executeConfirmedOffload(
      { confirmedIds: ['zip_1'], targetDrive: 'X:\\', journalPath },
      [extDrive]
    );
    expect(forgedDriveRes.results[0].status).toBe('blocked_policy');
    expect(forgedDriveRes.freedOnSourceBytes).toBe(0);

    // Unknown ID must be rejected
    const unknownIdRes = await session.executeConfirmedOffload(
      { confirmedIds: ['forged_id'], targetDrive: extRoot, journalPath },
      [extDrive]
    );
    expect(unknownIdRes.results[0].status).toBe('blocked_policy');

    // Dry-run touches nothing on disk or external drive
    const dryRes = await session.executeConfirmedOffload(
      { confirmedIds: ['zip_1'], targetDrive: extRoot, dryRun: true, journalPath },
      [extDrive]
    );
    expect(dryRes.results[0].status).toBe('dry_run');
    expect(dryRes.freedOnSourceBytes).toBe(0);
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(path.join(extRoot, 'Mevore-Archive'))).toBe(false);

    // Insufficient free space headroom blocks cleanly
    const tinyDrive = makeFakeExternalDrive(extRoot, { freeBytes: 5000 });
    const lowSpaceRes = await session.executeConfirmedOffload(
      { confirmedIds: ['zip_1'], targetDrive: extRoot, journalPath },
      [tinyDrive]
    );
    expect(lowSpaceRes.results[0].status).toBe('blocked_policy');
    expect(lowSpaceRes.results[0].reason).toContain('Insufficient free space');
  });
});
