export type CleanupLevel = 'safe' | 'balanced' | 'aggressive';

export type VerdictLabel = 'junk' | 'unused' | 'system' | 'yours';

export type LastUsedKind = 'opened' | 'changed';

export interface CulpritSummary {
  /** Path relative to the parent candidate folder, e.g. "app/node_modules". */
  relativePath: string;
  fullPath: string;
  sizeBytes: number;
  sharePercent: number;
  isFile: boolean;
  label: VerdictLabel;
  reason: string;
}

export type ScanCategory =
  | 'temp'
  | 'windows_update'
  | 'delivery_optimization'
  | 'windows_old'
  | 'recycle_bin'
  | 'crash_dumps'
  | 'thumbnails'
  | 'browser_cache'
  | 'package_cache'
  | 'shader_cache'
  | 'virtual_disks'
  | 'dev_artifacts'
  | 'old_downloads'
  | 'large_stale_files'
  | 'winsxs'
  | 'system_telemetry';

export interface AgentMetadataInput {
  path: string;
  sizeBytes: number;
  ageDays: number;
  category: ScanCategory;
}

export interface AgentVerdict {
  safe_to_delete: boolean;
  confidence: number;
  reason: string;
  regeneratable: boolean;
  label?: VerdictLabel;
  systemCommand?: string;
}

export interface ScanCandidate {
  id: string;
  path: string;
  name: string;
  sizeBytes: number;
  ageDays: number;
  lastModifiedIso: string;
  lastUsedIso?: string;
  lastUsedKind?: LastUsedKind;
  culprit?: CulpritSummary;
  category: ScanCategory;
  groupTitle: string;
  defaultLevel: CleanupLevel | 'manual';
  requiresAdmin: boolean;
  reportOnly: boolean;
  dismOnly: boolean;
  lockReason?: string;
  verdict?: AgentVerdict;
}

export interface ScanTargetDefinition {
  id: string;
  category: ScanCategory;
  groupTitle: string;
  paths: string[];
  defaultLevel: CleanupLevel | 'manual';
  requiresAdmin?: boolean;
  reportOnly?: boolean;
  dismOnly?: boolean;
  minAgeDays?: number;
  minSizeBytes?: number;
  /** When true, scan direct children as individual candidates instead of treating the root as one item. */
  scanChildren?: boolean;
  /** Optional filename/directory name matcher when scanning recursively or children. */
  matchNames?: string[];
  /** Optional file extensions (lowercase with dot, e.g. ['.vhdx', '.dmp']). */
  matchExtensions?: string[];
  /** Optional max recursion depth for project/dev artifact discovery. */
  maxDepth?: number;
}

export interface ScanResult {
  scannedAtIso: string;
  candidates: ScanCandidate[];
  skippedDenylisted: Array<{ path: string; reason: string }>;
  errors: Array<{ path: string; message: string }>;
  totalReclaimableBytes: number;
}

export type DeleteMode = 'recycle_bin' | 'permanent';

export interface DeleteRequest {
  candidates: ScanCandidate[];
  confirmedIds: string[];
  mode?: DeleteMode;
  allowPermanentDelete?: boolean;
  dryRun?: boolean;
  journalPath: string;
}

export interface DeleteItemResult {
  id: string;
  path: string;
  sizeBytes: number;
  status: 'deleted' | 'dry_run' | 'blocked_denylist' | 'blocked_policy' | 'skipped_unconfirmed' | 'error';
  mode: DeleteMode;
  reason: string;
}

export interface DeleteSummary {
  dryRun: boolean;
  mode: DeleteMode;
  freedBytes: number;
  results: DeleteItemResult[];
  journalPath: string;
}

export interface JournalEntry {
  /** Unique main-generated identifier for this journal row. */
  entryId?: string;
  timestampIso: string;
  dryRun: boolean;
  mode: DeleteMode;
  id: string;
  path: string;
  sizeBytes: number;
  status:
    | DeleteItemResult['status']
    | 'restored'
    | 'archived'
    | 'cancelled'
    | 'uninstall_started'
    | 'settings_updated';
  reason: string;
  /** Short trace hash for settings updates (never stores raw command text). */
  commandHash?: string;
  /** Archive destination path when status === 'archived'. */
  archivePath?: string;
  /** Target external drive volume serial number when archived. */
  volumeSerial?: string;
  /** Target external drive volume label when archived. */
  volumeLabel?: string;
  /** Path to batch-manifest.json on the external drive. */
  manifestPath?: string;
}

export interface DiskSpaceSnapshot {
  drive: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  checkedAtIso: string;
}

export interface ProcessEntry {
  pid: number;
  name: string;
  memoryMb: number;
  cpuPercent: number;
  gpuPercent: number;
  isSystem: boolean;
  safeToQuit: boolean;
  quitReason: string;
}

export interface SystemTelemetry {
  cpuPercent: number;
  memoryPercent: number;
  memoryUsedGb: number;
  memoryTotalGb: number;
  gpuPercent: number;
  processes: ProcessEntry[];
  checkedAtIso: string;
}

export interface AppLeftover {
  id?: string;
  kind: 'appdata' | 'localappdata' | 'registry';
  location: string;
  sizeBytes: number;
  safePreviewNote: string;
}

export interface InstalledApp {
  id: string;
  name: string;
  publisher: string;
  version: string;
  installLocation: string;
  uninstallString: string;
  estimatedSizeBytes: number;
  lastUsedIso: string | null;
  daysSinceUsed: number | null;
  isProtectedSystemApp: boolean;
  leftovers: AppLeftover[];
}

export type AgentProviderId = 'mock' | 'claude' | 'codex' | 'gemini' | 'grok' | 'antigravity' | 'custom';

export interface AgentConfig {
  provider: AgentProviderId;
  /** Custom CLI template with {prompt_file} placeholder (used when provider === 'custom'). */
  customCommand?: string;
  timeoutMs?: number;
  minConfidence?: number;
  /** Max concurrent CLI evaluations (defaults to 3). */
  concurrency?: number;
  /** Optional batch-JSON mode: evaluate multiple uncached candidates in one metadata-only CLI call. */
  batchMode?: boolean;
}
