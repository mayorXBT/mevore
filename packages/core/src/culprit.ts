import fs from 'node:fs';
import path from 'node:path';
import { classifyWindowsItem, isWholeUnit } from './classifyWindows.js';
import {
  isCloudPlaceholderPath,
  readWindowsFileAttributes,
  type FileAttributeReader,
} from './cloudPlaceholder.js';
import type { CulpritSummary, ScanCategory } from './types.js';

export interface CulpritEntry {
  path: string;
  sizeBytes: number;
  isDirectory: boolean;
}

export interface CulpritResult {
  /** Dominant chain from rootPath down to the culprit (empty when space is spread out). */
  chain: CulpritEntry[];
  /** Concise summary of the terminal culprit, or null when no single child holds > 50%. */
  summary: CulpritSummary | null;
  /** Top 3 direct children by size (useful when space is spread across many items). */
  top: CulpritEntry[];
}

export interface FindCulpritOptions {
  /** Dominance threshold (default 0.5, strictly > 50% of parent). */
  threshold?: number;
  maxDepth?: number;
  maxEntries?: number;
  category?: ScanCategory;
  nowMs?: number;
  attributeReader?: FileAttributeReader;
}

const DEFAULT_THRESHOLD = 0.5;
const DEFAULT_MAX_DEPTH = 12;
const DEFAULT_MAX_ENTRIES = 10_000;

/**
 * Pure-Node cross-platform culprit finder.
 * Walks a directory tree once, then follows the largest child downward while
 * it holds strictly more than `threshold` (default 50%) of its parent.
 * Stops at "whole" units (node_modules, build caches, VM/bundle containers),
 * and ends at a single dominating file when one file holds > 50% of the deepest folder.
 */
export function findCulprit(rootPath: string, options: FindCulpritOptions = {}): CulpritResult {
  const threshold = options.threshold ?? DEFAULT_THRESHOLD;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const nowMs = options.nowMs ?? Date.now();
  const attributeReader = options.attributeReader ?? readWindowsFileAttributes;

  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(rootPath);
  } catch {
    return { chain: [], summary: null, top: [] };
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    return { chain: [], summary: null, top: [] };
  }

  let visited = 0;
  const dirSizes = new Map<string, number>();
  const dirChildren = new Map<string, CulpritEntry[]>();

  function measure(dir: string, depth: number): number {
    if (visited >= maxEntries) return 0;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return 0;
    }

    let total = 0;
    const kids: CulpritEntry[] = [];

    for (const entry of entries) {
      if (visited >= maxEntries) break;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      visited += 1;

      if (entry.isDirectory()) {
        const subSize = depth < maxDepth ? measure(full, depth + 1) : 0;
        total += subSize;
        kids.push({ path: full, sizeBytes: subSize, isDirectory: true });
      } else if (entry.isFile()) {
        if (isCloudPlaceholderPath(full, attributeReader)) {
          continue;
        }
        try {
          const st = fs.lstatSync(full);
          total += st.size;
          kids.push({ path: full, sizeBytes: st.size, isDirectory: false });
        } catch {
          // vanished
        }
      }
    }

    kids.sort((a, b) => b.sizeBytes - a.sizeBytes);
    dirChildren.set(dir, kids);
    dirSizes.set(dir, total);
    return total;
  }

  const rootSize = measure(rootPath, 0);
  const top = (dirChildren.get(rootPath) ?? []).slice(0, 3);
  if (rootSize <= 0) {
    return { chain: [], summary: null, top };
  }

  const chain: CulpritEntry[] = [];
  let currentDir = rootPath;
  let currentSize = rootSize;

  for (let depth = 0; depth < maxDepth; depth++) {
    const kids = dirChildren.get(currentDir) ?? [];
    const biggestDir = kids.find((k) => k.isDirectory);
    if (!biggestDir || biggestDir.sizeBytes <= currentSize * threshold) {
      break;
    }
    chain.push(biggestDir);
    currentDir = biggestDir.path;
    currentSize = biggestDir.sizeBytes;
    if (isWholeUnit(biggestDir.path)) {
      break;
    }
  }

  // If the deepest node is not a whole unit, check if one single file dominates it (> 50%)
  const lastNode = chain[chain.length - 1];
  if (!lastNode || !isWholeUnit(lastNode.path)) {
    const kids = dirChildren.get(currentDir) ?? [];
    const biggestFile = kids.find((k) => !k.isDirectory);
    if (biggestFile && biggestFile.sizeBytes > currentSize * threshold) {
      chain.push(biggestFile);
    }
  }

  const terminal = chain[chain.length - 1];
  if (!terminal) {
    return { chain, summary: null, top };
  }

  let ageDays = 0;
  try {
    const st = fs.lstatSync(terminal.path);
    ageDays = Math.max(0, Math.floor((nowMs - st.mtimeMs) / (1000 * 60 * 60 * 24)));
  } catch {
    // ignore
  }

  const cls = classifyWindowsItem({
    path: terminal.path,
    category: options.category,
    isDirectory: terminal.isDirectory,
    ageDays,
  });

  const relativePath = path.relative(rootPath, terminal.path).replace(/\\/g, '/');
  const summary: CulpritSummary = {
    relativePath: terminal.isDirectory ? `${relativePath}/` : relativePath,
    fullPath: terminal.path,
    sizeBytes: terminal.sizeBytes,
    sharePercent: Math.round((terminal.sizeBytes / rootSize) * 100),
    isFile: !terminal.isDirectory,
    label: cls.label,
    reason: cls.reason,
  };

  return { chain, summary, top };
}
