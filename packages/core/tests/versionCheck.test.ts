import { describe, expect, it, vi } from 'vitest';
import { checkForMevoreUpdate, compareSemver } from '../src/versionCheck.js';

describe('versionCheck (consent-only update check)', () => {
  it('compares semantic versions accurately', () => {
    expect(compareSemver('0.2.0', '0.1.0')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '0.9.9')).toBeGreaterThan(0);
    expect(compareSemver('v0.1.0', '0.1.0')).toBe(0);
    expect(compareSemver('0.1.0', '0.1.1')).toBeLessThan(0);
  });

  it('reports updateAvailable when a newer release exists without downloading binaries', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v0.2.0',
        html_url: 'https://github.com/mayorXBT/mevore/releases/tag/v0.2.0',
      }),
    });

    const res = await checkForMevoreUpdate({ currentVersion: '0.1.0', fetcher });
    expect(res.ok).toBe(true);
    expect(res.updateAvailable).toBe(true);
    expect(res.latestVersion).toBe('0.2.0');
    expect(res.releaseUrl).toBe('https://github.com/mayorXBT/mevore/releases/tag/v0.2.0');
  });

  it('reports up-to-date when current version matches or exceeds latest release', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v0.1.0',
        html_url: 'https://github.com/mayorXBT/mevore/releases/tag/v0.1.0',
      }),
    });

    const res = await checkForMevoreUpdate({ currentVersion: '0.1.0', fetcher });
    expect(res.ok).toBe(true);
    expect(res.updateAvailable).toBe(false);
  });

  it('never performs network requests in demo mode and handles network failures gracefully', async () => {
    const fetcher = vi.fn();
    const demoRes = await checkForMevoreUpdate({ currentVersion: '0.1.0', demo: true, fetcher });
    expect(fetcher).not.toHaveBeenCalled();
    expect(demoRes.ok).toBe(true);
    expect(demoRes.updateAvailable).toBe(false);

    const failingFetcher = vi.fn().mockRejectedValue(new Error('offline'));
    const errRes = await checkForMevoreUpdate({ currentVersion: '0.1.0', fetcher: failingFetcher });
    expect(errRes.ok).toBe(false);
    expect(errRes.updateAvailable).toBe(false);
    expect(errRes.message.toLowerCase()).toContain('offline');
  });
});
