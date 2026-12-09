import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readJournalEntries } from '../src/deleter.js';
import { createDemoSessionState } from '../src/demo.js';
import {
  buildExplorerSelectArgs,
  RESTORE_RECYCLE_BIN_PS_SCRIPT,
  restoreFromRecycleBin,
  revealInExplorer,
} from '../src/shellActions.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-shell-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('shellActions (reveal & restore)', () => {
  it('builds explorer /select argument cleanly and invokes injected launcher', async () => {
    const target = 'C:\\Users\\demo\\AppData\\Local\\Temp\\stale-file.tmp';
    expect(buildExplorerSelectArgs(target)).toEqual(['/select,', target]);

    const launcher = vi.fn().mockResolvedValue(undefined);
    const res = await revealInExplorer(target, { launcher });
    expect(res.ok).toBe(true);
    expect(res.simulated).toBe(false);
    expect(launcher).toHaveBeenCalledWith('explorer.exe', ['/select,', target]);
  });

  it('simulates revealInExplorer in dryRun or demo mode without launching Explorer', async () => {
    const launcher = vi.fn().mockResolvedValue(undefined);
    const res = await revealInExplorer('C:\\Temp\\demo.bin', { dryRun: true, launcher });
    expect(res.ok).toBe(true);
    expect(res.simulated).toBe(true);
    expect(launcher).not.toHaveBeenCalled();
  });

  it('restores a recycled item via injected adapter and appends a restored journal entry', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const restoreFn = vi.fn().mockResolvedValue({ restored: true, detail: 'Restored from Recycle Bin.' });

    const res = await restoreFromRecycleBin(
      {
        id: 'temp_1',
        originalPath: 'C:\\Users\\demo\\AppData\\Local\\Temp\\old.log',
        sizeBytes: 4096,
        deletedAtIso: '2026-12-04T10:00:00.000Z',
        journalPath,
        dryRun: false,
      },
      {
        restoreFn,
        nowIso: () => '2026-12-04T10:05:00.000Z',
      }
    );

    expect(res.ok).toBe(true);
    expect(res.simulated).toBe(false);
    expect(restoreFn).toHaveBeenCalledTimes(1);

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('restored');
    expect(entries[0].id).toBe('temp_1');
    expect(entries[0].path).toBe('C:\\Users\\demo\\AppData\\Local\\Temp\\old.log');
  });

  it('simulates restoreFromRecycleBin in dryRun without touching Recycle Bin and journals dry_run', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const restoreFn = vi.fn().mockResolvedValue({ restored: true, detail: 'should not run' });

    const res = await restoreFromRecycleBin(
      {
        id: 'temp_2',
        originalPath: 'C:\\Users\\demo\\AppData\\Local\\Temp\\dry.log',
        sizeBytes: 1024,
        journalPath,
        dryRun: true,
      },
      { restoreFn }
    );

    expect(res.ok).toBe(true);
    expect(res.simulated).toBe(true);
    expect(restoreFn).not.toHaveBeenCalled();

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].dryRun).toBe(true);
    expect(entries[0].status).toBe('restored');
  });

  it('simulates restore and reveal inside demo session without touching disk', () => {
    const demo = createDemoSessionState();
    const reveal = demo.simulateReveal('%USERPROFILE%\\AppData\\Local\\npm-cache');
    expect(reveal.ok).toBe(true);
    expect(reveal.simulated).toBe(true);

    const restore = demo.simulateRestore('demo_pkg_npm', '%USERPROFILE%\\AppData\\Local\\npm-cache', 1024);
    expect(restore.ok).toBe(true);
    expect(restore.simulated).toBe(true);
    expect(demo.getJournal().entries[0].status).toBe('restored');
  });

  it('refuses to mark restore ok when verifyExists reports item is still missing on disk', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const restoreFn = vi.fn().mockResolvedValue({ restored: true, detail: 'Restored from Recycle Bin.' });

    const res = await restoreFromRecycleBin(
      {
        id: 'temp_missing',
        originalPath: 'C:\\Users\\demo\\AppData\\Local\\Temp\\missing.log',
        sizeBytes: 2048,
        journalPath,
        dryRun: false,
      },
      {
        restoreFn,
        verifyExists: () => false,
      }
    );

    expect(res.ok).toBe(false);
    expect(res.reason).toContain('did not confirm');
    expect(readJournalEntries(journalPath)).toHaveLength(0);
    expect(RESTORE_RECYCLE_BIN_PS_SCRIPT).toContain('Test-Path -LiteralPath $raw');
    expect(RESTORE_RECYCLE_BIN_PS_SCRIPT).toContain('RESTORE_NOT_CONFIRMED');
  });
});
