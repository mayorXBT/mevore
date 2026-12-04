import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournalEntries } from '../src/deleter.js';
import { ScanSessionStore } from '../src/session.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createFixtureDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-trust-fixture-'));
  tempDirs.push(dir);
  return dir;
}

function makeCandidate(id: string, targetPath: string, sizeBytes = 128): ScanCandidate {
  return {
    id,
    path: targetPath,
    name: path.basename(targetPath),
    sizeBytes,
    ageDays: 14,
    lastModifiedIso: '2026-11-18T00:00:00.000Z',
    category: 'temp',
    groupTitle: 'User temporary files',
    defaultLevel: 'safe',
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

describe('ScanSessionStore main-process trust boundary', () => {
  it('refuses unknown ids not present in the latest main-process scan', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const validFile = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'real.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(path.dirname(validFile), { recursive: true });
    fs.writeFileSync(validFile, 'ok');

    const store = new ScanSessionStore();
    store.recordScan([makeCandidate('known_id', validFile, 2)]);

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['forged_unknown_id'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(summary.freedBytes).toBe(0);
    expect(summary.results).toHaveLength(1);
    expect(summary.results[0].status).toBe('blocked_policy');
    expect(summary.results[0].reason).toContain('not in the latest main-process scan');

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('blocked_policy');
  });

  it('ignores forged paths from renderer mutations and only uses main-process stored candidates', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const safeFile = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'cache.tmp');
    const forgedTarget = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'other-unscanned.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(path.dirname(safeFile), { recursive: true });
    fs.writeFileSync(safeFile, 'safe');
    fs.writeFileSync(forgedTarget, 'do-not-delete');

    const candidate = makeCandidate('safe_1', safeFile, 4);
    const store = new ScanSessionStore();
    store.recordScan([candidate]);

    // Simulate a compromised caller mutating the candidate object after scan
    candidate.path = forgedTarget;

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['safe_1'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
      }
    );

    expect(summary.results[0].status).toBe('deleted');
    // Must delete the original scanned path, never the forged path
    expect(recycleMock).toHaveBeenCalledTimes(1);
    expect(recycleMock).toHaveBeenCalledWith(safeFile);
    expect(recycleMock).not.toHaveBeenCalledWith(forgedTarget);
    expect(fs.existsSync(forgedTarget)).toBe(true);
  });

  it('re-resolves and blocks a path swapped to a protected folder after the scan', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const fakeDocs = path.join(fakeProfile, 'Documents');
    const scannedDir = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'build-cache');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(fakeDocs, { recursive: true });
    fs.writeFileSync(path.join(fakeDocs, 'important.txt'), 'keep');
    fs.mkdirSync(scannedDir, { recursive: true });
    fs.writeFileSync(path.join(scannedDir, 'a.tmp'), 'temp');

    const store = new ScanSessionStore();
    store.recordScan([makeCandidate('temp_dir', scannedDir, 4)]);

    // After scan, swap the scanned directory with a symlink/junction to protected Documents
    fs.rmSync(scannedDir, { recursive: true, force: true });
    fs.symlinkSync(fakeDocs, scannedDir, process.platform === 'win32' ? 'junction' : 'dir');

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['temp_dir'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(summary.freedBytes).toBe(0);
    expect(summary.results[0].status).toBe('blocked_denylist');
    expect(fs.existsSync(path.join(fakeDocs, 'important.txt'))).toBe(true);
  });

  it('re-resolves and blocks a path swapped to a different non-protected directory after the scan', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const scannedDir = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'stage-a');
    const otherDir = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'stage-b');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(scannedDir, { recursive: true });
    fs.mkdirSync(otherDir, { recursive: true });
    fs.writeFileSync(path.join(otherDir, 'keep.bin'), 'important-other');

    const store = new ScanSessionStore();
    store.recordScan([makeCandidate('stage_a', scannedDir, 10)]);

    // After scan, replace stage-a with a symlink/junction pointing to stage-b
    fs.rmSync(scannedDir, { recursive: true, force: true });
    fs.symlinkSync(otherDir, scannedDir, process.platform === 'win32' ? 'junction' : 'dir');

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['stage_a'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(summary.results[0].status).toBe('blocked_policy');
    expect(summary.results[0].reason).toContain('path target changed after scan');
    expect(fs.existsSync(path.join(otherDir, 'keep.bin'))).toBe(true);
  });
});
