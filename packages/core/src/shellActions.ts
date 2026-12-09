import { execFile } from 'node:child_process';
import { appendJournalEntries } from './deleter.js';

export type ShellLauncherFn = (command: string, args: string[]) => Promise<void>;

export interface RevealOptions {
  dryRun?: boolean;
  demo?: boolean;
  launcher?: ShellLauncherFn;
}

export interface ShellActionResult {
  ok: boolean;
  simulated: boolean;
  reason: string;
}

export function buildExplorerSelectArgs(targetPath: string): string[] {
  return ['/select,', targetPath];
}

function defaultExplorerLauncher(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 15_000 }, (err) => {
      // explorer.exe often exits with code 1 even when opening a window successfully
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

/**
 * Reveals a file or folder in Windows File Explorer (`explorer.exe /select,"<path>"`).
 * Simulates cleanly in dry-run or demo mode without spawning Explorer.
 */
export async function revealInExplorer(
  targetPath: string,
  options: RevealOptions = {}
): Promise<ShellActionResult> {
  const trimmed = targetPath.trim();
  if (!trimmed) {
    return { ok: false, simulated: false, reason: 'No path provided to reveal.' };
  }

  if (options.demo || options.dryRun) {
    return {
      ok: true,
      simulated: true,
      reason: options.demo
        ? `Demo mode: would reveal ${trimmed} in File Explorer.`
        : `Dry run: would reveal ${trimmed} in File Explorer.`,
    };
  }

  const launcher = options.launcher ?? defaultExplorerLauncher;
  try {
    await launcher('explorer.exe', buildExplorerSelectArgs(trimmed));
    return { ok: true, simulated: false, reason: `Revealed ${trimmed} in File Explorer.` };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface RecycleBinRestoreRequest {
  id: string;
  originalPath: string;
  sizeBytes: number;
  deletedAtIso?: string;
  journalPath: string;
  dryRun?: boolean;
  demo?: boolean;
}

export type RecycleBinRestoreAdapter = (
  originalPath: string,
  deletedAtIso?: string
) => Promise<{ restored: boolean; detail: string }>;

export interface RecycleBinRestoreOptions {
  restoreFn?: RecycleBinRestoreAdapter;
  verifyExists?: (targetPath: string) => boolean;
  nowIso?: () => string;
}

/**
 * Constant PowerShell script that reads the target path from `MEVORE_RESTORE_TARGET`
 * environment variable rather than interpolating untrusted strings into script text.
 * Waits briefly after invoking Restore/undelete and confirms the path exists on disk.
 */
export const RESTORE_RECYCLE_BIN_PS_SCRIPT = [
  '$raw = $env:MEVORE_RESTORE_TARGET',
  'if (-not $raw) { Write-Output "NOT_FOUND"; exit 0 }',
  '$target = $raw.TrimEnd("\\").ToLowerInvariant()',
  '$shell = New-Object -ComObject Shell.Application',
  '$bin = $shell.NameSpace(10)',
  '$found = $null',
  'foreach ($item in $bin.Items()) {',
  '  $origDir = $bin.GetDetailsOf($item, 1)',
  '  $name = $item.Name',
  '  if (-not $origDir -or -not $name) { continue }',
  '  $full = (Join-Path $origDir $name).TrimEnd("\\").ToLowerInvariant()',
  '  if ($full -eq $target) { $found = $item; break }',
  '}',
  'if ($null -eq $found) {',
  '  Write-Output "NOT_FOUND"',
  '  exit 0',
  '}',
  '$found.InvokeVerb("Restore")',
  '$deadline = (Get-Date).AddMilliseconds(2500)',
  'while (-not (Test-Path -LiteralPath $raw) -and (Get-Date) -lt $deadline) {',
  '  Start-Sleep -Milliseconds 150',
  '}',
  'if (-not (Test-Path -LiteralPath $raw)) {',
  '  $found.InvokeVerb("undelete")',
  '  $deadline2 = (Get-Date).AddMilliseconds(1500)',
  '  while (-not (Test-Path -LiteralPath $raw) -and (Get-Date) -lt $deadline2) {',
  '    Start-Sleep -Milliseconds 150',
  '  }',
  '}',
  'if (Test-Path -LiteralPath $raw) {',
  '  Write-Output "RESTORED"',
  '} else {',
  '  Write-Output "RESTORE_NOT_CONFIRMED"',
  '}',
].join('\n');

/**
 * Locates a matching item in the Windows Recycle Bin (`Shell.Application` NameSpace(10))
 * by original folder + item name and invokes its native Restore verb.
 * Passes the target path strictly via environment variable (never interpolated into script text).
 */
export function restoreFromWindowsRecycleBin(
  originalPath: string
): Promise<{ restored: boolean; detail: string }> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ restored: false, detail: 'Recycle Bin restore is only available on Windows.' });
      return;
    }

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', RESTORE_RECYCLE_BIN_PS_SCRIPT],
      {
        windowsHide: true,
        timeout: 30_000,
        env: { ...process.env, MEVORE_RESTORE_TARGET: originalPath },
      },
      (err, stdout) => {
        if (err) {
          resolve({ restored: false, detail: err.message });
          return;
        }
        const out = String(stdout).trim();
        if (out.includes('RESTORED')) {
          resolve({ restored: true, detail: 'Restored from Recycle Bin.' });
        } else if (out.includes('RESTORE_NOT_CONFIRMED')) {
          resolve({
            restored: false,
            detail: 'Recycle Bin restore did not confirm the item back at its original path.',
          });
        } else {
          resolve({
            restored: false,
            detail: 'Item was not found in the Recycle Bin (it may have been emptied or already restored).',
          });
        }
      }
    );
  });
}

/**
 * Restores a previously recycled item and appends a `restored` entry to the JSONL audit journal.
 * Simulates cleanly in dry-run or demo mode without touching the Recycle Bin.
 */
export async function restoreFromRecycleBin(
  request: RecycleBinRestoreRequest,
  options: RecycleBinRestoreOptions = {}
): Promise<ShellActionResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const dryRun = Boolean(request.dryRun);

  if (request.demo) {
    return {
      ok: true,
      simulated: true,
      reason: `Demo mode: simulated restore of ${request.originalPath}.`,
    };
  }

  if (dryRun) {
    const reason = `Dry run: would restore ${request.originalPath} from Recycle Bin.`;
    appendJournalEntries(request.journalPath, [
      {
        timestampIso: nowIso(),
        dryRun: true,
        mode: 'recycle_bin',
        id: request.id,
        path: request.originalPath,
        sizeBytes: request.sizeBytes,
        status: 'restored',
        reason,
      },
    ]);
    return { ok: true, simulated: true, reason };
  }

  const restoreFn = options.restoreFn ?? restoreFromWindowsRecycleBin;
  try {
    const outcome = await restoreFn(request.originalPath, request.deletedAtIso);
    if (!outcome.restored) {
      return { ok: false, simulated: false, reason: outcome.detail };
    }
    if (options.verifyExists && !options.verifyExists(request.originalPath)) {
      return {
        ok: false,
        simulated: false,
        reason: 'Recycle Bin restore did not confirm the item back at its original path.',
      };
    }
    appendJournalEntries(request.journalPath, [
      {
        timestampIso: nowIso(),
        dryRun: false,
        mode: 'recycle_bin',
        id: request.id,
        path: request.originalPath,
        sizeBytes: request.sizeBytes,
        status: 'restored',
        reason: outcome.detail || 'Restored from Recycle Bin.',
      },
    ]);
    return { ok: true, simulated: false, reason: outcome.detail || 'Restored from Recycle Bin.' };
  } catch (err) {
    return {
      ok: false,
      simulated: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
