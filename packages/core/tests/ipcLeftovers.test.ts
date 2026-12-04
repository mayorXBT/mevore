import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournalEntries } from '../src/deleter.js';
import {
  DriveRegistry,
  MainSettingsStore,
  restoreFromJournalById,
  revealById,
} from '../src/ipcBoundary.js';
import { ScanSessionStore } from '../src/session.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-leftovers-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeCandidate(id: string, targetPath: string): ScanCandidate {
  return {
    id,
    path: targetPath,
    name: path.basename(targetPath),
    sizeBytes: 128,
    ageDays: 5,
    lastModifiedIso: '2026-11-20T00:00:00.000Z',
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

describe('IPC leftover hardening pass', () => {
  it('removes synchronous setCustomAgentCommand so only the confirmed setter exists', () => {
    const store = new MainSettingsStore();
    expect('setCustomAgentCommand' in store).toBe(false);
    expect(typeof store.setCustomAgentCommandConfirmed).toBe('function');
  });

  it('stores <custom-command> placeholder and short commandHash in journal instead of raw command text', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const store = new MainSettingsStore();
    const secretCmd = 'custom-runner --token=super-secret {prompt_file}';

    const res = await store.setCustomAgentCommandConfirmed(secretCmd, {
      confirmFn: async () => true,
      journalPath,
    });
    expect(res.ok).toBe(true);

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('settings_updated');
    expect(entries[0].path).toBe('<custom-command>');
    expect(entries[0].commandHash).toMatch(/^[a-f0-9]{12}$/);
    expect(JSON.stringify(entries[0])).not.toContain('super-secret');
  });

  it('re-resolves realpath before reveal and refuses symlinks/junctions escaping detected drives or resolving to UNC', async () => {
    const root = createTempDir();
    const file = path.join(root, 'cache.tmp');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.writeFileSync(file, 'ok');

    const scanStore = new ScanSessionStore();
    scanStore.recordScan([makeCandidate('scan_link_1', file)]);

    const drives = new DriveRegistry('C:\\');
    const launcher = vi.fn().mockResolvedValue(undefined);

    // 1. Symlink/junction resolving outside detected drives (Z:\escaped\file.tmp)
    const outsideRes = await revealById(
      {
        targetId: 'scan_link_1',
        scanSession: scanStore,
        journalPath,
        driveRegistry: drives,
        dryRun: false,
      },
      {
        launcher,
        realpathFn: () => 'Z:\\escaped\\secret.tmp',
      }
    );
    expect(outsideRes.ok).toBe(false);
    expect(launcher).not.toHaveBeenCalled();

    // 2. Symlink/junction resolving to a UNC path
    const uncRes = await revealById(
      {
        targetId: 'scan_link_1',
        scanSession: scanStore,
        journalPath,
        driveRegistry: drives,
        dryRun: false,
      },
      {
        launcher,
        realpathFn: () => '\\\\attacker\\share\\payload.exe',
      }
    );
    expect(uncRes.ok).toBe(false);
    expect(launcher).not.toHaveBeenCalled();

    const blocked = readJournalEntries(journalPath).filter((e) => e.status === 'blocked_policy');
    expect(blocked).toHaveLength(2);
    expect(blocked.every((e) => e.path === '<redacted>')).toBe(true);
  });

  it('restores a legacy journal row with no entryId for a completed Recycle Bin delete', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.mkdirSync(path.dirname(journalPath), { recursive: true });

    // Raw legacy JSONL row with NO entryId
    const legacyRow = {
      timestampIso: '2026-11-10T09:00:00.000Z',
      dryRun: false,
      mode: 'recycle_bin',
      id: 'legacy_temp_42',
      path: 'C:\\Users\\demo\\AppData\\Local\\Temp\\legacy.tmp',
      sizeBytes: 2048,
      status: 'deleted',
      reason: 'Moved to Recycle Bin.',
    };
    fs.writeFileSync(journalPath, JSON.stringify(legacyRow) + '\n', 'utf8');

    const restoreFn = vi.fn().mockResolvedValue({ restored: true, detail: 'Restored.' });
    const res = await restoreFromJournalById(
      { journalEntryId: 'legacy_temp_42', journalPath, dryRun: false },
      { restoreFn }
    );
    expect(res.ok).toBe(true);
    expect(restoreFn).toHaveBeenCalledWith(legacyRow.path, legacyRow.timestampIso);
  });

  it('refuses restoring legacy journal rows (no entryId) that were dry-run, failed, or uninstall_started', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    fs.mkdirSync(path.dirname(journalPath), { recursive: true });

    const legacyRows = [
      {
        timestampIso: '2026-11-10T09:01:00.000Z',
        dryRun: true,
        mode: 'recycle_bin',
        id: 'legacy_dry',
        path: 'C:\\Temp\\dry.tmp',
        sizeBytes: 100,
        status: 'dry_run',
        reason: 'Dry run.',
      },
      {
        timestampIso: '2026-11-10T09:02:00.000Z',
        dryRun: false,
        mode: 'recycle_bin',
        id: 'legacy_err',
        path: 'C:\\Temp\\err.tmp',
        sizeBytes: 100,
        status: 'error',
        reason: 'Access denied.',
      },
      {
        timestampIso: '2026-11-10T09:03:00.000Z',
        dryRun: false,
        mode: 'recycle_bin',
        id: 'legacy_uninst',
        path: '"C:\\Program Files\\App\\uninstall.exe"',
        sizeBytes: 0,
        status: 'uninstall_started',
        reason: 'Uninstaller started.',
      },
    ];
    fs.writeFileSync(journalPath, legacyRows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

    const restoreFn = vi.fn();
    for (const id of ['legacy_dry', 'legacy_err', 'legacy_uninst']) {
      const res = await restoreFromJournalById(
        { journalEntryId: id, journalPath, dryRun: false },
        { restoreFn }
      );
      expect(res.ok).toBe(false);
    }

    expect(restoreFn).not.toHaveBeenCalled();
    const blocked = readJournalEntries(journalPath).filter((e) => e.status === 'blocked_policy');
    expect(blocked).toHaveLength(3);
  });
});
