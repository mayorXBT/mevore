import fs from 'node:fs';
import path from 'node:path';
import {
  checkCandidateActivity,
  getRunningWindowsProcesses,
  type ActivityGuardOptions,
} from './activityGuard.js';
import {
  appendJournalEntries,
  executeDelete,
  type DeleterOptions,
} from './deleter.js';
import { checkDenylist } from './denylist.js';
import { runElevatedBatch, type ElevatedActionItem } from './elevation.js';
import type {
  DeleteItemResult,
  DeleteMode,
  DeleteSummary,
  JournalEntry,
  ScanCandidate,
} from './types.js';

export interface TrustedDeleteRequest {
  confirmedIds: string[];
  mode?: DeleteMode;
  allowPermanentDelete?: boolean;
  dryRun?: boolean;
  journalPath: string;
}

interface StoredCandidateEntry {
  candidate: ScanCandidate;
  /** Canonical path resolved on disk at scan time (null for virtual DISM entries). */
  scannedRealPath: string | null;
}

function normalizeForComparison(p: string): string {
  const resolved = path.win32.resolve(p.replace(/\//g, '\\'));
  return resolved.length > 3 && resolved.endsWith('\\')
    ? resolved.slice(0, -1).toLowerCase()
    : resolved.toLowerCase();
}

function tryResolveRealPath(targetPath: string): string | null {
  try {
    return normalizeForComparison(fs.realpathSync(targetPath));
  } catch {
    return null;
  }
}

/**
 * Main-process trust boundary for deletion requests.
 * Keeps candidates from the latest scan in main-process memory keyed by `id`.
 * Renderer/UI delete requests may ONLY supply `confirmedIds`; any path or candidate
 * object sent by the UI is never accepted or trusted.
 */
export class ScanSessionStore {
  private candidatesById = new Map<string, StoredCandidateEntry>();

  recordScan(candidates: ScanCandidate[]): void {
    const next = new Map<string, StoredCandidateEntry>();
    for (const candidate of candidates) {
      // Clone so external mutations cannot tamper with stored paths
      const snapshot: ScanCandidate = {
        ...candidate,
        verdict: candidate.verdict ? { ...candidate.verdict } : undefined,
      };
      next.set(snapshot.id, {
        candidate: snapshot,
        scannedRealPath: snapshot.dismOnly ? null : tryResolveRealPath(snapshot.path),
      });
    }
    this.candidatesById = next;
  }

  has(id: string): boolean {
    return this.candidatesById.has(id);
  }

  getCandidateById(id: string): ScanCandidate | null {
    const entry = this.candidatesById.get(id);
    return entry ? { ...entry.candidate } : null;
  }

  size(): number {
    return this.candidatesById.size;
  }

  clear(): void {
    this.candidatesById.clear();
  }

  /**
   * Resolves each requested ID exclusively from main-process memory, re-resolves
   * the filesystem realpath to detect post-scan swaps/symlink tampering, re-checks
   * the hard denylist right before delete, and logs every decision to the journal.
   */
  async executeConfirmedDelete(
    request: TrustedDeleteRequest,
    options: DeleterOptions = {}
  ): Promise<DeleteSummary> {
    const mode: DeleteMode =
      request.mode === 'permanent' && request.allowPermanentDelete === true
        ? 'permanent'
        : 'recycle_bin';
    const dryRun = Boolean(request.dryRun);
    const nowIso = options.nowIso ?? (() => new Date().toISOString());

    const uniqueIds = Array.from(new Set(request.confirmedIds));
    const preBlockedResults: DeleteItemResult[] = [];
    const preBlockedJournal: JournalEntry[] = [];
    const verifiedCandidates: ScanCandidate[] = [];
    const verifiedIds: string[] = [];

    let cachedRunningProcesses: Set<string> | null = null;
    const effectiveGuardOptions: ActivityGuardOptions = {
      ...options.activityGuard,
      runningProcesses:
        options.activityGuard?.runningProcesses ??
        (() => {
          if (cachedRunningProcesses === null) {
            cachedRunningProcesses = getRunningWindowsProcesses();
          }
          return cachedRunningProcesses;
        }),
    };

    for (const id of uniqueIds) {
      const stored = this.candidatesById.get(id);
      if (!stored) {
        const res: DeleteItemResult = {
          id,
          path: '<unknown>',
          sizeBytes: 0,
          status: 'blocked_policy',
          mode,
          reason: 'Refused: candidate id is not in the latest main-process scan.',
        };
        preBlockedResults.push(res);
        preBlockedJournal.push({
          timestampIso: nowIso(),
          dryRun,
          mode,
          id: res.id,
          path: res.path,
          sizeBytes: 0,
          status: res.status,
          reason: res.reason,
        });
        continue;
      }

      const { candidate, scannedRealPath } = stored;

      // Re-resolve and re-check denylist immediately before delete
      if (!candidate.dismOnly && !candidate.reportOnly) {
        const guard = checkDenylist(candidate.path, options.denylistOptions);
        if (!guard.allowed) {
          const res: DeleteItemResult = {
            id: candidate.id,
            path: candidate.path,
            sizeBytes: candidate.sizeBytes,
            status: 'blocked_denylist',
            mode,
            reason: guard.reason || 'Blocked by hard denylist.',
          };
          preBlockedResults.push(res);
          preBlockedJournal.push({
            timestampIso: nowIso(),
            dryRun,
            mode,
            id: res.id,
            path: res.path,
            sizeBytes: res.sizeBytes,
            status: res.status,
            reason: res.reason,
          });
          continue;
        }

        const currentRealPath = tryResolveRealPath(candidate.path);
        if (scannedRealPath !== null && currentRealPath !== null && currentRealPath !== scannedRealPath) {
          const res: DeleteItemResult = {
            id: candidate.id,
            path: candidate.path,
            sizeBytes: candidate.sizeBytes,
            status: 'blocked_policy',
            mode,
            reason: 'Refused: path target changed after scan (resolved realpath mismatch). Re-scan before deleting.',
          };
          preBlockedResults.push(res);
          preBlockedJournal.push({
            timestampIso: nowIso(),
            dryRun,
            mode,
            id: res.id,
            path: res.path,
            sizeBytes: res.sizeBytes,
            status: res.status,
            reason: res.reason,
          });
          continue;
        }

        // Re-check live activity guard (running browser, dirty git, active file lock) right before delete
        const activity = checkCandidateActivity(candidate, effectiveGuardOptions);
        if (activity.blocked) {
          const res: DeleteItemResult = {
            id: candidate.id,
            path: candidate.path,
            sizeBytes: candidate.sizeBytes,
            status: 'blocked_policy',
            mode,
            reason: activity.reason || 'Blocked by activity guard: item is currently active.',
          };
          preBlockedResults.push(res);
          preBlockedJournal.push({
            timestampIso: nowIso(),
            dryRun,
            mode,
            id: res.id,
            path: res.path,
            sizeBytes: res.sizeBytes,
            status: res.status,
            reason: res.reason,
          });
          continue;
        }
      }

      verifiedCandidates.push(candidate);
      verifiedIds.push(candidate.id);
    }

    appendJournalEntries(request.journalPath, preBlockedJournal);

    if (verifiedCandidates.length === 0) {
      return {
        dryRun,
        mode,
        freedBytes: 0,
        results: preBlockedResults,
        journalPath: request.journalPath,
      };
    }

    const adminCandidates = dryRun
      ? []
      : verifiedCandidates.filter((c) => c.requiresAdmin && !c.dismOnly && !c.reportOnly);
    const standardCandidates = dryRun
      ? verifiedCandidates
      : verifiedCandidates.filter((c) => !c.requiresAdmin || c.dismOnly || c.reportOnly);

    const standardSummary =
      standardCandidates.length > 0
        ? await executeDelete(
            {
              candidates: standardCandidates,
              confirmedIds: standardCandidates.map((c) => c.id),
              mode,
              allowPermanentDelete: request.allowPermanentDelete,
              dryRun,
              journalPath: request.journalPath,
            },
            options
          )
        : null;

    const elevatedSummary =
      adminCandidates.length > 0
        ? await runElevatedBatch(
            {
              items: adminCandidates.map<ElevatedActionItem>((c) => ({
                id: c.id,
                path: c.path,
                sizeBytes: c.sizeBytes,
                category: c.category,
                mode,
              })),
              dryRun: false,
              journalPath: request.journalPath,
            },
            {
              executor: options.elevationExecutor,
              nowIso,
            }
          )
        : null;

    return {
      dryRun,
      mode,
      freedBytes: (standardSummary?.freedBytes ?? 0) + (elevatedSummary?.freedBytes ?? 0),
      results: [
        ...preBlockedResults,
        ...(standardSummary?.results ?? []),
        ...(elevatedSummary?.results ?? []),
      ],
      journalPath: request.journalPath,
    };
  }
}
