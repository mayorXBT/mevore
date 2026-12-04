import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appendJournalEntries, readJournalEntries } from '../src/deleter.js';
import {
  ELEVATED_CLEANUP_PS_SCRIPT,
  ELEVATED_DISM_PS_SCRIPT,
  runElevatedBatch,
} from '../src/elevation.js';
import {
  DriveRegistry,
  MainSettingsStore,
  restoreFromJournalById,
  revealById,
  validateRevealPath,
} from '../src/ipcBoundary.js';
import { ScanSessionStore } from '../src/session.js';
import type { InstalledApp } from '../src/types.js';
import { UninstallSessionStore } from '../src/uninstaller.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-followup-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('1. Custom agent command confirmation & persistence', () => {
  it('refuses a set without user confirmation and journals blocked_policy', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const settingsPath = path.join(root, 'settings.json');
    const store = new MainSettingsStore({ storagePath: settingsPath });

    // Omitted confirmFn -> refused
    const noConfirm = await store.setCustomAgentCommandConfirmed('my-cli --prompt {prompt_file}', {
      journalPath,
    });
    expect(noConfirm.ok).toBe(false);
    expect(store.getCustomAgentCommand()).toBeUndefined();

    // User clicked Cancel (confirmFn returns false) -> refused
    const cancelled = await store.setCustomAgentCommandConfirmed('my-cli --prompt {prompt_file}', {
      confirmFn: async () => false,
      journalPath,
    });
    expect(cancelled.ok).toBe(false);
    expect(store.getCustomAgentCommand()).toBeUndefined();

    // Empty or over-long -> refused
    const empty = await store.setCustomAgentCommandConfirmed('   ', {
      confirmFn: async () => true,
      journalPath,
    });
    expect(empty.ok).toBe(false);

    const tooLong = await store.setCustomAgentCommandConfirmed(`${'a'.repeat(510)} {prompt_file}`, {
      confirmFn: async () => true,
      journalPath,
    });
    expect(tooLong.ok).toBe(false);

    const entries = readJournalEntries(journalPath);
    expect(entries.length).toBe(4);
    expect(entries.every((e) => e.status === 'blocked_policy')).toBe(true);
  });

  it('persists a confirmed custom command across restarts and drops invalid stored values on load', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const settingsPath = path.join(root, 'settings.json');

    const store1 = new MainSettingsStore({ storagePath: settingsPath });
    const ok = await store1.setCustomAgentCommandConfirmed('my-cli --prompt {prompt_file}', {
      confirmFn: async (cmd) => cmd === 'my-cli --prompt {prompt_file}',
      journalPath,
    });
    expect(ok.ok).toBe(true);
    expect(store1.getCustomAgentCommand()).toBe('my-cli --prompt {prompt_file}');
    expect(readJournalEntries(journalPath).some((e) => e.status === 'settings_updated')).toBe(true);

    // Reload from disk in a fresh store instance
    const store2 = new MainSettingsStore({ storagePath: settingsPath });
    expect(store2.getCustomAgentCommand()).toBe('my-cli --prompt {prompt_file}');

    // Corrupt persisted file with invalid command (missing placeholder / control char) -> dropped on load
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ customAgentCommand: 'evil.exe\nwhoami' }),
      'utf8'
    );
    const store3 = new MainSettingsStore({ storagePath: settingsPath });
    expect(store3.getCustomAgentCommand()).toBeUndefined();
  });
});

describe('2. Reveal hardening & blocked_policy path redaction', () => {
  it('refuses UNC and device paths before fs.existsSync is ever called', () => {
    const existsSpy = vi.spyOn(fs, 'existsSync');
    const drives = new DriveRegistry('C:\\');

    try {
      expect(validateRevealPath('\\\\server\\share\\file.tmp', { driveRegistry: drives }).ok).toBe(false);
      expect(validateRevealPath('\\\\?\\UNC\\server\\share\\file.tmp', { driveRegistry: drives }).ok).toBe(false);
      expect(validateRevealPath('\\\\.\\PhysicalDrive0', { driveRegistry: drives }).ok).toBe(false);
      expect(validateRevealPath('\\\\?\\C:\\Windows\\Temp\\a.tmp', { driveRegistry: drives }).ok).toBe(false);
      expect(existsSpy).not.toHaveBeenCalled();
    } finally {
      existsSpy.mockRestore();
    }
  });

  it('accepts apostrophe and $Recycle.Bin paths under a detected drive and rejects traversal or unknown drives', () => {
    const drives = new DriveRegistry('C:\\');

    expect(
      validateRevealPath("C:\\Users\\O'Brien\\AppData\\Local\\Temp\\note.tmp", {
        driveRegistry: drives,
        skipExistsCheck: true,
      }).ok
    ).toBe(true);

    expect(
      validateRevealPath('C:\\$Recycle.Bin\\S-1-5-21\\cache.tmp', {
        driveRegistry: drives,
        skipExistsCheck: true,
      }).ok
    ).toBe(true);

    expect(
      validateRevealPath('C:\\Temp\\..\\Windows\\System32\\cmd.exe', {
        driveRegistry: drives,
        skipExistsCheck: true,
      }).ok
    ).toBe(false);

    expect(
      validateRevealPath('Z:\\Temp\\other.tmp', {
        driveRegistry: drives,
        skipExistsCheck: true,
      }).ok
    ).toBe(false);
  });

  it('refuses planted blocked_policy entries in reveal and never stores raw renderer input in blocked_policy path', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const drives = new DriveRegistry('C:\\');

    // Attempt to plant a path via drive_unknown
    drives.validateDrive('\\\\attacker\\share\\payload.exe', journalPath);
    const planted = readJournalEntries(journalPath);
    expect(planted).toHaveLength(1);
    expect(planted[0].status).toBe('blocked_policy');
    expect(planted[0].path).toBe('<redacted>');

    // Even if a blocked_policy entry somehow existed in the journal, revealById must refuse it
    appendJournalEntries(journalPath, [
      {
        entryId: 'jr_blocked_planted',
        timestampIso: '2026-12-04T12:00:00.000Z',
        dryRun: false,
        mode: 'recycle_bin',
        id: 'planted',
        path: 'C:\\Temp\\planted.tmp',
        sizeBytes: 0,
        status: 'blocked_policy',
        reason: 'Blocked.',
      },
    ]);

    const launcher = vi.fn();
    const scanStore = new ScanSessionStore();
    const res = await revealById(
      {
        targetId: 'jr_blocked_planted',
        scanSession: scanStore,
        journalPath,
        dryRun: true,
        driveRegistry: drives,
      },
      { launcher }
    );
    expect(res.ok).toBe(false);
    expect(launcher).not.toHaveBeenCalled();
  });
});

describe('3. Cheap fixes: random entryId, uninstall_started status, and parameterized elevation', () => {
  it('generates distinct random entryIds for identical entries while keeping older ids readable', () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    appendJournalEntries(journalPath, [
      {
        timestampIso: '2026-12-04T12:00:00.000Z',
        dryRun: true,
        mode: 'recycle_bin',
        id: 'same_id',
        path: 'C:\\Temp\\same.tmp',
        sizeBytes: 10,
        status: 'dry_run',
        reason: 'Dry run.',
      },
    ]);
    appendJournalEntries(journalPath, [
      {
        timestampIso: '2026-12-04T12:00:00.000Z',
        dryRun: true,
        mode: 'recycle_bin',
        id: 'same_id',
        path: 'C:\\Temp\\same.tmp',
        sizeBytes: 10,
        status: 'dry_run',
        reason: 'Dry run.',
      },
    ]);
    // Legacy explicit entryId stays preserved
    appendJournalEntries(journalPath, [
      {
        entryId: 'jr_legacy_abc123',
        timestampIso: '2026-12-04T12:00:00.000Z',
        dryRun: true,
        mode: 'recycle_bin',
        id: 'legacy_id',
        path: 'C:\\Temp\\legacy.tmp',
        sizeBytes: 10,
        status: 'dry_run',
        reason: 'Dry run.',
      },
    ]);

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(3);
    expect(entries[0].entryId).toBeTruthy();
    expect(entries[1].entryId).toBeTruthy();
    expect(entries[0].entryId).not.toBe(entries[1].entryId);
    expect(entries[2].entryId).toBe('jr_legacy_abc123');
  });

  it('marks Stage 1 uninstall rows as uninstall_started and refuses restoring them', async () => {
    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const app: InstalledApp = {
      id: 'app_demo_uninst',
      name: 'DemoApp',
      publisher: 'Demo Corp',
      version: '1.0.0',
      installLocation: 'C:\\Users\\demo\\AppData\\Local\\DemoApp',
      uninstallString: '"C:\\Users\\demo\\AppData\\Local\\DemoApp\\uninstall.exe"',
      estimatedSizeBytes: 1024,
      lastUsedIso: null,
      daysSinceUsed: 30,
      isProtectedSystemApp: false,
      leftovers: [],
    };

    const store = new UninstallSessionStore();
    store.recordApps([app]);
    const s1 = await store.executeStage1(
      {
        appId: app.id,
        appData: path.join(root, 'Roaming'),
        localAppData: path.join(root, 'Local'),
        journalPath,
        dryRun: false,
      },
      { uninstallRunner: async () => ({ ok: true, detail: 'Uninstalled.' }) }
    );
    expect(s1.ok).toBe(true);

    const entries = readJournalEntries(journalPath);
    expect(entries).toHaveLength(1);
    expect(entries[0].status).toBe('uninstall_started');

    const restoreFn = vi.fn();
    const restoreRes = await restoreFromJournalById(
      { journalEntryId: entries[0].entryId!, journalPath, dryRun: false },
      { restoreFn }
    );
    expect(restoreRes.ok).toBe(false);
    expect(restoreRes.reason.toLowerCase()).toContain('uninstall');
    expect(restoreFn).not.toHaveBeenCalled();
  });

  it('uses static parameterized scripts in elevation.ts without interpolating curly-quote or special paths', async () => {
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('param(');
    expect(ELEVATED_CLEANUP_PS_SCRIPT).toContain('ConvertFrom-Json');
    expect(ELEVATED_DISM_PS_SCRIPT).toContain('param(');

    const root = createTempDir();
    const journalPath = path.join(root, 'logs', 'journal.jsonl');
    const trickyPath = "C:\\Windows\\Temp\\O'Brien\u2019s $(calc) & ; `test`.tmp";
    let capturedScriptText = '';

    const executor = vi.fn().mockImplementation(async (scriptPath: string, statusPath: string) => {
      capturedScriptText = fs.readFileSync(scriptPath, 'utf8');
      fs.writeFileSync(
        statusPath,
        JSON.stringify({ ok: true, results: [{ id: 'elev_1', ok: true, reason: 'Deleted.' }] }),
        'utf8'
      );
      return { launched: true, uacDenied: false };
    });

    const res = await runElevatedBatch(
      {
        items: [
          {
            id: 'elev_1',
            path: trickyPath,
            sizeBytes: 512,
            category: 'temp',
            mode: 'recycle_bin',
          },
        ],
        dryRun: false,
        journalPath,
      },
      { executor }
    );

    expect(res.freedBytes).toBe(512);
    // The PowerShell script text must NEVER contain the interpolated tricky path!
    expect(capturedScriptText).not.toContain("O'Brien");
    expect(capturedScriptText).not.toContain('$(calc)');
    expect(capturedScriptText).not.toContain('\u2019');
  });
});
