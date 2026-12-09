import { describe, expect, it, vi } from 'vitest';
import {
  buildMetadataPrompt,
  CliAgentBridge,
  evaluateCandidatesWithAgent,
  MockAgent,
  parseAgentVerdict,
  toMetadataInput,
} from '../src/agentBridge.js';
import type { ScanCandidate } from '../src/types.js';

const TEST_USER_PROFILE = ['C:', 'Users', 'Alice'].join('\\');

const sampleCandidate: ScanCandidate = {
  id: 'temp_1',
  path: `${TEST_USER_PROFILE}\\AppData\\Local\\Temp\\cache.tmp`,
  name: 'cache.tmp',
  sizeBytes: 4096,
  ageDays: 14,
  lastModifiedIso: '2026-11-18T00:00:00.000Z',
  category: 'temp',
  groupTitle: 'User temporary files',
  defaultLevel: 'safe',
  requiresAdmin: false,
  reportOnly: false,
  dismOnly: false,
};

describe('agentBridge', () => {
  it('sends strictly metadata only (never file contents)', () => {
    const meta = toMetadataInput(sampleCandidate);
    expect(Object.keys(meta).sort()).toEqual(['ageDays', 'category', 'path', 'sizeBytes']);

    const prompt = buildMetadataPrompt(meta);
    expect(prompt).toContain('never file contents');
    expect(prompt).toContain('"sizeBytes": 4096');
    expect(prompt).toContain('"ageDays": 14');
  });

  it('defaults to safe_to_delete: false when JSON is malformed, incomplete, or low confidence', () => {
    expect(parseAgentVerdict('').safe_to_delete).toBe(false);
    expect(parseAgentVerdict('not json at all').safe_to_delete).toBe(false);
    expect(parseAgentVerdict('{"safe_to_delete": true}').safe_to_delete).toBe(false);

    const lowConf = parseAgentVerdict(
      JSON.stringify({
        safe_to_delete: true,
        confidence: 0.3,
        reason: 'Maybe safe',
        regeneratable: true,
      }),
      0.5
    );
    expect(lowConf.safe_to_delete).toBe(false);
    expect(lowConf.reason).toContain('below threshold');
  });

  it('parses valid JSON wrapped in markdown fences', () => {
    const wrapped = '```json\n{"safe_to_delete":true,"confidence":0.92,"reason":"Regeneratable cache","regeneratable":true}\n```';
    const verdict = parseAgentVerdict(wrapped);
    expect(verdict).toEqual({
      safe_to_delete: true,
      confidence: 0.92,
      reason: 'Regeneratable cache',
      regeneratable: true,
    });
  });

  it('MockAgent judges candidates deterministically and keeps report-only/large files unsafe', async () => {
    const agent = new MockAgent();
    const vhdx: ScanCandidate = {
      ...sampleCandidate,
      id: 'vhdx_1',
      category: 'virtual_disks',
      reportOnly: true,
    };

    const evaluated = await evaluateCandidatesWithAgent([sampleCandidate, vhdx], agent);
    expect(evaluated[0].verdict?.safe_to_delete).toBe(true);
    expect(evaluated[0].verdict?.regeneratable).toBe(true);
    expect(evaluated[1].verdict?.safe_to_delete).toBe(false);
  });

  it('CliAgentBridge invokes configured CLI and defaults to not safe on execution error', async () => {
    const okExec = vi.fn().mockResolvedValue({
      stdout: '{"safe_to_delete":true,"confidence":0.88,"reason":"Temp file","regeneratable":true}',
      stderr: '',
    });
    const bridge = new CliAgentBridge({ provider: 'claude', timeoutMs: 5000 }, okExec);
    const v = await bridge.judge(toMetadataInput(sampleCandidate));
    expect(okExec).toHaveBeenCalledWith('claude', expect.any(Array), 5000);
    expect(v.safe_to_delete).toBe(true);

    const failingExec = vi.fn().mockRejectedValue(new Error('CLI timeout'));
    const failBridge = new CliAgentBridge({ provider: 'codex', timeoutMs: 1000 }, failingExec);
    const vFail = await failBridge.judge(toMetadataInput(sampleCandidate));
    expect(vFail.safe_to_delete).toBe(false);
    expect(vFail.reason).toContain('Agent invocation failed');
  });

  it('passes --skip-git-repo-check for codex, --prompt-file for grok, and agy flags for antigravity', async () => {
    const okExec = vi.fn().mockResolvedValue({
      stdout: '{"safe_to_delete":true,"confidence":0.91,"reason":"Temp cache","regeneratable":true}',
      stderr: '',
    });

    const codexBridge = new CliAgentBridge({ provider: 'codex', timeoutMs: 5000 }, okExec);
    await codexBridge.judge(toMetadataInput(sampleCandidate));
    expect(okExec).toHaveBeenCalledWith(
      'codex',
      expect.arrayContaining(['exec', '--sandbox', 'read-only', '--skip-git-repo-check']),
      5000
    );

    okExec.mockClear();
    const grokBridge = new CliAgentBridge({ provider: 'grok', timeoutMs: 5000 }, okExec);
    await grokBridge.judge(toMetadataInput(sampleCandidate));
    expect(okExec).toHaveBeenCalledWith(
      'grok',
      expect.arrayContaining(['--prompt-file', '--output-format', 'plain']),
      5000
    );

    okExec.mockClear();
    const agyBridge = new CliAgentBridge({ provider: 'antigravity', timeoutMs: 5000 }, okExec);
    const agyVerdict = await agyBridge.judge(toMetadataInput(sampleCandidate));
    expect(okExec).toHaveBeenCalledWith(
      'agy',
      expect.arrayContaining(['-p', '--output-format', 'text', '--disable-slash-commands', '--sandbox']),
      5000
    );
    expect(agyVerdict.safe_to_delete).toBe(true);
  });
});
