import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendJournalEntries, type DismCleanupResult } from './deleter.js';
import type {
  DeleteItemResult,
  DeleteMode,
  DeleteSummary,
  JournalEntry,
  ScanCategory,
} from './types.js';

export interface ElevatedActionItem {
  id: string;
  path: string;
  sizeBytes: number;
  category: ScanCategory;
  mode: DeleteMode;
}

export interface ElevatedCleanupManifest {
  services: string[];
  items: Array<{ id: string; path: string; mode: DeleteMode }>;
}

export interface ElevationExecOutcome {
  launched: boolean;
  uacDenied: boolean;
  errorMessage?: string;
}

/**
 * Injectable adapter that runs a single short-lived elevated PowerShell script
 * (typically via `Start-Process powershell.exe -Verb RunAs -Wait`) passing script parameters
 * without interpolating paths into script text.
 */
export type ElevationExecutor = (
  scriptPath: string,
  statusPath: string,
  scriptArgs?: string[]
) => Promise<ElevationExecOutcome>;

export interface ElevatedBatchRequest {
  items: ElevatedActionItem[];
  dryRun?: boolean;
  demo?: boolean;
  journalPath: string;
}

export interface ElevatedBatchOptions {
  executor?: ElevationExecutor;
  nowIso?: () => string;
}

/**
 * Constant parameterized PowerShell script for elevated cleanup.
 * Never interpolates file paths into script text; reads the verified JSON manifest
 * from `$ItemsPath` and writes results to `$StatusPath`.
 */
export const ELEVATED_CLEANUP_PS_SCRIPT = [
  'param(',
  '  [Parameter(Mandatory = $true)][string]$ItemsPath,',
  '  [Parameter(Mandatory = $true)][string]$StatusPath',
  ')',
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$manifest = Get-Content -LiteralPath $ItemsPath -Raw -Encoding UTF8 | ConvertFrom-Json',
  '$stoppedServices = @()',
  '$results = @()',
  'try {',
  '  foreach ($svc in @($manifest.services)) {',
  '    if (-not $svc) { continue }',
  '    $s = Get-Service -Name $svc -ErrorAction SilentlyContinue',
  '    if ($s -and $s.Status -eq "Running") {',
  '      Stop-Service -Name $svc -Force -ErrorAction SilentlyContinue',
  '      $stoppedServices += $svc',
  '    }',
  '  }',
  '  foreach ($item in @($manifest.items)) {',
  '    try {',
  '      $p = [string]$item.path',
  '      if (Test-Path -LiteralPath $p -PathType Container) {',
  '        if ($item.mode -eq "permanent") {',
  '          Remove-Item -LiteralPath $p -Recurse -Force',
  '        } else {',
  '          [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($p, "OnlyErrorDialogs", "SendToRecycleBin")',
  '        }',
  '      } elseif (Test-Path -LiteralPath $p -PathType Leaf) {',
  '        if ($item.mode -eq "permanent") {',
  '          Remove-Item -LiteralPath $p -Force',
  '        } else {',
  '          [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($p, "OnlyErrorDialogs", "SendToRecycleBin")',
  '        }',
  '      } else {',
  '        throw "Path no longer exists"',
  '      }',
  '      $reason = if ($item.mode -eq "permanent") { "Permanently deleted (elevated)." } else { "Moved to Recycle Bin (elevated)." }',
  '      $results += @{ id = [string]$item.id; ok = $true; reason = $reason }',
  '    } catch {',
  '      $results += @{ id = [string]$item.id; ok = $false; reason = $_.Exception.Message }',
  '    }',
  '  }',
  '} finally {',
  '  foreach ($svc in $stoppedServices) {',
  '    try { Start-Service -Name $svc -ErrorAction SilentlyContinue } catch {}',
  '  }',
  '  $payload = @{ ok = $true; results = $results } | ConvertTo-Json -Depth 5',
  '  Set-Content -LiteralPath $StatusPath -Value $payload -Encoding UTF8',
  '}',
].join('\n');

/**
 * Constant parameterized PowerShell script for official WinSxS component cleanup via DISM.
 */
export const ELEVATED_DISM_PS_SCRIPT = [
  'param(',
  '  [Parameter(Mandatory = $true)][string]$StatusPath',
  ')',
  '$ErrorActionPreference = "Continue"',
  '$out = & DISM.exe /Online /Cleanup-Image /StartComponentCleanup 2>&1 | Out-String',
  '$code = $LASTEXITCODE',
  '$payload = @{ ok = ($code -eq 0); exitCode = $code; stdout = $out } | ConvertTo-Json -Depth 4',
  'Set-Content -LiteralPath $StatusPath -Value $payload -Encoding UTF8',
].join('\n');

/**
 * Builds the JSON manifest consumed by `ELEVATED_CLEANUP_PS_SCRIPT`.
 * Includes `wuauserv` / `dosvc` service restarts when Windows Update or Delivery Optimization
 * items are present.
 */
export function buildElevatedCleanupManifest(items: ElevatedActionItem[]): ElevatedCleanupManifest {
  const services: string[] = [];
  if (items.some((i) => i.category === 'windows_update')) services.push('wuauserv');
  if (items.some((i) => i.category === 'delivery_optimization')) services.push('dosvc');
  return {
    services,
    items: items.map((i) => ({ id: i.id, path: i.path, mode: i.mode })),
  };
}

const RUNAS_LAUNCHER_PS_SCRIPT = [
  'try {',
  '  $argList = @("-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", $env:MEVORE_ELEV_SCRIPT)',
  '  if ($env:MEVORE_ELEV_ITEMS) { $argList += @("-ItemsPath", $env:MEVORE_ELEV_ITEMS) }',
  '  $argList += @("-StatusPath", $env:MEVORE_ELEV_STATUS)',
  '  Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -WindowStyle Hidden -Wait',
  '  Write-Output "ELEVATED_OK"',
  '} catch {',
  '  if ($_.Exception.Message -match "canceled by the user|cancelled by the user|1223") {',
  '    Write-Output "UAC_DENIED"',
  '  } else {',
  '    Write-Output ("ELEVATION_ERR:" + $_.Exception.Message)',
  '  }',
  '}',
].join('\n');

/**
 * Default Windows UAC launcher using `Start-Process powershell.exe -Verb RunAs -Wait`.
 * Passes all paths via environment variables rather than interpolating them into script text.
 * Never called in dry-run or demo modes.
 */
export function defaultWindowsElevationExecutor(
  scriptPath: string,
  statusPath: string,
  scriptArgs: string[] = []
): Promise<ElevationExecOutcome> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({
        launched: false,
        uacDenied: false,
        errorMessage: 'UAC elevation is only supported on Windows.',
      });
      return;
    }

    const itemsIdx = scriptArgs.indexOf('-ItemsPath');
    const itemsPath = itemsIdx >= 0 ? scriptArgs[itemsIdx + 1] ?? '' : '';

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', RUNAS_LAUNCHER_PS_SCRIPT],
      {
        windowsHide: true,
        timeout: 10 * 60_000,
        env: {
          ...process.env,
          MEVORE_ELEV_SCRIPT: scriptPath,
          MEVORE_ELEV_ITEMS: itemsPath,
          MEVORE_ELEV_STATUS: statusPath,
        },
      },
      (err, stdout) => {
        if (err) {
          const msg = err.message || String(err);
          const denied = /canceled by the user|cancelled by the user|1223/i.test(msg);
          resolve({ launched: false, uacDenied: denied, errorMessage: msg });
          return;
        }
        const out = String(stdout).trim();
        if (out.includes('UAC_DENIED')) {
          resolve({
            launched: false,
            uacDenied: true,
            errorMessage: 'Administrator elevation was cancelled (UAC denied).',
          });
          return;
        }
        if (out.includes('ELEVATED_OK')) {
          resolve({ launched: true, uacDenied: false });
          return;
        }
        resolve({
          launched: false,
          uacDenied: false,
          errorMessage: out || 'Elevated helper exited unexpectedly.',
        });
      }
    );
  });
}

interface ElevatedStatusFile {
  ok?: boolean;
  results?: Array<{ id: string; ok: boolean; reason?: string }>;
}

/**
 * Executes a verified batch of `requiresAdmin` items in one short-lived elevated UAC step,
 * reads the temp status file, cleans up temp files, and appends all results to the JSONL journal.
 */
export async function runElevatedBatch(
  request: ElevatedBatchRequest,
  options: ElevatedBatchOptions = {}
): Promise<DeleteSummary> {
  const dryRun = Boolean(request.dryRun || request.demo);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const defaultMode: DeleteMode = request.items[0]?.mode ?? 'recycle_bin';

  if (dryRun) {
    const results: DeleteItemResult[] = request.items.map((item) => ({
      id: item.id,
      path: item.path,
      sizeBytes: item.sizeBytes,
      status: 'dry_run',
      mode: item.mode,
      reason: `Dry run: would request UAC elevation and delete via ${
        item.mode === 'recycle_bin' ? 'Recycle Bin' : 'permanent delete'
      }.`,
    }));
    const journalEntries: JournalEntry[] = results.map((r) => ({
      timestampIso: nowIso(),
      dryRun: true,
      mode: r.mode,
      id: r.id,
      path: r.path,
      sizeBytes: r.sizeBytes,
      status: r.status,
      reason: r.reason,
    }));
    if (!request.demo) {
      appendJournalEntries(request.journalPath, journalEntries);
    }
    return {
      dryRun: true,
      mode: defaultMode,
      freedBytes: results.reduce((acc, r) => acc + r.sizeBytes, 0),
      results,
      journalPath: request.journalPath,
    };
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-elev-'));
  const scriptPath = path.join(workDir, 'cleanup.ps1');
  const itemsPath = path.join(workDir, 'items.json');
  const statusPath = path.join(workDir, 'status.json');
  const executor = options.executor ?? defaultWindowsElevationExecutor;

  let results: DeleteItemResult[] = [];
  let freedBytes = 0;

  try {
    fs.writeFileSync(scriptPath, ELEVATED_CLEANUP_PS_SCRIPT, 'utf8');
    fs.writeFileSync(itemsPath, JSON.stringify(buildElevatedCleanupManifest(request.items)), 'utf8');
    const execOutcome = await executor(scriptPath, statusPath, [
      '-ItemsPath',
      itemsPath,
      '-StatusPath',
      statusPath,
    ]);

    if (!execOutcome.launched) {
      const reason = execOutcome.uacDenied
        ? 'Administrator elevation was cancelled (UAC denied).'
        : execOutcome.errorMessage || 'Failed to launch elevated helper.';
      results = request.items.map((item) => ({
        id: item.id,
        path: item.path,
        sizeBytes: item.sizeBytes,
        status: execOutcome.uacDenied ? 'blocked_policy' : 'error',
        mode: item.mode,
        reason,
      }));
    } else if (!fs.existsSync(statusPath)) {
      results = request.items.map((item) => ({
        id: item.id,
        path: item.path,
        sizeBytes: item.sizeBytes,
        status: 'error',
        mode: item.mode,
        reason: 'Elevated helper completed without writing a status report.',
      }));
    } else {
      const raw = fs.readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw) as ElevatedStatusFile;
      const byId = new Map((parsed.results ?? []).map((r) => [r.id, r]));

      for (const item of request.items) {
        const entry = byId.get(item.id);
        if (entry?.ok) {
          freedBytes += item.sizeBytes;
          results.push({
            id: item.id,
            path: item.path,
            sizeBytes: item.sizeBytes,
            status: 'deleted',
            mode: item.mode,
            reason: entry.reason || 'Deleted (elevated).',
          });
        } else {
          results.push({
            id: item.id,
            path: item.path,
            sizeBytes: item.sizeBytes,
            status: 'error',
            mode: item.mode,
            reason: entry?.reason || 'Elevated cleanup did not confirm completion.',
          });
        }
      }
    }
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }

  appendJournalEntries(
    request.journalPath,
    results.map((r) => ({
      timestampIso: nowIso(),
      dryRun: false,
      mode: r.mode,
      id: r.id,
      path: r.path,
      sizeBytes: r.sizeBytes,
      status: r.status,
      reason: r.reason,
    }))
  );

  return {
    dryRun: false,
    mode: defaultMode,
    freedBytes,
    results,
    journalPath: request.journalPath,
  };
}

/**
 * Runs official DISM component store cleanup via a single on-demand UAC prompt when
 * `dryRun: false` and `demo: false`. Always journals the outcome.
 */
export async function runElevatedDism(
  request: { dryRun?: boolean; demo?: boolean; journalPath?: string },
  options: ElevatedBatchOptions = {}
): Promise<DismCleanupResult> {
  const command = 'DISM.exe /Online /Cleanup-Image /StartComponentCleanup';
  const dryRun = Boolean(request.dryRun || request.demo);
  const nowIso = options.nowIso ?? (() => new Date().toISOString());

  if (dryRun) {
    return {
      dryRun: true,
      command,
      executed: false,
      stdout: `Dry run: would execute "${command}" with Administrator elevation.`,
      stderr: '',
    };
  }

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-dism-'));
  const scriptPath = path.join(workDir, 'dism.ps1');
  const statusPath = path.join(workDir, 'status.json');
  const executor = options.executor ?? defaultWindowsElevationExecutor;

  try {
    fs.writeFileSync(scriptPath, ELEVATED_DISM_PS_SCRIPT, 'utf8');
    const execOutcome = await executor(scriptPath, statusPath, ['-StatusPath', statusPath]);

    if (!execOutcome.launched) {
      const msg = execOutcome.uacDenied
        ? 'Administrator elevation was cancelled (UAC denied).'
        : execOutcome.errorMessage || 'Failed to launch elevated DISM.';
      if (request.journalPath) {
        appendJournalEntries(request.journalPath, [
          {
            timestampIso: nowIso(),
            dryRun: false,
            mode: 'recycle_bin',
            id: 'winsxs_dism',
            path: command,
            sizeBytes: 0,
            status: execOutcome.uacDenied ? 'blocked_policy' : 'error',
            reason: msg,
          },
        ]);
      }
      return { dryRun: false, command, executed: false, stdout: '', stderr: msg };
    }

    let stdout = '';
    let ok = false;
    if (fs.existsSync(statusPath)) {
      const raw = fs.readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw) as { ok?: boolean; stdout?: string };
      ok = Boolean(parsed.ok);
      stdout = String(parsed.stdout ?? '');
    }

    if (request.journalPath) {
      appendJournalEntries(request.journalPath, [
        {
          timestampIso: nowIso(),
          dryRun: false,
          mode: 'recycle_bin',
          id: 'winsxs_dism',
          path: command,
          sizeBytes: 0,
          status: ok ? 'deleted' : 'error',
          reason: ok ? 'DISM component cleanup completed (elevated).' : 'DISM exited with an error.',
        },
      ]);
    }

    return {
      dryRun: false,
      command,
      executed: ok,
      stdout,
      stderr: ok ? '' : stdout || 'DISM exited with a non-zero status.',
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}
