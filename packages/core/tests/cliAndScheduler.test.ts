import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runHeadlessCli } from '../src/cli.js';
import { readJournalEntries } from '../src/deleter.js';
import {
  filterRoutineEligibleCategories,
  runScheduledRoutineOnce,
} from '../src/scheduler.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-cli-sched-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('headless CLI (--scan --plain / --json / --demo)', () => {
  it('outputs valid JSON in --scan --json --demo mode with zero disk access', async () => {
    const out = await runHeadlessCli(['--scan', '--json', '--demo']);
    expect(out.exitCode).toBe(0);
    const parsed = JSON.parse(out.stdout);
    expect(Array.isArray(parsed.candidates)).toBe(true);
    expect(parsed.candidates.length).toBeGreaterThan(0);
    expect(parsed.demo).toBe(true);
  });

  it('outputs readable plain-text summary including culprit lines in --scan --plain --demo', async () => {
    const out = await runHeadlessCli(['--scan', '--plain', '--demo']);
    expect(out.exitCode).toBe(0);
    expect(out.stdout).toContain('Mevore Read-Only Scan');
    expect(out.stdout).toContain('mostly in');
  });

  it('refuses destructive flags on the headless CLI', async () => {
    const out = await runHeadlessCli(['--delete']);
    expect(out.exitCode).toBe(1);
    expect(out.stderr.toLowerCase()).toContain('read-only');
  });
});

describe('opt-in scheduled safe routines', () => {
  it('restricts approved categories strictly to safe regeneratable caches', () => {
    const filtered = filterRoutineEligibleCategories([
      'temp',
      'package_cache',
      'old_downloads',
      'dev_artifacts',
      'winsxs',
      'virtual_disks',
    ]);
    expect(filtered).toEqual(['temp', 'package_cache']);
  });

  it('remains completely inactive in demo, dryRun, or disabled mode', async () => {
    const root = createTempDir();
    const recycleMock = vi.fn();
    const notifyMock = vi.fn();

    for (const flags of [
      { enabled: false, dryRun: false, demo: false },
      { enabled: true, dryRun: true, demo: false },
      { enabled: true, dryRun: false, demo: true },
    ]) {
      const res = await runScheduledRoutineOnce(
        {
          config: {
            enabled: flags.enabled,
            cadence: 'weekly',
            approvedCategories: ['temp'],
          },
          dryRun: flags.dryRun,
          demo: flags.demo,
          journalPath: path.join(root, 'logs', 'journal.jsonl'),
          targets: [],
        },
        { recycleFn: recycleMock, onSummary: notifyMock }
      );
      expect(res.ran).toBe(false);
    }

    expect(recycleMock).not.toHaveBeenCalled();
    expect(notifyMock).not.toHaveBeenCalled();
  });

  it('cleans only approved safe non-admin caches via Recycle Bin, re-checks guards, journals, and notifies', async () => {
    const root = createTempDir();
    const fakeProfile = path.join(root, 'User');
    const tempDir = path.join(fakeProfile, 'AppData', 'Local', 'Temp');
    const downloadsDir = path.join(fakeProfile, 'Downloads');
    const journalPath = path.join(root, 'logs', 'journal.jsonl');

    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(downloadsDir, { recursive: true });
    const tempFile = path.join(tempDir, 'stale.tmp');
    const dlFile = path.join(downloadsDir, 'old.zip');
    fs.writeFileSync(tempFile, 'x'.repeat(2048));
    fs.writeFileSync(dlFile, 'y'.repeat(4096));

    const recycleMock = vi.fn().mockResolvedValue(undefined);
    const notifyMock = vi.fn();

    const res = await runScheduledRoutineOnce(
      {
        config: {
          enabled: true,
          cadence: 'weekly',
          approvedCategories: ['temp', 'old_downloads'],
        },
        dryRun: false,
        demo: false,
        journalPath,
        targets: [
          {
            id: 'user-temp',
            category: 'temp',
            groupTitle: 'User temporary files',
            paths: [tempDir],
            defaultLevel: 'safe',
            scanChildren: true,
          },
          {
            id: 'old-downloads',
            category: 'old_downloads',
            groupTitle: 'Old Downloads',
            paths: [downloadsDir],
            defaultLevel: 'balanced',
            scanChildren: true,
          },
        ],
      },
      {
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        activityGuard: { runningProcesses: () => new Set(), fileLockProbe: () => ({ locked: false }) },
        recycleFn: recycleMock,
        onSummary: notifyMock,
      }
    );

    expect(res.ran).toBe(true);
    expect(res.freedBytes).toBe(2048);
    expect(recycleMock).toHaveBeenCalledTimes(1);
    expect(recycleMock).toHaveBeenCalledWith(tempFile);
    expect(recycleMock).not.toHaveBeenCalledWith(dlFile);
    expect(notifyMock).toHaveBeenCalledTimes(1);
    expect(readJournalEntries(journalPath)).toHaveLength(1);
  });
});
