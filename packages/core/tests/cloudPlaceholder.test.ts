import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FILE_ATTRIBUTE_OFFLINE,
  FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
  FILE_ATTRIBUTE_RECALL_ON_OPEN,
  getLocalDiskBytes,
  isCloudPlaceholderAttributes,
  isCloudPlaceholderPath,
} from '../src/cloudPlaceholder.js';
import { findCulprit } from '../src/culprit.js';
import { scanTargets } from '../src/scanner.js';

const tempDirs: string[] = [];

function createTempDir(prefix = 'mevore-cloud-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('cloudPlaceholder safety', () => {
  it('identifies OFFLINE, RECALL_ON_OPEN, and RECALL_ON_DATA_ACCESS attribute flags', () => {
    expect(isCloudPlaceholderAttributes(FILE_ATTRIBUTE_OFFLINE)).toBe(true);
    expect(isCloudPlaceholderAttributes(FILE_ATTRIBUTE_RECALL_ON_OPEN)).toBe(true);
    expect(isCloudPlaceholderAttributes(FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS)).toBe(true);
    expect(isCloudPlaceholderAttributes(FILE_ATTRIBUTE_OFFLINE | 0x20)).toBe(true);
    expect(isCloudPlaceholderAttributes(0x20)).toBe(false); // FILE_ATTRIBUTE_ARCHIVE only
    expect(isCloudPlaceholderAttributes(0)).toBe(false);
    expect(isCloudPlaceholderAttributes(null)).toBe(false);
  });

  it('reports 0 local bytes for cloud-only placeholders and logical bytes for local files', () => {
    const fakeReader = (p: string) =>
      p.endsWith('cloud-only.bin') ? FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS : 0x20;

    expect(isCloudPlaceholderPath('/tmp/cloud-only.bin', fakeReader)).toBe(true);
    expect(getLocalDiskBytes('/tmp/cloud-only.bin', 500 * 1024 * 1024, fakeReader)).toBe(0);
    expect(getLocalDiskBytes('/tmp/local.bin', 4096, fakeReader)).toBe(4096);
  });

  it('excludes cloud-only placeholders from scanTargets candidates and reports 0 local bytes inside folders', () => {
    const root = createTempDir('mevore-scan-cloud-');
    const fakeProfile = path.join(root, 'User');
    const dlDir = path.join(fakeProfile, 'Downloads');
    const subDir = path.join(dlDir, 'project-archive');
    fs.mkdirSync(subDir, { recursive: true });

    const standaloneCloudFile = path.join(dlDir, 'huge-cloud-video.mkv');
    const nestedCloudFile = path.join(subDir, 'cloud-backup.zip');
    const nestedLocalFile = path.join(subDir, 'local-notes.tmp');

    fs.writeFileSync(standaloneCloudFile, Buffer.alloc(64 * 1024));
    fs.writeFileSync(nestedCloudFile, Buffer.alloc(128 * 1024));
    fs.writeFileSync(nestedLocalFile, Buffer.alloc(2048));

    const openSpy = vi.spyOn(fs, 'openSync');
    const fakeReader = (p: string) => {
      if (p.endsWith('huge-cloud-video.mkv')) return FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;
      if (p.endsWith('cloud-backup.zip')) return FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN;
      return 0x20;
    };

    try {
      const result = scanTargets({
        targets: [
          {
            id: 'old-downloads',
            category: 'old_downloads',
            groupTitle: 'Old Downloads',
            paths: [dlDir],
            defaultLevel: 'balanced',
            scanChildren: true,
          },
        ],
        denylistOptions: { userProfile: fakeProfile, systemDrive: 'C:' },
        attributeReader: fakeReader,
        activityGuard: { runningProcesses: () => new Set() },
      });

      // Standalone cloud-only file must be excluded completely
      expect(result.candidates.find((c) => c.path === standaloneCloudFile)).toBeUndefined();

      // Folder containing a 128 KB cloud placeholder + 2 KB local file must report only 2048 local bytes
      const folderCandidate = result.candidates.find((c) => c.path === subDir);
      expect(folderCandidate).toBeDefined();
      expect(folderCandidate!.sizeBytes).toBe(2048);

      // Cloud-only placeholders must NEVER be opened via fs.openSync
      const openedPaths = openSpy.mock.calls.map((c) => String(c[0]));
      expect(openedPaths).not.toContain(standaloneCloudFile);
      expect(openedPaths).not.toContain(nestedCloudFile);
    } finally {
      openSpy.mockRestore();
    }
  });

  it('excludes cloud-only placeholders from culprit chains and totals', () => {
    const root = createTempDir('mevore-culprit-cloud-');
    const cloudDir = path.join(root, 'cloud-heavy');
    const localDir = path.join(root, 'local-real');
    fs.mkdirSync(cloudDir, { recursive: true });
    fs.mkdirSync(localDir, { recursive: true });

    const cloudFile = path.join(cloudDir, 'placeholder.iso');
    const localFile = path.join(localDir, 'cache.bin');
    fs.writeFileSync(cloudFile, Buffer.alloc(200 * 1024));
    fs.writeFileSync(localFile, Buffer.alloc(10 * 1024));

    const fakeReader = (p: string) =>
      p.endsWith('placeholder.iso') ? FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS : 0x20;

    const culprit = findCulprit(root, { attributeReader: fakeReader });
    expect(culprit.summary).not.toBeNull();
    expect(culprit.summary!.fullPath).toBe(localFile);
    expect(culprit.summary!.sizeBytes).toBe(10 * 1024);
    expect(culprit.chain.some((e) => e.path === cloudFile)).toBe(false);
  });
});
