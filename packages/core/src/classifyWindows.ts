import path from 'node:path';
import type { LastUsedKind, ScanCategory, VerdictLabel } from './types.js';

export interface WindowsClassification {
  label: VerdictLabel;
  reason: string;
  regeneratable: boolean;
  systemCommand?: string;
}

/**
 * Build cache directories treated as regeneratable junk and as "whole" stop points
 * for culprit discovery.
 */
export const WINDOWS_BUILD_CACHES = new Set([
  '.next',
  '.nuxt',
  '.turbo',
  '.parcel-cache',
  '.svelte-kit',
  '.angular',
  '.expo',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.gradle',
  '.dart_tool',
  '.vs',
]);

export const WINDOWS_BUILD_OUTPUTS = new Set([
  'target',
  'dist',
  'build',
  'out',
  'bin',
  'obj',
]);

export const WINDOWS_PYTHON_ENVS = new Set(['.venv', 'venv', 'env']);

export const WINDOWS_INSTALLER_EXTS = new Set(['.exe', '.msi', '.msix', '.iso', '.cab']);

export const WINDOWS_ARCHIVE_EXTS = new Set([
  '.zip',
  '.7z',
  '.rar',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
]);

const SCREEN_RECORDING_RE =
  /^(screen recording|screenshot|screen shot|recording|capture|obs|game bar)\b/i;

const WHOLE_BUNDLE_EXT_RE =
  /\.(app|framework|bundle|msix|appx|vhdx|vhd|vmdk|vdi|qcow2|vmwarevm|vbox|unitypackage|nupkg)$/i;

/**
 * Returns true for folders/containers that should be treated as a single unit
 * when following dominant space culprits (never drill into their internals).
 */
export function isWholeUnit(targetPath: string): boolean {
  const base = path.win32.basename(targetPath.replace(/\//g, '\\')).toLowerCase();
  if (base === 'node_modules') return true;
  if (WINDOWS_BUILD_CACHES.has(base)) return true;
  if (WINDOWS_PYTHON_ENVS.has(base)) return true;
  if (WHOLE_BUNDLE_EXT_RE.test(base)) return true;
  return false;
}

/**
 * Compact relative age string for UI columns: "today", "3d", "7mo", "2y".
 */
export function formatShortAge(ageDays: number): string {
  const days = Math.max(0, Math.floor(ageDays));
  if (days < 1) return 'today';
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.max(1, Math.floor(days / 30.4))}mo`;
  return `${Math.floor(days / 365)}y`;
}

function formatLongAge(ageDays: number): string {
  const days = Math.max(0, Math.floor(ageDays));
  if (days < 1) return 'today';
  if (days < 30) return `${days} ${days === 1 ? 'day' : 'days'}`;
  const months = Math.max(1, Math.floor(days / 30.4));
  if (months < 12) return `${months} ${months === 1 ? 'month' : 'months'}`;
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'}`;
}

export interface ClassifyInput {
  path: string;
  category?: ScanCategory;
  isDirectory?: boolean;
  ageDays: number;
  lastUsedKind?: LastUsedKind;
}

/**
 * Classifies a Windows filesystem item into one of four verdict labels
 * (`junk`, `unused`, `system`, `yours`) with a short one-line reason and,
 * for `system` items, the official Windows tool or command that manages it.
 */
export function classifyWindowsItem(input: ClassifyInput): WindowsClassification {
  const norm = input.path.replace(/\//g, '\\');
  const lowerPath = norm.toLowerCase();
  const base = path.win32.basename(norm);
  const lower = base.toLowerCase();
  const ext = path.win32.extname(lower);
  const ageDays = Math.max(0, Math.floor(input.ageDays));
  const verb = input.lastUsedKind === 'opened' ? 'not opened' : 'not touched';
  const staleSuffix = ageDays > 30 ? ` · ${verb} in ${formatLongAge(ageDays)}` : '';

  // 1. System / tool-managed items (name the exact Windows command or tool)
  if (input.category === 'winsxs' || lowerPath.includes('\\windows\\winsxs')) {
    return {
      label: 'system',
      reason: 'Windows component store · shrink safely with DISM',
      regeneratable: false,
      systemCommand: 'DISM /Online /Cleanup-Image /StartComponentCleanup',
    };
  }
  if (lowerPath.includes('\\docker\\') && (ext === '.vhdx' || lowerPath.includes('docker_data'))) {
    return {
      label: 'system',
      reason: 'Docker Desktop virtual disk · reclaim space with docker system prune',
      regeneratable: false,
      systemCommand: 'docker system prune -a',
    };
  }
  if (input.category === 'virtual_disks' || ext === '.vhdx' || ext === '.vhd') {
    return {
      label: 'system',
      reason: 'WSL / VM virtual disk · compact safely with wsl --manage',
      regeneratable: false,
      systemCommand: 'wsl --manage <distro> --set-sparse true',
    };
  }
  if (lower === 'hiberfil.sys') {
    return {
      label: 'system',
      reason: 'Windows hibernation file · disable with powercfg /h off',
      regeneratable: false,
      systemCommand: 'powercfg /h off',
    };
  }
  if (lower === 'pagefile.sys' || lower === 'swapfile.sys') {
    return {
      label: 'system',
      reason: 'Windows virtual memory file · managed automatically by Windows',
      regeneratable: false,
    };
  }
  if (lowerPath.includes('\\windows\\installer')) {
    return {
      label: 'system',
      reason: 'Windows MSI repair cache · read-only report; never delete directly',
      regeneratable: false,
    };
  }
  if (lowerPath.includes('shadowstorage') || lowerPath.includes('vssadmin')) {
    return {
      label: 'system',
      reason: 'Volume Shadow Copies & restore points · inspect via vssadmin',
      regeneratable: false,
      systemCommand: 'vssadmin list shadowstorage',
    };
  }
  if (input.category === 'system_telemetry' || lowerPath.includes('storage sense')) {
    return {
      label: 'system',
      reason: 'Windows storage telemetry · managed in Windows Settings > Storage',
      regeneratable: false,
    };
  }
  if (lowerPath.includes('\\.ollama\\models')) {
    return {
      label: 'system',
      reason: 'Local Ollama models · remove unused models with ollama rm',
      regeneratable: false,
      systemCommand: 'ollama rm <model>',
    };
  }

  // 2. Regeneratable junk
  if (input.category === 'recycle_bin') {
    return { label: 'junk', reason: 'Already in the Recycle Bin', regeneratable: false };
  }
  if (
    input.category === 'windows_update' ||
    lowerPath.includes('\\softwaredistribution\\download')
  ) {
    return {
      label: 'junk',
      reason: 'Windows Update cache · re-downloads automatically if needed',
      regeneratable: true,
    };
  }
  if (input.category === 'delivery_optimization') {
    return {
      label: 'junk',
      reason: 'Delivery Optimization peer cache · Windows rebuilds as needed',
      regeneratable: true,
    };
  }
  if (lower === 'node_modules') {
    return {
      label: 'junk',
      reason: `Rebuilds with npm / pnpm install${staleSuffix}`,
      regeneratable: true,
    };
  }
  if (WINDOWS_BUILD_CACHES.has(lower)) {
    return {
      label: 'junk',
      reason: `Build cache (${base}) · regenerates on next build${staleSuffix}`,
      regeneratable: true,
    };
  }
  if (
    input.category === 'shader_cache' ||
    lowerPath.includes('\\dxcache') ||
    lowerPath.includes('\\glcache') ||
    lowerPath.includes('\\d3dscache') ||
    lowerPath.includes('\\shadercache')
  ) {
    return {
      label: 'junk',
      reason: `GPU / game shader cache · rebuilds automatically on next launch${staleSuffix}`,
      regeneratable: true,
    };
  }
  if (
    input.category === 'temp' ||
    input.category === 'browser_cache' ||
    input.category === 'package_cache' ||
    input.category === 'thumbnails' ||
    input.category === 'crash_dumps'
  ) {
    return {
      label: 'junk',
      reason: `Regeneratable ${input.category.replace(/_/g, ' ')}${staleSuffix}`,
      regeneratable: true,
    };
  }

  // Installers (.msi, .msix, .iso, .cab anywhere; .exe in Downloads or Temp)
  const inDownloadsOrTemp =
    lowerPath.includes('\\downloads\\') || lowerPath.includes('\\temp\\');
  if (
    (WINDOWS_INSTALLER_EXTS.has(ext) && (ext !== '.exe' || inDownloadsOrTemp))
  ) {
    return {
      label: 'junk',
      reason: `Installer (${ext}) · not needed once installed${staleSuffix}`,
      regeneratable: false,
    };
  }

  // 3. Unused / user's call
  if (input.category === 'windows_old' || lower === 'windows.old') {
    return {
      label: 'unused',
      reason: 'Previous Windows installation · safe once system is stable',
      regeneratable: false,
    };
  }
  if (WINDOWS_PYTHON_ENVS.has(lower) && input.isDirectory !== false) {
    return {
      label: 'unused',
      reason: `Python virtual environment · recreate with pip / uv${staleSuffix}`,
      regeneratable: true,
    };
  }
  if (WINDOWS_BUILD_OUTPUTS.has(lower) && input.isDirectory !== false) {
    return {
      label: 'unused',
      reason: `Build output (${base}) · rebuilds from source${staleSuffix}`,
      regeneratable: true,
    };
  }
  if (WINDOWS_ARCHIVE_EXTS.has(ext) && lowerPath.includes('\\downloads\\')) {
    return {
      label: 'unused',
      reason: `Archive in Downloads${staleSuffix}`,
      regeneratable: false,
    };
  }
  if (SCREEN_RECORDING_RE.test(base) && ageDays >= 14) {
    return {
      label: 'unused',
      reason: `Screen recording from ${formatLongAge(ageDays)} ago`,
      regeneratable: false,
    };
  }
  if (ageDays >= 365) {
    return {
      label: 'unused',
      reason: `${verb} in ${formatLongAge(ageDays)}`,
      regeneratable: false,
    };
  }
  if (ageDays >= 180 && (lowerPath.includes('\\downloads\\') || input.category === 'old_downloads' || input.category === 'large_stale_files')) {
    return {
      label: 'unused',
      reason: `${verb} in ${formatLongAge(ageDays)}`,
      regeneratable: false,
    };
  }

  // 4. Default: user's active data
  return {
    label: 'yours',
    reason:
      ageDays === 0
        ? `${input.lastUsedKind === 'opened' ? 'Opened' : 'Changed'} today`
        : `${input.lastUsedKind === 'opened' ? 'Opened' : 'Changed'} ${formatLongAge(ageDays)} ago`,
    regeneratable: false,
  };
}
