import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournalEntries } from '../src/deleter.js';
import {
  buildElevatedCleanupManifest,
  ELEVATED_CLEANUP_PS_SCRIPT,
  ELEVATED_DISM_PS_SCRIPT,
  runElevatedBatch,
  runElevatedDism,
  type ElevatedActionItem,
} from '../src/elevation.js';
import { ScanSessionStore } from '../src/session.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-uac-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('on-demand UAC elevation helper', () => {
  it('builds a manifest with wuauserv/dosvc services and uses a static script with finally restart', () => {
    const items: ElevatedActionItem[] = [
      {
        id: 'win_upd_1',
        path: 'C:\\Windows\\SoftwareDistribution\\Download\\pkg1',
        sizeBytes: 4096,
        category: 'windows_update',
        mode: 'recycle_bin',
      },
      {
        id: 'win_do_1',
        path: 'C:\\Windows\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache\\a',
        sizeBytes: 2048,
        category: 'delivery_optimization',
        mode: 'recycle_bin',
      },
    ];

    const manifest = buildElevatedCleanupManifest(items);
    expect(manifest.services).toEqual(['wuauserv', 'dosvc']);
    expect(manifest.items).toHaveLength(2);
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('try {');
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('} finally {');
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('Start-Service');
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('SendToRecycleBin');
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('$StatusPath');
  });

  it('uses an official parameterized DISM script writing status to $StatusPath', () => {
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('DISM.exe');
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('/Online');
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('/Cleanup-Image');
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('/StartComponentCleanup');
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('$StatusPath');
  });

  it('never invokes UAC executor in dryRun or demo mode', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const executor = vi.fn();

    const dryRes = await runElevatedBatch(
      {
        items: [
          {
            id: 'win_temp_1',
            path: 'C:\\Windows\\Temp\\stale.tmp',
            sizeBytes: 1024,
            category: 'temp',
            mode: 'recycle_bin',
          },
        ],
        dryRun: true,
        journalPath,
      },
      { executor }
    );
    expect(executor).not.toHaveBeenCalled();
    expect(dryRes.results[0].status).toBe('dry_run');

    const demoDism = await runElevatedDism({ dryRun: false, demo: true, journalPath }, { executor });
    expect(executor).not.toHaveBeenCalled();
    expect(demoDism.executed).toBe(false);
    expect(demoDism.dryRun).toBe(true);
  });

  it('handles UAC cancellation/denial gracefully and logs blocked_policy to journal', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const executor = vi.fn().mockResolvedValue({
      launched: false,
      uacDenied: true,
      errorMessage: 'The operation was canceled by the user.',
    });

    const summary = await runElevatedBatch(
      {
        items: [
          {
            id: 'win_temp_2',
            path: 'C:\\Windows\\Temp\\old.log',
            sizeBytes: 2048,
            category: 'temp',
            mode: 'recycle_bin',
          },
        ],
        dryRun: false,
        journalPath,
      },
      { executor }
    );

    expect(executor).toHaveBeenCalledTimes(1);
    expect(summary.freedBytes).toBe(0);
    expect(summary.results).toHaveLength(1);
    expect(summary.results[0].status).toBe('blocked_policy');
    expect(summary.results[0].reason.toLowerCase()).toContain('uac');

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('blocked_policy');
  });

  it('routes confirmed requiresAdmin items in ScanSessionStore through a single elevated batch', async () => {
    const root = createTempDir();
    const fakeProfile = path.join(root, 'User');
    const fakeAdminFile = path.join(root, 'AdminTemp', 'cache.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.mkdirSync(path.dirname(fakeAdminFile), { recursive: true });
    fs.writeFileSync(fakeAdminFile, 'admin-cache');

    const candidate: ScanCandidate = {
      id: 'admin_temp_1',
      path: fakeAdminFile,
      name: 'cache.tmp',
      sizeBytes: 11,
      ageDays: 10,
      lastModifiedIso: '2026-11-20T00:00:00.000Z',
      category: 'temp',
      groupTitle: 'Windows temporary files',
      defaultLevel: 'safe',
      requiresAdmin: true,
      reportOnly: false,
      dismOnly: false,
    };

    const store = new ScanSessionStore();
    store.recordScan([candidate]);

    const elevatedExecutor = vi.fn().mockImplementation(async (_scriptPath: string, statusPath: string) => {
      fs.writeFileSync(
        statusPath,
        JSON.stringify({
          ok: true,
          results: [{ id: 'admin_temp_1', ok: true, reason: 'Moved to Recycle Bin (elevated).' }],
        }),
        'utf8'
      );
      return { launched: true, uacDenied: false };
    });

    const recycleMock = vi.fn();
    const summary = await store.executeConfirmedDelete(
      {
        confirmedIds: ['admin_temp_1'],
        dryRun: false,
        journalPath,
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        recycleFn: recycleMock,
        activityGuard: { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) },
        elevationExecutor: elevatedExecutor,
      }
    );

    expect(recycleMock).not.toHaveBeenCalled();
    expect(elevatedExecutor).toHaveBeenCalledTimes(1);
    expect(summary.freedBytes).toBe(11);
    expect(summary.results).toHaveLength(1);
    expect(summary.results[0].status).toBe('deleted');
    expect(readJournalEntries(journalPath)).toHaveLength(1);
  });
});
