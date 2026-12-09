import crypto from 'node:crypto';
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
import type { AgentConfig, AgentProviderId, JournalEntry, ProcessEntry } from './types.js';

const ALLOWED_AGENT_PROVIDERS: ReadonlySet<AgentProviderId> = new Set([
  'mock',
  'claude',
  'codex',
  'gemini',
  'grok',
  'antigravity',
  'custom',
]);

const REVEALABLE_JOURNAL_STATUSES: ReadonlySet<JournalEntry['status']> = new Set([
  'deleted',
  'restored',
  'dry_run',
]);

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const UNC_OR_DEVICE_PATH_RE = /^(\\\\|\/\/)/;
const DRIVE_ARG_DISALLOWED_RE = /[\x00-\x1f\x7f'"`\u2018-\u201f;|&$<>]/;

/**
 * Journals a `blocked_policy` decision using a fixed placeholder `<redacted>` as `path`
 * so renderer-supplied strings can never be planted into the audit journal as paths.
 */
function logBlockedPolicy(
  journalPath: string | undefined,
  id: string,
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
      path: '<redacted>',
      sizeBytes: 0,
      status: 'blocked_policy',
      reason,
    },
  ]);
}

function validatePathLexical(
  targetPath: string,
  driveRegistry?: DriveRegistry
): { ok: boolean; reason?: string } {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    return { ok: false, reason: 'Refused: empty reveal path.' };
  }
  if (CONTROL_CHARS_RE.test(targetPath) || targetPath.includes('"')) {
    return { ok: false, reason: 'Refused: path contains control characters or double quotes.' };
  }
  if (UNC_OR_DEVICE_PATH_RE.test(targetPath)) {
    return { ok: false, reason: 'Refused: UNC and device paths are not allowed.' };
  }

  const rawSegments = targetPath.split(/[\\/]/);
  if (rawSegments.some((seg) => seg === '..')) {
    return { ok: false, reason: 'Refused: path traversal segments (..) are not allowed.' };
  }

  const winDriveMatch = /^([a-z]:)[\\/]/i.exec(targetPath);
  const isPosixAbs = path.isAbsolute(targetPath) && targetPath.startsWith('/');
  if (!winDriveMatch && !isPosixAbs) {
    return { ok: false, reason: 'Refused: reveal path must be an absolute local path.' };
  }

  if (driveRegistry) {
    if (winDriveMatch) {
      const driveRoot = `${winDriveMatch[1].toUpperCase()}\\`;
      if (!driveRegistry.isKnownDrive(driveRoot)) {
        return { ok: false, reason: `Refused: drive "${driveRoot}" is not a detected local volume.` };
      }
    } else if (process.platform === 'win32') {
      return { ok: false, reason: 'Refused: reveal path must resolve under a detected local drive.' };
    }
  }

  return { ok: true };
}

/**
 * Validates a filesystem path before passing it to `explorer.exe` via an args array.
 * - Rejects control characters, UNC paths (`\\server\share`, `\\?\UNC\...`), and device paths (`\\.\...`, `\\?\...`)
 *   BEFORE any `fs.existsSync` or `fs.realpathSync` call.
 * - Rejects `..` traversal segments.
 * - Requires an absolute local drive path (and verifies it resolves under a detected drive when `driveRegistry` is given).
 * - Re-resolves `realpath` right before opening and re-validates the resolved target so symlinks/junctions
 *   cannot escape to UNC paths, device paths, or undetected volumes.
 * - Permits normal local path characters including apostrophes (`O'Brien`) and `$` (`$Recycle.Bin`).
 */
export function validateRevealPath(
  targetPath: string,
  options: {
    skipExistsCheck?: boolean;
    driveRegistry?: DriveRegistry;
    realpathFn?: (p: string) => string;
  } = {}
): { ok: boolean; resolvedPath?: string; reason?: string } {
  const lexical = validatePathLexical(targetPath, options.driveRegistry);
  if (!lexical.ok) {
    return lexical;
  }

  if (options.skipExistsCheck) {
    return { ok: true, resolvedPath: targetPath };
  }

  if (!fs.existsSync(targetPath)) {
    return { ok: false, reason: 'Refused: target path does not exist on disk.' };
  }

  let real: string;
  try {
    const resolveReal = options.realpathFn ?? fs.realpathSync;
    real = resolveReal(targetPath);
  } catch {
    return { ok: false, reason: 'Refused: unable to resolve real target path.' };
  }

  const realCheck = validatePathLexical(real, options.driveRegistry);
  if (!realCheck.ok) {
    return {
      ok: false,
      reason: `Refused: resolved symlink/junction target failed validation (${realCheck.reason}).`,
    };
  }

  return { ok: true, resolvedPath: real };
}

/**
 * Resolves a reveal target strictly by ID from `ScanSessionStore` or eligible audit journal rows
 * (`deleted`, `restored`, or `dry_run` only — never `blocked_policy` or `uninstall_started`).
 * Validates both lexical and realpath-resolved targets and launches `explorer.exe` via an args array.
 */
export async function revealById(
  request: {
    targetId: string;
    scanSession: ScanSessionStore;
    journalPath: string;
    driveRegistry?: DriveRegistry;
    dryRun?: boolean;
    demo?: boolean;
  },
  options: RevealOptions & { nowIso?: () => string; realpathFn?: (p: string) => string } = {}
): Promise<ShellActionResult> {
  const nowIso = options.nowIso ?? (() => new Date().toISOString());
  const id = typeof request.targetId === 'string' ? request.targetId.trim() : '';

  if (!id) {
    const reason = 'Refused: reveal target id is required.';
    if (!request.demo) logBlockedPolicy(request.journalPath, '<empty>', reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  let resolvedPath: string | null = null;
  const scanned = request.scanSession.getCandidateById(id);
  if (scanned && !scanned.dismOnly) {
    resolvedPath = scanned.path;
  } else {
    const entries = readJournalEntries(request.journalPath);
    const match = entries.find((e) => e.entryId === id || e.id === id);
    if (match) {
      if (!REVEALABLE_JOURNAL_STATUSES.has(match.status)) {
        const reason = `Refused: journal entry with status "${match.status}" cannot be revealed.`;
        if (!request.demo) logBlockedPolicy(request.journalPath, id, reason, nowIso, Boolean(request.dryRun));
        return { ok: false, simulated: false, reason };
      }
      if (match.path && match.path !== '<unknown>' && match.path !== '<redacted>') {
        resolvedPath = match.path;
      }
    }
  }

  if (!resolvedPath) {
    const reason = 'Refused: reveal id is not in the latest scan or eligible audit journal entries.';
    if (!request.demo) logBlockedPolicy(request.journalPath, id, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  const check = validateRevealPath(resolvedPath, {
    skipExistsCheck: Boolean(request.dryRun || request.demo),
    driveRegistry: request.driveRegistry,
    realpathFn: options.realpathFn,
  });
  if (!check.ok || !check.resolvedPath) {
    const reason = check.reason || 'Refused: reveal path failed validation.';
    if (!request.demo) logBlockedPolicy(request.journalPath, id, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  return revealInExplorer(check.resolvedPath, {
    dryRun: request.dryRun,
    demo: request.demo,
    launcher: options.launcher,
  });
}

/**
 * Restores a Recycle Bin item strictly by journal entry ID.
 * Looks up the entry in main-process journal storage, rejects unknown IDs,
 * uninstall entries, or entries that are not completed Recycle Bin deletions,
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
    if (!request.demo) logBlockedPolicy(request.journalPath, '<empty>', reason, nowIso, Boolean(request.dryRun));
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
    if (!request.demo) logBlockedPolicy(request.journalPath, entryId, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  if (entry.status === 'uninstall_started') {
    const reason = 'Refused: uninstall entries cannot be restored from the Recycle Bin.';
    if (!request.demo) logBlockedPolicy(request.journalPath, entry.entryId ?? entry.id, reason, nowIso, Boolean(request.dryRun));
    return { ok: false, simulated: false, reason };
  }

  if (entry.status !== 'deleted' || entry.mode !== 'recycle_bin' || entry.dryRun) {
    const reason = 'Refused: only completed Recycle Bin delete entries can be restored.';
    if (!request.demo) logBlockedPolicy(request.journalPath, entry.entryId ?? entry.id, reason, nowIso, Boolean(request.dryRun));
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

export type ConfirmCommandFn = (command: string) => Promise<boolean>;

export interface MainSettingsStoreOptions {
  /** Optional JSON file path for persisting main-owned settings across restarts. */
  storagePath?: string;
}

function validateCustomAgentCommandText(command: string | undefined): { ok: boolean; value?: string; reason?: string } {
  if (typeof command !== 'string' || command.trim().length === 0) {
    return { ok: false, reason: 'Refused: custom agent command cannot be empty.' };
  }
  const trimmed = command.trim();
  if (trimmed.length > 512 || CONTROL_CHARS_RE.test(trimmed)) {
    return {
      ok: false,
      reason: 'Refused: custom agent command contains control characters or exceeds length limit.',
    };
  }
  if (!trimmed.includes('{prompt_file}')) {
    return {
      ok: false,
      reason: 'Refused: custom agent command must include the {prompt_file} placeholder.',
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * Main-process settings store owning sensitive configuration (such as custom agent command).
 * Persists across restarts when `storagePath` is configured, re-validates on load,
 * requires explicit user confirmation before storing or changing a command, and
 * ensures scan requests from the renderer can NEVER supply or override `customCommand`.
 */
export class MainSettingsStore {
  private readonly storagePath?: string;
  private customAgentCommand: string | undefined;

  constructor(options: MainSettingsStoreOptions = {}) {
    this.storagePath = options.storagePath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) return;
    try {
      const raw = fs.readFileSync(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw) as { customAgentCommand?: unknown } | null;
      const candidate = typeof parsed?.customAgentCommand === 'string' ? parsed.customAgentCommand : undefined;
      if (candidate === undefined) {
        this.customAgentCommand = undefined;
        return;
      }
      const check = validateCustomAgentCommandText(candidate);
      if (check.ok && check.value) {
        this.customAgentCommand = check.value;
      } else {
        // Drop invalid persisted value
        this.customAgentCommand = undefined;
        this.saveToDisk();
      }
    } catch {
      this.customAgentCommand = undefined;
    }
  }

  private saveToDisk(): void {
    if (!this.storagePath) return;
    try {
      fs.mkdirSync(path.dirname(this.storagePath), { recursive: true });
      fs.writeFileSync(
        this.storagePath,
        JSON.stringify({ customAgentCommand: this.customAgentCommand ?? null }, null, 2),
        'utf8'
      );
    } catch {
      // ignore disk persistence error
    }
  }

  getCustomAgentCommand(): string | undefined {
    return this.customAgentCommand;
  }

  /**
   * Validates and stores a custom agent command ONLY after an explicit confirmation callback
   * (in Electron main: `dialog.showMessageBox` with Cancel as default) returns `true`.
   * Journals every set, change, and refusal using `<custom-command>` plus a short SHA-256 hash
   * so raw command text never appears in the journal UI.
   */
  async setCustomAgentCommandConfirmed(
    command: string | undefined,
    options: {
      confirmFn?: ConfirmCommandFn;
      journalPath?: string;
      nowIso?: () => string;
    } = {}
  ): Promise<{ ok: boolean; reason: string }> {
    const nowIso = options.nowIso ?? (() => new Date().toISOString());
    const check = validateCustomAgentCommandText(command);
    if (!check.ok || !check.value) {
      const reason = check.reason || 'Refused: invalid custom agent command.';
      logBlockedPolicy(options.journalPath, 'settings_custom_cmd', reason, nowIso);
      return { ok: false, reason };
    }

    if (!options.confirmFn) {
      const reason = 'Refused: user confirmation is required to set a custom agent command.';
      logBlockedPolicy(options.journalPath, 'settings_custom_cmd', reason, nowIso);
      return { ok: false, reason };
    }

    const allowed = await options.confirmFn(check.value);
    if (!allowed) {
      const reason = 'Refused: user cancelled custom agent command confirmation.';
      logBlockedPolicy(options.journalPath, 'settings_custom_cmd', reason, nowIso);
      return { ok: false, reason };
    }

    const actionVerb = this.customAgentCommand ? 'Changed' : 'Set';
    this.customAgentCommand = check.value;
    this.saveToDisk();

    if (options.journalPath) {
      const commandHash = crypto
        .createHash('sha256')
        .update(check.value)
        .digest('hex')
        .slice(0, 12);
      appendJournalEntries(options.journalPath, [
        {
          timestampIso: nowIso(),
          dryRun: false,
          mode: 'recycle_bin',
          id: 'settings_custom_cmd',
          path: '<custom-command>',
          sizeBytes: 0,
          status: 'settings_updated',
          reason: `${actionVerb} custom agent command after user confirmation.`,
          commandHash,
        },
      ]);
    }

    return { ok: true, reason: `${actionVerb} custom agent command.` };
  }

  clearCustomAgentCommand(
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): { ok: boolean; reason: string } {
    this.customAgentCommand = undefined;
    this.saveToDisk();
    if (journalPath) {
      appendJournalEntries(journalPath, [
        {
          timestampIso: nowIso(),
          dryRun: false,
          mode: 'recycle_bin',
          id: 'settings_custom_cmd',
          path: '<custom-command>',
          sizeBytes: 0,
          status: 'settings_updated',
          reason: 'Cleared custom agent command.',
        },
      ]);
    }
    return { ok: true, reason: 'Cleared custom agent command.' };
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

  isKnownDrive(drive: string): boolean {
    if (typeof drive !== 'string') return false;
    return this.drivesByKey.has(DriveRegistry.normalize(drive).toLowerCase());
  }

  validateDrive(
    requested: string | undefined,
    journalPath?: string,
    nowIso: () => string = () => new Date().toISOString()
  ): { ok: boolean; drive: string; reason?: string } {
    if (requested === undefined || requested === '') {
      return { ok: true, drive: this.defaultDrive };
    }
    if (typeof requested !== 'string' || DRIVE_ARG_DISALLOWED_RE.test(requested)) {
      const reason = 'Refused: invalid drive argument.';
      logBlockedPolicy(journalPath, 'drive_invalid', reason, nowIso);
      return { ok: false, drive: this.defaultDrive, reason };
    }
    const norm = DriveRegistry.normalize(requested);
    const known = this.drivesByKey.get(norm.toLowerCase());
    if (!known) {
      const reason = 'Refused: requested drive is not in the list of mounted drives detected by main.';
      logBlockedPolicy(journalPath, 'drive_unknown', reason, nowIso);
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
      logBlockedPolicy(journalPath, 'pid_invalid', reason, nowIso);
      return { ok: false, reason };
    }
    const proc = this.processesByPid.get(pid);
    if (!proc) {
      const reason = `Refused: PID ${pid} is not in the latest main-process telemetry snapshot.`;
      logBlockedPolicy(journalPath, `pid_${pid}`, reason, nowIso);
      return { ok: false, reason };
    }
    if (proc.isSystem) {
      const reason = `Refused: "${proc.name}" (PID ${pid}) is a protected Windows system process.`;
      logBlockedPolicy(journalPath, `pid_${pid}`, reason, nowIso);
      return { ok: false, reason };
    }
    return { ok: true, process: proc };
  }
}
