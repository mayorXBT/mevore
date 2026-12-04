import type { ActivityGuardOptions } from './activityGuard.js';
import type { RecycleFn } from './deleter.js';
import type { DenylistOptions } from './denylist.js';
import { isSelectedForLevel, scanTargets } from './scanner.js';
import { ScanSessionStore } from './session.js';
import type { DeleteSummary, ScanCategory, ScanTargetDefinition } from './types.js';

/**
 * Only regeneratable, low-risk cache categories are ever eligible for opt-in scheduled routines.
 */
export const SAFE_ROUTINE_CATEGORIES: ReadonlySet<ScanCategory> = new Set<ScanCategory>([
  'temp',
  'browser_cache',
  'package_cache',
  'shader_cache',
  'thumbnails',
  'crash_dumps',
]);

export interface ScheduledRoutineConfig {
  enabled: boolean;
  cadence: 'weekly';
  approvedCategories: ScanCategory[];
}

export interface ScheduledRoutineRunRequest {
  config: ScheduledRoutineConfig;
  dryRun: boolean;
  demo: boolean;
  journalPath: string;
  targets: ScanTargetDefinition[];
}

export interface ScheduledRoutineOptions {
  denylistOptions?: DenylistOptions;
  activityGuard?: ActivityGuardOptions;
  recycleFn?: RecycleFn;
  nowIso?: () => string;
  onSummary?: (summary: DeleteSummary) => void;
}

export interface ScheduledRoutineOutcome {
  ran: boolean;
  freedBytes: number;
  skippedReason?: string;
  summary?: DeleteSummary;
}

export function filterRoutineEligibleCategories(categories: ScanCategory[]): ScanCategory[] {
  return categories.filter((c) => SAFE_ROUTINE_CATEGORIES.has(c));
}

/**
 * Executes a single opt-in scheduled routine pass.
 * Strictly inactive in disabled, `--demo`, or `--dry-run` modes.
 * Cleans ONLY approved safe, non-admin, unlocked regeneratable caches via Recycle Bin,
 * routing through `ScanSessionStore` so denylist, realpath, and activity guard are re-checked
 * and every action is journaled to JSONL.
 */
export async function runScheduledRoutineOnce(
  request: ScheduledRoutineRunRequest,
  options: ScheduledRoutineOptions = {}
): Promise<ScheduledRoutineOutcome> {
  if (!request.config.enabled) {
    return { ran: false, freedBytes: 0, skippedReason: 'Scheduled routine is disabled.' };
  }
  if (request.demo) {
    return { ran: false, freedBytes: 0, skippedReason: 'Scheduled routine is inactive in demo mode.' };
  }
  if (request.dryRun) {
    return { ran: false, freedBytes: 0, skippedReason: 'Scheduled routine is inactive while dry-run is enabled.' };
  }

  const eligibleCategories = new Set(filterRoutineEligibleCategories(request.config.approvedCategories));
  if (eligibleCategories.size === 0) {
    return { ran: false, freedBytes: 0, skippedReason: 'No safe routine categories are approved.' };
  }

  const filteredTargets = request.targets.filter(
    (t) =>
      eligibleCategories.has(t.category) &&
      t.defaultLevel === 'safe' &&
      !t.requiresAdmin &&
      !t.reportOnly &&
      !t.dismOnly
  );

  const scan = scanTargets({
    targets: filteredTargets,
    denylistOptions: options.denylistOptions,
    activityGuard: options.activityGuard,
  });

  const eligibleCandidates = scan.candidates.filter(
    (c) =>
      eligibleCategories.has(c.category) &&
      !c.requiresAdmin &&
      !c.reportOnly &&
      !c.dismOnly &&
      !c.lockReason &&
      isSelectedForLevel(c, 'safe')
  );

  if (eligibleCandidates.length === 0) {
    return { ran: true, freedBytes: 0 };
  }

  const store = new ScanSessionStore();
  store.recordScan(eligibleCandidates);

  const summary = await store.executeConfirmedDelete(
    {
      confirmedIds: eligibleCandidates.map((c) => c.id),
      mode: 'recycle_bin',
      allowPermanentDelete: false,
      dryRun: false,
      journalPath: request.journalPath,
    },
    {
      denylistOptions: options.denylistOptions,
      activityGuard: options.activityGuard,
      recycleFn: options.recycleFn,
      nowIso: options.nowIso,
    }
  );

  options.onSummary?.(summary);
  return {
    ran: true,
    freedBytes: summary.freedBytes,
    summary,
  };
}

const WEEKLY_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Lightweight weekly interval scheduler for opt-in safe routines.
 */
export class ScheduledRoutineTimer {
  private timer: NodeJS.Timeout | null = null;

  start(runFn: () => Promise<void>, intervalMs = WEEKLY_MS): void {
    this.stop();
    this.timer = setInterval(() => {
      void runFn();
    }, intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
