import fs from 'node:fs';
import type { DiskSpaceSnapshot } from './types.js';

export type DiskSpaceProvider = (drive: string) => Promise<DiskSpaceSnapshot>;

export async function defaultDiskSpaceProvider(drive = 'C:\\'): Promise<DiskSpaceSnapshot> {
  const stats = await fs.promises.statfs(drive);
  const totalBytes = Number(stats.bsize) * Number(stats.blocks);
  const freeBytes = Number(stats.bsize) * Number(stats.bavail);
  const usedBytes = Math.max(0, totalBytes - freeBytes);

  return {
    drive,
    totalBytes,
    freeBytes,
    usedBytes,
    checkedAtIso: new Date().toISOString(),
  };
}

export interface FreeSpaceWatcherOptions {
  drive?: string;
  thresholdGb: number;
  pollIntervalMs?: number;
  cooldownMs?: number;
  provider?: DiskSpaceProvider;
  onLowSpace: (snapshot: DiskSpaceSnapshot) => void | Promise<void>;
  onUpdate?: (snapshot: DiskSpaceSnapshot) => void;
}

export class FreeSpaceWatcher {
  private drive: string;
  private thresholdBytes: number;
  private readonly pollIntervalMs: number;
  private readonly cooldownMs: number;
  private readonly provider: DiskSpaceProvider;
  private readonly onLowSpace: (snapshot: DiskSpaceSnapshot) => void | Promise<void>;
  private readonly onUpdate?: (snapshot: DiskSpaceSnapshot) => void;
  private timer: NodeJS.Timeout | null = null;
  private lastAlertMs = 0;

  constructor(options: FreeSpaceWatcherOptions) {
    this.drive = options.drive ?? 'C:\\';
    this.thresholdBytes = options.thresholdGb * 1024 * 1024 * 1024;
    this.pollIntervalMs = options.pollIntervalMs ?? 60_000;
    this.cooldownMs = options.cooldownMs ?? 30 * 60_000;
    this.provider = options.provider ?? defaultDiskSpaceProvider;
    this.onLowSpace = options.onLowSpace;
    this.onUpdate = options.onUpdate;
  }

  async checkOnce(nowMs = Date.now()): Promise<{ snapshot: DiskSpaceSnapshot; lowSpaceTriggered: boolean }> {
    const snapshot = await this.provider(this.drive);
    this.onUpdate?.(snapshot);

    const isLow = snapshot.freeBytes < this.thresholdBytes;
    const cooldownElapsed = this.lastAlertMs === 0 || nowMs - this.lastAlertMs >= this.cooldownMs;

    if (isLow && cooldownElapsed) {
      this.lastAlertMs = nowMs;
      await this.onLowSpace(snapshot);
      return { snapshot, lowSpaceTriggered: true };
    }

    return { snapshot, lowSpaceTriggered: false };
  }

  start(): void {
    if (this.timer) return;
    void this.checkOnce();
    this.timer = setInterval(() => {
      void this.checkOnce();
    }, this.pollIntervalMs);
  }

  setThresholdGb(thresholdGb: number): void {
    if (Number.isFinite(thresholdGb) && thresholdGb > 0) {
      this.thresholdBytes = thresholdGb * 1024 * 1024 * 1024;
      this.lastAlertMs = 0;
    }
  }

  setDrive(drive: string): void {
    if (drive && drive.trim()) {
      this.drive = drive.trim();
      this.lastAlertMs = 0;
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
