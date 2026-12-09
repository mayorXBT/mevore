import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverAppLeftovers, isProtectedSystemApp } from '../src/apps.js';
import { classifyProcessForQuit } from '../src/telemetry.js';
import { FreeSpaceWatcher } from '../src/watcher.js';

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('watcher, apps, and telemetry', () => {
  it('FreeSpaceWatcher triggers onLowSpace below threshold and respects cooldown', async () => {
    const onLowSpace = vi.fn();
    let freeGb = 25;
    const watcher = new FreeSpaceWatcher({
      drive: 'C:\\',
      thresholdGb: 20,
      cooldownMs: 60_000,
      provider: async () => ({
        drive: 'C:\\',
        totalBytes: 500 * 1024 ** 3,
        freeBytes: freeGb * 1024 ** 3,
        usedBytes: (500 - freeGb) * 1024 ** 3,
        checkedAtIso: '2026-12-02T19:00:00.000Z',
      }),
      onLowSpace,
    });

    // Above threshold: no alert
    const r1 = await watcher.checkOnce(1000);
    expect(r1.lowSpaceTriggered).toBe(false);
    expect(onLowSpace).not.toHaveBeenCalled();

    // Below threshold: triggers once
    freeGb = 12;
    const r2 = await watcher.checkOnce(2000);
    expect(r2.lowSpaceTriggered).toBe(true);
    expect(onLowSpace).toHaveBeenCalledTimes(1);

    // Within cooldown: suppressed
    const r3 = await watcher.checkOnce(10_000);
    expect(r3.lowSpaceTriggered).toBe(false);
    expect(onLowSpace).toHaveBeenCalledTimes(1);

    // After cooldown: triggers again
    const r4 = await watcher.checkOnce(70_000);
    expect(r4.lowSpaceTriggered).toBe(true);
    expect(onLowSpace).toHaveBeenCalledTimes(2);
  });

  it('discovers AppData and Registry leftover previews on fixture folders and flags system apps', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-apps-fixture-'));
    tempDirs.push(root);

    const fakeProfile = path.join(root, 'User');
    const appData = path.join(fakeProfile, 'AppData', 'Roaming');
    const localAppData = path.join(fakeProfile, 'AppData', 'Local');
    fs.mkdirSync(path.join(appData, 'OldWidget'), { recursive: true });
    fs.writeFileSync(path.join(appData, 'OldWidget', 'cache.bin'), Buffer.alloc(1024));
    fs.mkdirSync(localAppData, { recursive: true });

    const leftovers = discoverAppLeftovers('OldWidget', {
      appData,
      localAppData,
      denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
    });

    expect(leftovers.some((l) => l.kind === 'appdata' && l.sizeBytes === 1024)).toBe(true);
    expect(leftovers.some((l) => l.kind === 'registry' && l.location === 'HKCU\\Software\\OldWidget')).toBe(true);

    expect(isProtectedSystemApp('Microsoft Visual C++ Redistributable', 'Microsoft Corporation')).toBe(true);
    expect(isProtectedSystemApp('OldWidget', 'Acme Indie')).toBe(false);
  });

  it('classifyProcessForQuit protects Windows core processes and flags idle memory hogs', () => {
    const dwm = classifyProcessForQuit({ pid: 900, name: 'dwm.exe', memoryMb: 800, cpuPercent: 1, gpuPercent: 2 });
    expect(dwm.isSystem).toBe(true);
    expect(dwm.safeToQuit).toBe(false);

    const idleNode = classifyProcessForQuit({ pid: 4412, name: 'node.exe', memoryMb: 920, cpuPercent: 0, gpuPercent: 0 });
    expect(idleNode.isSystem).toBe(false);
    expect(idleNode.safeToQuit).toBe(true);
    expect(idleNode.quitReason).toContain('920 MB');
  });
});
