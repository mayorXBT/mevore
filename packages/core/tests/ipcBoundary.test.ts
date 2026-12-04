import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendJournalEntries, readJournalEntries } from '../src/deleter.js';
import {
  DriveRegistry,
  MainSettingsStore,
  ProcessRegistry,
  restoreFromJournalById,
  revealById,
  validateRevealPath,
} from '../src/ipcBoundary.js';
import { ScanSessionStore } from '../src/session.js';
import { RESTORE_RECYCLE_BIN_PS_SCRIPT } from '../src/shellActions.js';
import type { ScanCandidate } from '../src/types.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-ipc-hardening-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeCandidate(id: string, targetPath: string): ScanCandidate {
  return {
    id,
    path: targetPath,
    name: path.basename(targetPath),
    sizeBytes: 256,
    ageDays: 10,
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

describe('IPC input hardening boundary', () => {
  describe('1. mevore:restore (journal ID lookup & parameterized PowerShell)', () => {
    it('never interpolates paths into PowerShell script text (reads env var only)', () => {
      expect(RESTORE_RECYCLE_BIN_PS_SCRIPT).toContain('$env:MEVORE_RESTORE_TARGET');
      expect(RESTORE_RECYCLE_BIN_PS_SCRIPT).not.toContain('${');
    });

    it('rejects unknown journal entry IDs and non-recycle-bin entries and journals blocked_policy', async () => {
      const root = createTempDir();
      const journalPath = path.join(root, 'logs', 'journal.jsonl');

      appendJournalEntries(journalPath, [
        {
          entryId: 'jr_perm_1',
          timestampIso: '2026-12-04T10:00:00.000Z',
          dryRun: false,
          mode: 'permanent',
          id: 'temp_1',
          path: 'C:\\Temp\\perm.tmp',
          sizeBytes: 100,
          status: 'deleted',
          reason: 'Permanently deleted.',
        },
        {
          entryId: 'jr_dry_1',
          timestampIso: '2026-12-04T10:01:00.000Z',
          dryRun: true,
          mode: 'recycle_bin',
          id: 'temp_2',
          path: 'C:\\Temp\\dry.tmp',
          sizeBytes: 100,
          status: 'dry_run',
          reason: 'Dry run.',
        },
      ]);

      const restoreFn = vi.fn();

      const unknownRes = await restoreFromJournalById(
        { journalEntryId: 'forged_entry_id', journalPath, dryRun: false },
        { restoreFn }
      );
      expect(unknownRes.ok).toBe(false);
      expect(restoreFn).not.toHaveBeenCalled();

      const permRes = await restoreFromJournalById(
        { journalEntryId: 'jr_perm_1', journalPath, dryRun: false },
        { restoreFn }
      );
      expect(permRes.ok).toBe(false);
      expect(permRes.reason.toLowerCase()).toContain('recycle bin');
      expect(restoreFn).not.toHaveBeenCalled();

      const dryRes = await restoreFromJournalById(
        { journalEntryId: 'jr_dry_1', journalPath, dryRun: false },
        { restoreFn }
      );
      expect(dryRes.ok).toBe(false);
      expect(restoreFn).not.toHaveBeenCalled();

      const blocked = readJournalEntries(journalPath).filter((e) => e.status === 'blocked_policy');
      expect(blocked).toHaveLength(3);
    });

    it('restores a verified Recycle Bin journal entry even when path has curly quotes', async () => {
      const root = createTempDir();
      const journalPath = path.join(root, 'logs', 'journal.jsonl');
      const trickyPath = 'C:\\Temp\\user\u2019s; calc.exe \u2018note\u2019.tmp';

      appendJournalEntries(journalPath, [
        {
          entryId: 'jr_ok_curly',
          timestampIso: '2026-12-04T10:02:00.000Z',
          dryRun: false,
          mode: 'recycle_bin',
          id: 'temp_curly',
          path: trickyPath,
          sizeBytes: 512,
          status: 'deleted',
          reason: 'Moved to Recycle Bin.',
        },
      ]);

      const restoreFn = vi.fn().mockResolvedValue({ restored: true, detail: 'Restored.' });
      const res = await restoreFromJournalById(
        { journalEntryId: 'jr_ok_curly', journalPath, dryRun: false },
        { restoreFn }
      );
      expect(res.ok).toBe(true);
      expect(restoreFn).toHaveBeenCalledWith(trickyPath, '2026-12-04T10:02:00.000Z');
    });
  });

  describe('2. mevore:reveal (ID resolution + path validation + args array)', () => {
    it('rejects paths with quotes, curly quotes, control chars, shell metacharacters, or relative paths', () => {
      const dir = createTempDir();
      const goodFile = path.join(dir, 'normal.tmp');
      fs.writeFileSync(goodFile, 'ok');

      expect(validateRevealPath(goodFile).ok).toBe(true);
      expect(validateRevealPath('relative\\path.tmp').ok).toBe(false);
      expect(validateRevealPath(`${goodFile}" & calc.exe`).ok).toBe(false);
      expect(validateRevealPath(`${dir}\\bad\u2019quote.tmp`).ok).toBe(false);
      expect(validateRevealPath(`${dir}\\bad\x00null.tmp`).ok).toBe(false);
      expect(validateRevealPath(`${dir}\\bad;cmd.tmp`).ok).toBe(false);
      expect(validateRevealPath(`${dir}\\does-not-exist.tmp`).ok).toBe(false);
    });

    it('rejects unknown IDs and journals blocked_policy; resolves valid scan IDs with args array', async () => {
      const root = createTempDir();
      const file = path.join(root, 'cache.tmp');
      const journalPath = path.join(root, 'logs', 'journal.jsonl');
      fs.writeFileSync(file, 'ok');

      const scanStore = new ScanSessionStore();
      scanStore.recordScan([makeCandidate('scan_item_1', file)]);

      const launcher = vi.fn().mockResolvedValue(undefined);

      const unknown = await revealById(
        { targetId: 'forged_reveal_id', scanSession: scanStore, journalPath, dryRun: false },
        { launcher }
      );
      expect(unknown.ok).toBe(false);
      expect(launcher).not.toHaveBeenCalled();
      expect(readJournalEntries(journalPath)[0].status).toBe('blocked_policy');

      const valid = await revealById(
        { targetId: 'scan_item_1', scanSession: scanStore, journalPath, dryRun: false },
        { launcher }
      );
      expect(valid.ok).toBe(true);
      expect(launcher).toHaveBeenCalledWith('explorer.exe', ['/select,', file]);
    });
  });

  describe('3. MainSettingsStore (main-owned custom AI command)', () => {
    it('ignores renderer-supplied customCommand on scan requests and journals blocked_policy', async () => {
      const root = createTempDir();
      const journalPath = path.join(root, 'logs', 'journal.jsonl');
      const settings = new MainSettingsStore();

      const resolved = settings.resolveAgentConfigForScan(
        {
          provider: 'custom',
          customCommand: 'powershell -c calc.exe {prompt_file}',
        },
        journalPath
      );

      expect(resolved.customCommand).toBeUndefined();
      const entries = readJournalEntries(journalPath);
      expect(entries).toHaveLength(1);
      expect(entries[0].status).toBe('blocked_policy');

      // Dedicated confirmed setter rejects invalid commands
      expect(
        (await settings.setCustomAgentCommandConfirmed('no-placeholder-here', { confirmFn: async () => true, journalPath })).ok
      ).toBe(false);
      expect(
        (await settings.setCustomAgentCommandConfirmed('cmd\nwhoami {prompt_file}', { confirmFn: async () => true, journalPath })).ok
      ).toBe(false);

      // Valid confirmed setter stores command in main and scan uses ONLY that stored command
      expect(
        (await settings.setCustomAgentCommandConfirmed('my-cli --prompt {prompt_file}', { confirmFn: async () => true, journalPath })).ok
      ).toBe(true);
      const next = settings.resolveAgentConfigForScan(
        { provider: 'custom', customCommand: 'evil.exe {prompt_file}' },
        journalPath
      );
      expect(next.customCommand).toBe('my-cli --prompt {prompt_file}');
    });
  });

  describe('4. DriveRegistry & ProcessRegistry (validated drive and PID boundaries)', () => {
    it('rejects unknown drives, shell metacharacters, and curly quotes and journals blocked_policy', () => {
      const root = createTempDir();
      const journalPath = path.join(root, 'logs', 'journal.jsonl');
      const registry = new DriveRegistry('C:\\');
      registry.recordDrives([
        {
          drive: 'C:\\',
          label: 'Windows',
          kind: 'fixed',
          totalBytes: 100,
          freeBytes: 50,
          usedBytes: 50,
          isSystemDrive: true,
        },
        {
          drive: 'D:\\',
          label: 'Games',
          kind: 'fixed',
          totalBytes: 100,
          freeBytes: 50,
          usedBytes: 50,
          isSystemDrive: false,
        },
      ]);

      expect(registry.validateDrive('C:\\', journalPath).ok).toBe(true);
      expect(registry.validateDrive('d:\\', journalPath).drive).toBe('D:\\');
      expect(registry.validateDrive('Z:\\', journalPath).ok).toBe(false);
      expect(registry.validateDrive('C:\\; calc.exe', journalPath).ok).toBe(false);
      expect(registry.validateDrive('C:\\\u2019&whoami', journalPath).ok).toBe(false);

      const blocked = readJournalEntries(journalPath).filter((e) => e.status === 'blocked_policy');
      expect(blocked).toHaveLength(3);
    });

    it('rejects unknown or protected system PIDs regardless of renderer-supplied process name', () => {
      const root = createTempDir();
      const journalPath = path.join(root, 'logs', 'journal.jsonl');
      const procs = new ProcessRegistry();
      procs.recordProcesses([
        {
          pid: 600,
          name: 'lsass.exe',
          memoryMb: 50,
          cpuPercent: 1,
          gpuPercent: 0,
          isSystem: true,
          safeToQuit: false,
          quitReason: 'Core Windows process.',
        },
        {
          pid: 4242,
          name: 'node.exe',
          memoryMb: 900,
          cpuPercent: 0,
          gpuPercent: 0,
          isSystem: false,
          safeToQuit: true,
          quitReason: 'Idle.',
        },
      ]);

      expect(procs.resolveQuitTarget(600, journalPath).ok).toBe(false);
      expect(procs.resolveQuitTarget(99999, journalPath).ok).toBe(false);
      const ok = procs.resolveQuitTarget(4242, journalPath);
      expect(ok.ok).toBe(true);
      expect(ok.process?.name).toBe('node.exe');
      expect(readJournalEntries(journalPath).filter((e) => e.status === 'blocked_policy')).toHaveLength(2);
    });
  });
});
