import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { checkDenylist, type DenylistOptions } from './denylist.js';
import type { AppLeftover, InstalledApp } from './types.js';

function makeLeftoverId(kind: AppLeftover['kind'], location: string): string {
  return `leftover_${kind}_${crypto.createHash('sha1').update(`${kind}:${location.toLowerCase()}`).digest('hex').slice(0, 10)}`;
}

const PROTECTED_PUBLISHERS = [
  'microsoft corporation',
  'windows',
  'intel corporation',
  'nvidia corporation',
  'amd',
  'realtek',
];

export function isProtectedSystemApp(name: string, publisher: string): boolean {
  const lowerPub = publisher.toLowerCase();
  const lowerName = name.toLowerCase();
  if (PROTECTED_PUBLISHERS.some((p) => lowerPub.includes(p))) return true;
  if (lowerName.startsWith('microsoft ') || lowerName.includes('windows sdk') || lowerName.includes('visual c++')) {
    return true;
  }
  return false;
}

function getDirSizeShallow(dirPath: string): number {
  let total = 0;
  const stack = [dirPath];
  let count = 0;
  while (stack.length > 0 && count < 2000) {
    const curr = stack.pop()!;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(curr);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isFile()) {
      total += stat.size;
      count += 1;
    } else if (stat.isDirectory()) {
      try {
        for (const e of fs.readdirSync(curr, { withFileTypes: true })) {
          stack.push(path.join(curr, e.name));
        }
      } catch {
        // ignore permission errors
      }
    }
  }
  return total;
}

/**
 * Discovers preview-only leftover candidates in AppData / LocalAppData / HKCU\Software
 * for a given application name. Never includes denylisted paths.
 */
export function discoverAppLeftovers(
  appName: string,
  env: { appData: string; localAppData: string; denylistOptions?: DenylistOptions }
): AppLeftover[] {
  const leftovers: AppLeftover[] = [];
  const token = appName.trim().toLowerCase();
  if (token.length < 3) return leftovers;

  const roots: Array<{ kind: 'appdata' | 'localappdata'; dir: string }> = [
    { kind: 'appdata', dir: env.appData },
    { kind: 'localappdata', dir: env.localAppData },
  ];

  for (const root of roots) {
    if (!fs.existsSync(root.dir)) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.toLowerCase().includes(token)) {
        const full = path.join(root.dir, entry.name);
        const guard = checkDenylist(full, env.denylistOptions);
        if (!guard.allowed) continue;
        leftovers.push({
          id: makeLeftoverId(root.kind, full),
          kind: root.kind,
          location: full,
          sizeBytes: getDirSizeShallow(full),
          safePreviewNote: `AppData folder matching "${appName}" (preview before removing).`,
        });
      }
    }
  }

  // Preview registry key location (read-only informational preview)
  const regKey = `HKCU\\Software\\${appName}`;
  leftovers.push({
    id: makeLeftoverId('registry', regKey),
    kind: 'registry',
    location: regKey,
    sizeBytes: 0,
    safePreviewNote: 'User registry key preview (never deleted without explicit confirmation).',
  });

  return leftovers;
}

/**
 * Reads installed Windows applications from HKLM & HKCU Uninstall registry keys (read-only).
 */
export function listWindowsInstalledApps(
  env: { appData: string; localAppData: string }
): Promise<InstalledApp[]> {
  return new Promise((resolve) => {
    const psScript = `
$paths = @(
  'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*',
  'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
)
Get-ItemProperty $paths -ErrorAction SilentlyContinue |
  Where-Object { $_.DisplayName -and $_.UninstallString } |
  Select-Object -First 80 DisplayName, Publisher, DisplayVersion, InstallLocation, UninstallString, EstimatedSize, InstallDate |
  ConvertTo-Json -Compress
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          const seen = new Set<string>();
          const apps: InstalledApp[] = [];

          for (const row of rows) {
            const name = String(row.DisplayName || '').trim();
            if (!name || seen.has(name.toLowerCase())) continue;
            seen.add(name.toLowerCase());

            const publisher = String(row.Publisher || 'Unknown').trim();
            const installLocation = String(row.InstallLocation || '').trim();
            const estimatedKb = Number(row.EstimatedSize) || 0;

            let lastUsedIso: string | null = null;
            let daysSinceUsed: number | null = null;
            if (installLocation && fs.existsSync(installLocation)) {
              try {
                const st = fs.statSync(installLocation);
                lastUsedIso = st.atime.toISOString();
                daysSinceUsed = Math.max(0, Math.floor((Date.now() - st.atimeMs) / (1000 * 60 * 60 * 24)));
              } catch {
                // ignore
              }
            }

            apps.push({
              id: `app_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`,
              name,
              publisher,
              version: String(row.DisplayVersion || '').trim(),
              installLocation,
              uninstallString: String(row.UninstallString || '').trim(),
              estimatedSizeBytes: estimatedKb * 1024,
              lastUsedIso,
              daysSinceUsed,
              isProtectedSystemApp: isProtectedSystemApp(name, publisher),
              leftovers: discoverAppLeftovers(name, env),
            });
          }

          apps.sort((a, b) => b.estimatedSizeBytes - a.estimatedSizeBytes);
          resolve(apps);
        } catch {
          resolve([]);
        }
      }
    );
  });
}
