#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { evaluateCandidatesWithAgent, MockAgent } from './agentBridge.js';
import { formatShortAge } from './classifyWindows.js';
import { createDemoDiskSnapshot, createDemoScanResult } from './demo.js';
import {
  buildDefaultWindowsTargets,
  getDefaultWindowsEnv,
  scanTargets,
} from './scanner.js';
import type { DiskSpaceSnapshot, ScanResult } from './types.js';
import { defaultDiskSpaceProvider } from './watcher.js';

export interface HeadlessCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function formatBytesCli(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatPlainReport(disk: DiskSpaceSnapshot | null, scan: ScanResult, demo: boolean): string {
  const lines: string[] = [
    `Mevore Read-Only Scan${demo ? ' (Demo)' : ''} — ${scan.scannedAtIso}`,
  ];
  if (disk) {
    lines.push(
      `Drive ${disk.drive}  ${formatBytesCli(disk.usedBytes)} used / ${formatBytesCli(disk.totalBytes)} total (${formatBytesCli(disk.freeBytes)} free)`
    );
  }
  lines.push(`Reclaimable: ${formatBytesCli(scan.totalReclaimableBytes)} across ${scan.candidates.length} items`);
  lines.push('');

  for (const c of scan.candidates) {
    const label = c.verdict?.label ? `[${c.verdict.label}]` : '[review]';
    const age = formatShortAge(c.ageDays);
    const lock = c.lockReason ? `  (locked: ${c.lockReason})` : '';
    lines.push(`${formatBytesCli(c.sizeBytes).padStart(8)}  ${label.padEnd(8)}  ${age.padStart(5)}  ${c.path}${lock}`);
    if (c.culprit) {
      lines.push(
        `          └ mostly in ${c.culprit.relativePath} · ${formatBytesCli(c.culprit.sizeBytes)} · ${c.culprit.sharePercent}%`
      );
    }
  }

  return lines.join('\n') + '\n';
}

const USAGE_TEXT = [
  'Mevore Headless CLI (read-only)',
  '',
  'Usage:',
  '  mevore --scan --plain [--demo]',
  '  mevore --scan --json  [--demo]',
  '',
  'Options:',
  '  --scan    Run a read-only storage scan (default action)',
  '  --plain   Human-readable text output (default)',
  '  --json    Machine-readable JSON output',
  '  --demo    Use synthetic demo data (zero disk I/O)',
  '  --help    Show this help text',
  '',
  'Note: Deletions are intentionally unavailable from the CLI; use the desktop GUI confirm sheet.',
].join('\n') + '\n';

/**
 * Read-only headless CLI entrypoint built directly on `@mevore/core`.
 * Never performs destructive actions.
 */
export async function runHeadlessCli(argv: string[]): Promise<HeadlessCliResult> {
  const flags = new Set(argv.map((a) => a.trim().toLowerCase()));

  if (flags.has('--delete') || flags.has('--clean') || flags.has('--remove') || flags.has('--rm')) {
    return {
      exitCode: 1,
      stdout: '',
      stderr:
        'Refused: the Mevore headless CLI is strictly read-only. Use the desktop GUI confirm sheet to delete items.\n',
    };
  }

  if (flags.has('--help') || flags.has('-h')) {
    return { exitCode: 0, stdout: USAGE_TEXT, stderr: '' };
  }

  const demo = flags.has('--demo');
  const jsonMode = flags.has('--json');

  let disk: DiskSpaceSnapshot | null = null;
  let scan: ScanResult;

  if (demo) {
    disk = createDemoDiskSnapshot();
    scan = createDemoScanResult();
  } else {
    const env = getDefaultWindowsEnv();
    try {
      disk = await defaultDiskSpaceProvider(`${env.systemDrive}\\`);
    } catch {
      disk = null;
    }
    const raw = scanTargets({
      targets: buildDefaultWindowsTargets(env),
      denylistOptions: { userProfile: env.userProfile, systemDrive: env.systemDrive },
    });
    const evaluated = await evaluateCandidatesWithAgent(raw.candidates, new MockAgent());
    scan = { ...raw, candidates: evaluated };
  }

  if (jsonMode) {
    return {
      exitCode: 0,
      stdout: JSON.stringify({ demo, disk, ...scan }, null, 2) + '\n',
      stderr: '',
    };
  }

  return {
    exitCode: 0,
    stdout: formatPlainReport(disk, scan, demo),
    stderr: '',
  };
}

// Run when invoked directly as a CLI binary
const isDirectMain =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isDirectMain) {
  void runHeadlessCli(process.argv.slice(2)).then((res) => {
    if (res.stdout) process.stdout.write(res.stdout);
    if (res.stderr) process.stderr.write(res.stderr);
    process.exitCode = res.exitCode;
  });
}
