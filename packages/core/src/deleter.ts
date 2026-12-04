import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ActivityGuardOptions } from './activityGuard.js';
import { checkDenylist, type DenylistOptions } from './denylist.js';
import type { ElevationExecutor } from './elevation.js';
import type {
  DeleteItemResult,
  DeleteMode,
  DeleteRequest,
  DeleteSummary,
  JournalEntry,
} from './types.js';

export type RecycleFn = (targetPath: string) => Promise<void>;
export type PermanentDeleteFn = (targetPath: string) => Promise<void>;

export interface DeleterOptions {
  denylistOptions?: DenylistOptions;
  activityGuard?: ActivityGuardOptions;
  elevationExecutor?: ElevationExecutor;
  recycleFn?: RecycleFn;
  permanentDeleteFn?: PermanentDeleteFn;
  nowIso?: () => string;
}

const RECYCLE_BIN_PS_SCRIPT = [
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$p = $env:MEVORE_RECYCLE_TARGET',
  'if (-not $p) { throw "Missing recycle target" }',
  'if (Test-Path -LiteralPath $p -PathType Container) {',
  '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, "OnlyErrorDialogs", "SendToRecycleBin")',
  '} elseif (Test-Path -LiteralPath $p -PathType Leaf) {',
  '  [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin")',
  '} else {',
  '  throw "Path does not exist"',
  '}',
].join('\n');

/**
 * Sends a file or directory to the Windows Recycle Bin using Shell APIs via PowerShell
 * (Microsoft.VisualBasic.FileIO.FileSystem). Passes the target via an environment variable
 * rather than interpolating into script text. Never permanently deletes.
 */
export function sendToWindowsRecycleBin(targetPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', RECYCLE_BIN_PS_SCRIPT],
      {
        windowsHide: true,
        timeout: 60_000,
        env: { ...process.env, MEVORE_RECYCLE_TARGET: targetPath },
      },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      }
    );
  });
}

async function defaultPermanentDelete(targetPath: string): Promise<void> {
  await fs.promises.rm(targetPath, { recursive: true, force: false });
}

export function appendJournalEntries(journalPath: string, entries: JournalEntry[]): void {
  if (entries.length === 0) return;
  const dir = path.dirname(journalPath);
  fs.mkdirSync(dir, { recursive: true });
  const stamped = entries.map((e, idx) => ({
    ...e,
    entryId:
      e.entryId ||
      `jr_${crypto
        .createHash('sha1')
        .update(`${e.timestampIso}:${e.id}:${e.path}:${e.status}:${idx}`)
        .digest('hex')
        .slice(0, 12)}`,
  }));
  const lines = stamped.map((e) => JSON.stringify(e)).join('\n') + '\n';
  fs.appendFileSync(journalPath, lines, 'utf8');
}

export function readJournalEntries(journalPath: string): JournalEntry[] {
  if (!fs.existsSync(journalPath)) return [];
  const raw = fs.readFileSync(journalPath, 'utf8');
  return raw
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as JournalEntry);
}

/**
 * Executes confirmed deletions with strict safety enforcement:
 * 1. Only processes items explicitly listed in `confirmedIds`.
 * 2. Re-checks the hard denylist (including symlink resolution) immediately before deleting.
 * 3. Refuses report-only (Docker/WSL) and DISM-only (WinSxS) items.
 * 4. Defaults to Recycle Bin; permanent delete requires `mode: 'permanent'` AND `allowPermanentDelete: true`.
 * 5. Supports `dryRun: true` (zero filesystem mutations, still logs to journal).
 * 6. Appends every decision to the local JSONL audit journal.
 */
export async function executeDelete(
  request: DeleteRequest,
  options: DeleterOptions = {}
): Promise<DeleteSummary> {
  const mode: DeleteMode =
    request.mode === 'permanent' && request.allowPermanentDelete === true
      ? 'permanent'
      : 'recycle_bin';
  const dryRun = Boolean(request.dryRun);
  const confirmedSet = new Set(request.confirmedIds);
  const recycleFn = options.recycleFn ?? sendToWindowsRecycleBin;
  const permanentDeleteFn = options.permanentDeleteFn ?? defaultPermanentDelete;
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  const results: DeleteItemResult[] = [];
  const journalEntries: JournalEntry[] = [];
  let freedBytes = 0;

  for (const candidate of request.candidates) {
    if (!confirmedSet.has(candidate.id)) {
      continue;
    }

    let result: DeleteItemResult;

    // Policy check: report-only (Docker/WSL) & DISM-only (WinSxS)
    if (candidate.reportOnly) {
      result = {
        id: candidate.id,
        path: candidate.path,
        sizeBytes: candidate.sizeBytes,
        status: 'blocked_policy',
        mode,
        reason: 'Report-only item (Docker/WSL virtual disk) cannot be deleted by Mevore.',
      };
    } else if (candidate.dismOnly) {
      result = {
        id: candidate.id,
        path: candidate.path,
        sizeBytes: candidate.sizeBytes,
        status: 'blocked_policy',
        mode,
        reason: 'WinSxS cannot be file-deleted; run official DISM component cleanup instead.',
      };
    } else {
      // Pass 2: Re-verify hard denylist immediately before delete (cannot be overridden by AI)
      const guard = checkDenylist(candidate.path, options.denylistOptions);
      if (!guard.allowed) {
        result = {
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'blocked_denylist',
          mode,
          reason: guard.reason || 'Blocked by hard denylist.',
        };
      } else if (dryRun) {
        freedBytes += candidate.sizeBytes;
        result = {
          id: candidate.id,
          path: candidate.path,
          sizeBytes: candidate.sizeBytes,
          status: 'dry_run',
          mode,
          reason: `Dry run: would delete via ${mode === 'recycle_bin' ? 'Recycle Bin' : 'permanent delete'}.`,
        };
      } else {
        try {
          if (mode === 'recycle_bin') {
            await recycleFn(candidate.path);
          } else {
            await permanentDeleteFn(candidate.path);
          }
          freedBytes += candidate.sizeBytes;
          result = {
            id: candidate.id,
            path: candidate.path,
            sizeBytes: candidate.sizeBytes,
            status: 'deleted',
            mode,
            reason:
              mode === 'recycle_bin'
                ? 'Moved to Recycle Bin.'
                : 'Permanently deleted (opt-in enabled).',
          };
        } catch (err) {
          result = {
            id: candidate.id,
            path: candidate.path,
            sizeBytes: candidate.sizeBytes,
            status: 'error',
            mode,
            reason: err instanceof Error ? err.message : String(err),
          };
        }
      }
    }

    results.push(result);
    journalEntries.push({
      timestampIso: nowIso(),
      dryRun,
      mode: result.mode,
      id: result.id,
      path: result.path,
      sizeBytes: result.sizeBytes,
      status: result.status,
      reason: result.reason,
    });
  }

  appendJournalEntries(request.journalPath, journalEntries);

  return {
    dryRun,
    mode,
    freedBytes,
    results,
    journalPath: request.journalPath,
  };
}

export interface DismCleanupResult {
  dryRun: boolean;
  command: string;
  executed: boolean;
  stdout: string;
  stderr: string;
}

/**
 * Official WinSxS component store cleanup via DISM. Never deletes WinSxS files directly.
 * Requires Administrator elevation when dryRun is false.
 */
export function runDismComponentCleanup(dryRun = true): Promise<DismCleanupResult> {
  const args = ['/Online', '/Cleanup-Image', '/StartComponentCleanup'];
  const command = `DISM.exe ${args.join(' ')}`;

  if (dryRun) {
    return Promise.resolve({
      dryRun: true,
      command,
      executed: false,
      stdout: `Dry run: would execute "${command}" with Administrator elevation.`,
      stderr: '',
    });
  }

  return new Promise((resolve, reject) => {
    execFile('DISM.exe', args, { windowsHide: true, timeout: 10 * 60_000 }, (err, stdout, stderr) => {
      if (err) {
        reject(err);
        return;
      }
      resolve({
        dryRun: false,
        command,
        executed: true,
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
}
