import fs from 'node:fs';
import path from 'node:path';
import { appendJournalEntries, readJournalEntries } from './deleter.js';
import type { WindowsDriveInfo } from './drives.js';
import type { ScanSessionStore } from './session.js';
import {
  restoreFromRecycleBin,
  revealInExplorer,
  type RecycleBinRestoreOptions,
  type RevealOptions,
  type ShellActionResult,
} from './shellActions.js';
import type { AgentConfig, AgentProviderId, ProcessEntry } from './types.js';

const ALLOWED_AGENT_PROVIDERS: ReadonlySet<AgentProviderId> = new Set([
  'mock',
  'claude',
  'codex',
  'gemini',
  'custom',
]);

/**
 * Rejects ASCII quotes, backticks, PowerShell curly quotes (U+2018-U+201F),
 * control characters, and shell metacharacters.
 */
const DANGEROUS_PATH_CHARS_RE = /[\x00-\x1f\x7f'"`\u2018-\u201f;|&$<>]/;

const DANGEROUS_COMMAND_CONTROL_RE = /[\x00-\x1f\x7f]/;

function logBlockedPolicy(
  journalPath: string | undefined,
  id: string,
  target: string,
  reason: string,
  nowIso: () => string,
  dryRun = false
): void {
  if (!journalPath) return;
  appendJournalEntries(journalPath, [
    {
      timestampIso: nowIso(),
      dryRun,
      mode: 'recycle_bin',
      id,
      path: target,
      sizeBytes: 0,
      status: 'blocked_policy',
      reason,
    },
  ]);
}

/**
 * Validates a filesystem path before passing it to `explorer.exe` via an args array.
 * Requires an absolute path, no quotes (ASCII or curly), no control chars, no shell
 * metacharacters, and existence on disk (unless `skipExistsCheck` is true).
 */
export function validateRevealPath(
  targetPath: string,
  options: { skipExistsCheck?: boolean } = {}
): { ok: boolean; reason?: string } {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    return { ok: false, reason: 'Refused: empty reveal path.' };
  }
  if (DANGEROUS_PATH_CHARS_RE.test(targetPath)) {
    return { ok: false, reason: 'Refused: path contains disallowed quotes, control characters, or shell metacharacters.' };
  }
  const isWinAbs = /^[a-z]:[\\/]/i.test(targetPath);
  const isPosixAbs = path.isAbsolute(targetPath);
  if (!isWinAbs && !isPosixAbs) {
    return { ok: false, reason: 'Refused: reveal path must be absolute.' };
  }
  if (!options.skipExistsCheck && !fs.existsSync(targetPath)) {
    return { ok: false, reason: 'Refused: target path does not exist on disk.' };
  }
  return { ok: true };
}

/**
 * Resolves a reveal target strictly by ID from `ScanSessionStore` or the audit journal,
 * validates the resolved path, and launches `explorer.exe` via an args array.
 * Rejects unknown IDs or invalid paths and journals them as `blocked_policy`.
 */
export async function revealById(
  request: {
    targetId: string;
    scanSession: ScanSessionStore;
    journalPath: string;
    dryRun?: boolean;
    demo?: boolean;
  },
  options: RevealOptions & { nowIso?: () => string } = {}
): Promise<ShellActionResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const id = typeof request.targetId === 'string' ? request.targetId.trim() : '';

  if (!id) {
    const reason = 'Refused: reveal target id is required.';
    if (!request.demo) logBlockedPolicy(request.journalPath, '<empty>', '<unknown>', reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  let resolvedPath: string | null = null;
  const scanned = request.scanSession.getCandidateById(id);
  if (scanned && !scanned.dismOnly) {
    resolvedPath = scanned.path;
  } else {
    const entries = readJournalEntries(request.journalPath);
    const match = entries.find((e) => e.entryId === id || e.id === id);
    if (match && match.path && match.path !== '<unknown>') {
      resolvedPath = match.path;
    }
  }

  if (!resolvedPath) {
    const reason = 'Refused: reveal id is not in the latest scan or audit journal.';
    if (!request.demo) logBlockedPolicy(request.journalPath, id, '<unknown>', reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  const check = validateRevealPath(resolvedPath, {
    skipExistsCheck: Boolean(request.dryRun || request.demo),
  });
  if (!check.ok) {
    const reason = check.reason || 'Refused: reveal path failed validation.';
    if (!request.demo) logBlockedPolicy(request.journalPath, id, resolvedPath, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  return revealInExplorer(resolvedPath, {
    dryRun: request.dryRun,
    demo: request.demo,
    launcher: options.launcher,
  });
}

/**
 * Restores a Recycle Bin item strictly by journal entry ID.
 * Looks up the entry in main-process journal storage, rejects unknown IDs or entries
 * that are not Recycle Bin deletions (`status === 'deleted' && mode === 'recycle_bin'`),
 * and journals every refusal as `blocked_policy`.
 */
export async function restoreFromJournalById(
  request: {
    journalEntryId: string;
    journalPath: string;
    dryRun?: boolean;
    demo?: boolean;
  },
  options: RecycleBinRestoreOptions = {}
): Promise<ShellActionResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const entryId = typeof request.journalEntryId === 'string' ? request.journalEntryId.trim() : '';

  if (!entryId) {
    const reason = 'Refused: journal entry id is required to restore.';
    if (!request.demo) logBlockedPolicy(request.journalPath, '<empty>', '<unknown>', reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  const entries = readJournalEntries(request.journalPath);
  let entry = entries.find((e) => e.entryId === entryId);
  if (!entry) {
    for (let i = entries.length - 1; i >= 0; i--) {
      const candidate = entries[i];
      if (candidate.id === entryId && candidate.status === 'deleted' && candidate.mode === 'recycle_bin') {
        entry = candidate;
        break;
      }
    }
  }

  if (!entry) {
    const reason = 'Refused: journal entry id was not found in the audit journal.';
    if (!request.demo) logBlockedPolicy(request.journalPath, entryId, '<unknown>', reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  if (entry.status !== 'deleted' || entry.mode !== 'recycle_bin' || entry.dryRun) {
    const reason = 'Refused: only completed Recycle Bin delete entries can be restored.';
    if (!request.demo) logBlockedPolicy(request.journalPath, entry.entryId ?? entry.id, entry.path, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  return restoreFromRecycleBin(
    {
      id: entry.id,
      originalPath: entry.path,
      sizeBytes: entry.sizeBytes,
      deletedAtIso: entry.timestampIso,
      journalPath: request.journalPath,
      dryRun: request.dryRun,
      demo: request.demo,
    },
    options
  );
}

/**
 * Main-process settings store owning sensitive configuration (such as custom AI CLI command).
 * Scan requests from the renderer can NEVER supply or override `customCommand`.
 */
export class MainSettingsStore {
  private customAgentCommand: string | undefined;

  getCustomAgentCommand(): string | undefined {
    return this.customAgentCommand;
  }

  setCustomAgentCommand(
    command: string | undefined,
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): { ok: boolean; reason: string } {
    if (command === undefined || command.trim() === '') {
      this.customAgentCommand = undefined;
      return { ok: true, reason: 'Cleared custom AI command.' };
    }
    const trimmed = command.trim();
    if (trimmed.length > 512 || DANGEROUS_COMMAND_CONTROL_RE.test(trimmed)) {
      const reason = 'Refused: custom AI command contains control characters or exceeds length limit.';
      logBlockedPolicy(journalPath, 'settings_custom_cmd', '<redacted>', reason, nowIso);
      return { ok: false, reason };
    }
    if (!trimmed.includes('{prompt_file}')) {
      const reason = 'Refused: custom AI command must include the {prompt_file} placeholder.';
      logBlockedPolicy(journalPath, 'settings_custom_cmd', '<redacted>', reason, nowIso);
      return { ok: false, reason };
    }
    this.customAgentCommand = trimmed;
    return { ok: true, reason: 'Updated custom AI command.' };
  }

  /**
   * Builds a sanitized `AgentConfig` for `mevore:scan`.
   * Always ignores any `customCommand` sent by the renderer (journaling `blocked_policy`
   * if one was attached) and uses only the main-owned stored command.
   */
  resolveAgentConfigForScan(
    rendererConfig: Partial<AgentConfig> | null | undefined,
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): AgentConfig {
    if (
      rendererConfig &&
      typeof rendererConfig.customCommand === 'string' &&
      rendererConfig.customCommand.trim().length > 0
    ) {
      logBlockedPolicy(
        journalPath,
        'scan_forged_custom_cmd',
        '<renderer-custom-command>',
        'Refused: renderer-supplied customCommand on scan request was ignored.',
        nowIso
      );
    }

    const rawProvider = rendererConfig?.provider;
    const provider: AgentProviderId =
      rawProvider && ALLOWED_AGENT_PROVIDERS.has(rawProvider) ? rawProvider : 'mock';

    const concurrency =
      typeof rendererConfig?.concurrency === 'number' && Number.isFinite(rendererConfig.concurrency)
        ? Math.max(1, Math.min(8, Math.floor(rendererConfig.concurrency)))
        : 3;

    return {
      provider,
      customCommand: provider === 'custom' ? this.customAgentCommand : undefined,
      concurrency,
      batchMode: Boolean(rendererConfig?.batchMode),
    };
  }
}

/**
 * Main-process registry of detected mounted drives.
 * Rejects any drive argument from the renderer that is not in the detected list.
 */
export class DriveRegistry {
  private readonly defaultDrive: string;
  private drivesByKey = new Map<string, string>();

  constructor(defaultDrive = 'C:\\') {
    this.defaultDrive = DriveRegistry.normalize(defaultDrive);
    this.drivesByKey.set(this.defaultDrive.toLowerCase(), this.defaultDrive);
  }

  private static normalize(drive: string): string {
    const cleaned = drive.trim().replace(/\//g, '\\').replace(/\\+$/, '');
    if (/^[a-z]:$/i.test(cleaned)) {
      return `${cleaned.toUpperCase()}\\`;
    }
    return cleaned;
  }

  recordDrives(drives: WindowsDriveInfo[]): void {
    const next = new Map<string, string>();
    for (const d of drives) {
      if (typeof d?.drive === 'string' && /^[a-z]:\\?$/i.test(d.drive.trim())) {
        const norm = DriveRegistry.normalize(d.drive);
        next.set(norm.toLowerCase(), norm);
      }
    }
    if (next.size === 0) {
      next.set(this.defaultDrive.toLowerCase(), this.defaultDrive);
    }
    this.drivesByKey = next;
  }

  validateDrive(
    requested: string | undefined,
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): { ok: boolean; drive: string; reason?: string } {
    if (requested === undefined || requested === '') {
      return { ok: true, drive: this.defaultDrive };
    }
    if (typeof requested !== 'string' || DANGEROUS_PATH_CHARS_RE.test(requested)) {
      const reason = 'Refused: invalid drive argument.';
      logBlockedPolicy(journalPath, 'drive_invalid', String(requested).slice(0, 64), reason, nowIso);
      return { ok: false, drive: this.defaultDrive, reason };
    }
    const norm = DriveRegistry.normalize(requested);
    const known = this.drivesByKey.get(norm.toLowerCase());
    if (!known) {
      const reason = `Refused: drive "${norm}" is not in the list of mounted drives detected by main.`;
      logBlockedPolicy(journalPath, 'drive_unknown', norm.slice(0, 64), reason, nowIso);
      return { ok: false, drive: this.defaultDrive, reason };
    }
    return { ok: true, drive: known };
  }
}

/**
 * Main-process registry of processes from the latest telemetry snapshot.
 * Ensures `mevore:forceQuit` trusts only main-observed PIDs and system-process flags,
 * never a renderer-supplied process name.
 */
export class ProcessRegistry {
  private processesByPid = new Map<number, ProcessEntry>();

  recordProcesses(processes: ProcessEntry[]): void {
    const next = new Map<number, ProcessEntry>();
    for (const p of processes) {
      if (Number.isInteger(p.pid) && p.pid > 0) {
        next.set(p.pid, { ...p });
      }
    }
    this.processesByPid = next;
  }

  resolveQuitTarget(
    pid: number,
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): { ok: boolean; process?: ProcessEntry; reason?: string } {
    if (!Number.isInteger(pid) || pid <= 4) {
      const reason = 'Refused: invalid or protected system PID.';
      logBlockedPolicy(journalPath, `pid_${String(pid)}`, `PID ${String(pid)}`, reason, nowIso);
      return { ok: false, reason };
    }
    const proc = this.processesByPid.get(pid);
    if (!proc) {
      const reason = `Refused: PID ${pid} is not in the latest main-process telemetry snapshot.`;
      logBlockedPolicy(journalPath, `pid_${pid}`, `PID ${pid}`, reason, nowIso);
      return { ok: false, reason };
    }
    if (proc.isSystem) {
      const reason = `Refused: "${proc.name}" (PID ${pid}) is a protected Windows system process.`;
      logBlockedPolicy(journalPath, `pid_${pid}`, proc.name, reason, nowIso);
      return { ok: false, reason };
    }
    return { ok: true, process: proc };
  }
}
