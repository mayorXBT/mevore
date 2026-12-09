import { describe, expect, it, vi } from 'vitest';
import {
  CliAgentBridge,
  evaluateCandidatesWithAgent,
  parseBatchAgentVerdicts,
  VerdictCache,
  type AgentRunner,
  type EvaluationProgress,
} from '../src/agentBridge.js';
import type { AgentMetadataInput, AgentVerdict, ScanCandidate } from '../src/types.js';

function makeCandidate(id: string, path: string, sizeBytes = 1024, lastModifiedIso = '2026-11-01T00:00:00.000Z'): ScanCandidate {
  return {
    id,
    path,
    name: id,
    sizeBytes,
    ageDays: 20,
    lastModifiedIso,
    category: 'package_cache',
    groupTitle: 'Package manager caches',
    defaultLevel: 'safe',
    requiresAdmin: false,
    reportOnly: false,
    dismOnly: false,
  };
}

describe('streaming concurrent AI judge, caching, and batch JSON mode', () => {
  it('enforces bounded concurrency (default 3) and streams per-item progress', async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const progressEvents: EvaluationProgress[] = [];

    const runner: AgentRunner = {
      async judge(input: AgentMetadataInput): Promise<AgentVerdict> {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight -= 1;
        return {
          safe_to_delete: true,
          confidence: 0.92,
          reason: `Safe cache: ${input.path}`,
          regeneratable: true,
        };
      },
    };

    const candidates = Array.from({ length: 8 }, (_, i) =>
      makeCandidate(`c_${i}`, `C:\\Users\\demo\\AppData\\Local\\Temp\\item_${i}`)
    );

    const evaluated = await evaluateCandidatesWithAgent(candidates, runner, {
      concurrency: 3,
      onProgress: (ev) => progressEvents.push(ev),
    });

    expect(evaluated).toHaveLength(8);
    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(peakInFlight).toBeGreaterThanOrEqual(2);
    expect(progressEvents).toHaveLength(8);
    expect(progressEvents[progressEvents.length - 1].completed).toBe(8);
    expect(progressEvents[progressEvents.length - 1].total).toBe(8);
  });

  it('caches verdicts by (canonicalPath, sizeBytes, mtime, provider) and invalidates on change', async () => {
    const cache = new VerdictCache();
    const judgeMock = vi.fn().mockResolvedValue({
      safe_to_delete: true,
      confidence: 0.9,
      reason: 'Cached verdict',
      regeneratable: true,
    } satisfies AgentVerdict);
    const runner: AgentRunner = { judge: judgeMock };

    const c1 = makeCandidate('c1', 'C:\\Temp\\pkg-cache', 4096, '2026-11-10T00:00:00.000Z');
    await evaluateCandidatesWithAgent([c1], runner, { cache, providerKey: 'claude' });
    expect(judgeMock).toHaveBeenCalledTimes(1);

    // Same metadata + provider -> cache hit
    const hits: boolean[] = [];
    await evaluateCandidatesWithAgent([c1], runner, {
      cache,
      providerKey: 'claude',
      onProgress: (p) => hits.push(p.fromCache),
    });
    expect(judgeMock).toHaveBeenCalledTimes(1);
    expect(hits).toEqual([true]);

    // Size changed -> cache miss
    const c1Bigger = makeCandidate('c1', 'C:\\Temp\\pkg-cache', 8192, '2026-11-10T00:00:00.000Z');
    await evaluateCandidatesWithAgent([c1Bigger], runner, { cache, providerKey: 'claude' });
    expect(judgeMock).toHaveBeenCalledTimes(2);

    // Modified time changed -> cache miss
    const c1Newer = makeCandidate('c1', 'C:\\Temp\\pkg-cache', 8192, '2026-11-12T00:00:00.000Z');
    await evaluateCandidatesWithAgent([c1Newer], runner, { cache, providerKey: 'claude' });
    expect(judgeMock).toHaveBeenCalledTimes(3);

    // Provider changed -> cache miss
    await evaluateCandidatesWithAgent([c1Newer], runner, { cache, providerKey: 'codex' });
    expect(judgeMock).toHaveBeenCalledTimes(4);
  });

  it('parses batch JSON arrays and falls back to safe_to_delete: false for malformed or missing entries', () => {
    const partial = JSON.stringify([
      { safe_to_delete: true, confidence: 0.91, reason: 'Temp cache', regeneratable: true },
      { safe_to_delete: 'not-a-bool', confidence: 0.9, reason: 'Bad', regeneratable: true },
    ]);
    const verdicts = parseBatchAgentVerdicts(partial, 3, 0.5);
    expect(verdicts).toHaveLength(3);
    expect(verdicts[0].safe_to_delete).toBe(true);
    expect(verdicts[1].safe_to_delete).toBe(false);
    expect(verdicts[2].safe_to_delete).toBe(false);
  });

  it('supports batch-JSON execution on CliAgentBridge and falls back to not safe on timeout/error', async () => {
    const okExec = vi.fn().mockResolvedValue({
      stdout: JSON.stringify([
        { safe_to_delete: true, confidence: 0.95, reason: 'npm cache', regeneratable: true },
        { safe_to_delete: false, confidence: 0.8, reason: 'Keep file', regeneratable: false },
      ]),
      stderr: '',
    });
    const bridge = new CliAgentBridge({ provider: 'claude', batchMode: true }, okExec);
    const items = [
      makeCandidate('a', 'C:\\Temp\\a'),
      makeCandidate('b', 'C:\\Temp\\b'),
    ];
    const evaluated = await evaluateCandidatesWithAgent(items, bridge, { batchMode: true });
    expect(okExec).toHaveBeenCalledTimes(1);
    expect(evaluated[0].verdict?.safe_to_delete).toBe(true);
    expect(evaluated[1].verdict?.safe_to_delete).toBe(false);

    // Timeout / CLI failure -> every item falls back to safe_to_delete: false
    const failExec = vi.fn().mockRejectedValue(new Error('ETIMEDOUT'));
    const failBridge = new CliAgentBridge({ provider: 'codex', batchMode: true }, failExec);
    const fallback = await evaluateCandidatesWithAgent(items, failBridge, { batchMode: true });
    expect(fallback.every((c) => c.verdict?.safe_to_delete === false)).toBe(true);
  });
});
