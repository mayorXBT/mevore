import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeDelete, readJournalEntries, runDismComponentCleanup } from '../src/deleter.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createFixtureDir(): string {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-del-fixture-'));
  tempDirs.push(d);
  return d;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('deleter safety & journal', () => {
  it('supports dry-run without touching files and logs every item to JSONL journal', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const fileA = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'a.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(path.dirname(fileA), { recursive: true });
    fs.writeFileSync(fileA, 'temp-data');

    const candidate: ScanCandidate = {
      id: 'item_a',
      path: fileA,
      name: 'a.tmp',
      sizeBytes: 9,
      ageDays: 10,
      lastModifiedIso: '2026-11-20T00:00:00.000Z',
      category: 'temp',
      groupTitle: 'Temp',
      defaultLevel: 'safe',
      requiresAdmin: false,
      reportOnly: false,
      dismOnly: false,
    };

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await executeDelete(
      {
        candidates: [candidate],
        confirmedIds: ['item_a'],
        dryRun: true,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
      }
    );

    expect(summary.dryRun).toBe(true);
    expect(summary.mode).toBe('recycle_bin');
    expect(summary.results[0].status).toBe('dry_run');
    expect(recycleMock).not.toHaveBeenCalled();
    expect(fs.existsSync(fileA)).toBe(true);

    const entries = readJournalEntries(journalPath);
    expect(entries.length).toBe(1);
    expect(entries[0].dryRun).toBe(true);
    expect(entries[0].path).toBe(fileA);
  });

  it('re-checks hard denylist right before delete (AI cannot override) and blocks reportOnly/dismOnly', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const docFile = path.join(fakeProfile, 'Documents', 'keep.txt');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(path.dirname(docFile), { recursive: true });
    fs.writeFileSync(docFile, 'important');

    const candidates: ScanCandidate[] = [
      {
        id: 'poisoned_doc',
        path: docFile,
        name: 'keep.txt',
        sizeBytes: 9,
        ageDays: 300,
        lastModifiedIso: '2026-01-01T00:00:00.000Z',
        category: 'old_downloads',
        groupTitle: 'Downloads',
        defaultLevel: 'safe',
        requiresAdmin: false,
        reportOnly: false,
        dismOnly: false,
        // Even if an AI says safe_to_delete: true, denylist MUST block it
        verdict: { safe_to_delete: true, confidence: 1, reason: 'AI hallucinated', regeneratable: false },
      },
      {
        id: 'docker_vhdx',
        path: path.join(fakeProfile, 'AppData', 'Local', 'Docker', 'ext4.vhdx'),
        name: 'ext4.vhdx',
        sizeBytes: 1000,
        ageDays: 40,
        lastModifiedIso: '2026-10-01T00:00:00.000Z',
        category: 'virtual_disks',
        groupTitle: 'Docker',
        defaultLevel: 'manual',
        requiresAdmin: false,
        reportOnly: true,
        dismOnly: false,
      },
      {
        id: 'winsxs_1',
        path: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
        name: 'WinSxS',
        sizeBytes: 0,
        ageDays: 0,
        lastModifiedIso: '2026-12-01T00:00:00.000Z',
        category: 'winsxs',
        groupTitle: 'WinSxS',
        defaultLevel: 'manual',
        requiresAdmin: true,
        reportOnly: false,
        dismOnly: true,
      },
    ];

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const summary = await executeDelete(
      {
        candidates,
        confirmedIds: ['poisoned_doc', 'docker_vhdx', 'winsxs_1'],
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
    expect(summary.results.map((r) => r.status)).toEqual([
      'blocked_denylist',
      'blocked_policy',
      'blocked_policy',
    ]);
    expect(fs.existsSync(docFile)).toBe(true);
  });

  it('defaults to Recycle Bin and requires explicit opt-in for permanent delete', async () => {
    const root = createFixtureDir();
    const fakeProfile = path.join(root, 'User');
    const f1 = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'f1.tmp');
    const f2 = path.join(fakeProfile, 'AppData', 'Local', 'Temp', 'f2.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(path.dirname(f1), { recursive: true });
    fs.writeFileSync(f1, '1234');
    fs.writeFileSync(f2, '5678');

    const c1: ScanCandidate = {
      id: 'c1',
      path: f1,
      name: 'f1.tmp',
      sizeBytes: 4,
      ageDays: 5,
      lastModifiedIso: '2026-11-25T00:00:00.000Z',
      category: 'temp',
      groupTitle: 'Temp',
      defaultLevel: 'safe',
      requiresAdmin: false,
      reportOnly: false,
      dismOnly: false,
    };
    const c2: ScanCandidate = { ...c1, id: 'c2', path: f2, name: 'f2.tmp' };

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const permMock = vi.fn().mockResolvedValue(undefined);

    // Asking for permanent without allowPermanentDelete falls back to recycle_bin
    const s1 = await executeDelete(
      {
        candidates: [c1, c2],
        confirmedIds: ['c1'],
        mode: 'permanent',
        allowPermanentDelete: false,
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
        permanentDeleteFn: permMock,
      }
    );
    expect(s1.mode).toBe('recycle_bin');
    expect(recycleMock).toHaveBeenCalledTimes(1);
    expect(recycleMock).toHaveBeenCalledWith(f1);
    expect(permMock).not.toHaveBeenCalled();

    // Unconfirmed c2 was not touched
    expect(s1.results.length).toBe(1);

    // Explicit opt-in enables permanent delete
    const s2 = await executeDelete(
      {
        candidates: [c2],
        confirmedIds: ['c2'],
        mode: 'permanent',
        allowPermanentDelete: true,
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
        permanentDeleteFn: permMock,
      }
    );
    expect(s2.mode).toBe('permanent');
    expect(permMock).toHaveBeenCalledWith(f2);
  });

  it('runDismComponentCleanup dry-run reports official DISM command without executing', async () => {
    const res = await runDismComponentCleanup(true);
    expect(res.dryRun).toBe(true);
    expect(res.executed).toBe(false);
    expect(res.command).toBe('DISM.exe /Online /Cleanup-Image /StartComponentCleanup');
  });
});
