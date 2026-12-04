import fs from 'node:fs';
import path from 'node:path';

export interface DenylistCheckResult {
  allowed: boolean;
  reason?: string;
  canonicalPath: string;
}

export interface DenylistOptions {
  userProfile?: string;
  systemDrive?: string;
  /** Skip realpath filesystem resolution (useful for pure path unit tests). */
  skipRealpath?: boolean;
}

function normalizeWinPath(input: string): string {
  const resolved = path.win32.resolve(input.replace(/\//g, '\\'));
  // Strip trailing backslash except for drive roots like C:\
  if (resolved.length > 3 && resolved.endsWith('\\')) {
    return resolved.slice(0, -1).toLowerCase();
  }
  return resolved.toLowerCase();
}

function isSameOrChild(target: string, parent: string): boolean {
  if (target === parent) return true;
  const prefix = parent.endsWith('\\') ? parent : `${parent}\\`;
  return target.startsWith(prefix);
}

const REGISTRY_HIVE_FILENAMES = new Set([
  'ntuser.dat',
  'usrclass.dat',
  'sam',
  'security',
  'software',
  'system',
  'default',
  'bcd',
  'components',
]);

const CREDENTIAL_SEGMENT_NAMES = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.azure',
]);

const CREDENTIAL_FILENAMES = new Set([
  '.env',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'credentials',
  'credentials.json',
]);

function checkNormalizedPath(norm: string, opts: DenylistOptions): string | null {
  const drive = (opts.systemDrive || process.env.SystemDrive || 'C:').replace(/\\+$/, '').toLowerCase();
  const userProfile = normalizeWinPath(
    opts.userProfile || process.env.USERPROFILE || `${drive}\\Users\\DefaultUser`
  );

  // 1. Drive roots (e.g. C:\, D:\)
  if (/^[a-z]:\\?$/.test(norm)) {
    return 'Drive root is permanently protected.';
  }

  // 2. Registry hive files anywhere on disk
  const baseName = path.win32.basename(norm);
  if (
    REGISTRY_HIVE_FILENAMES.has(baseName) ||
    baseName.endsWith('.hiv') ||
    baseName.endsWith('.regtrans-ms') ||
    baseName.endsWith('.blf') ||
    isSameOrChild(norm, `${drive}\\windows\\system32\\config`)
  ) {
    return 'Windows registry hive paths are permanently protected.';
  }

  // 3. Program Files (64-bit & 32-bit)
  if (
    isSameOrChild(norm, `${drive}\\program files`) ||
    isSameOrChild(norm, `${drive}\\program files (x86)`)
  ) {
    return 'Program Files directories are permanently protected.';
  }

  // 4. Windows system folders (with explicit narrow allowlist for known Windows cache sub-paths)
  const windowsRoot = `${drive}\\windows`;
  const allowedWindowsCaches = [
    `${windowsRoot}\\temp`,
    `${windowsRoot}\\softwaredistribution\\download`,
    `${windowsRoot}\\serviceprofiles\\networkservice\\appdata\\local\\microsoft\\windows\\deliveryoptimization\\cache`,
    `${windowsRoot}\\minidump`,
    `${windowsRoot}\\memory.dmp`,
  ];

  if (norm === windowsRoot) {
    return 'Windows root directory is permanently protected.';
  }

  if (isSameOrChild(norm, windowsRoot)) {
    // WinSxS is explicitly blocked from direct file deletion (must use official DISM only)
    if (isSameOrChild(norm, `${windowsRoot}\\winsxs`)) {
      return 'WinSxS cannot be deleted directly; use official DISM component cleanup only.';
    }
    const isAllowedSubCache = allowedWindowsCaches.some((allowed) => isSameOrChild(norm, allowed));
    if (!isAllowedSubCache) {
      return 'Windows system folders are permanently protected.';
    }
  }

  // 5. Boot / Recovery / System Volume Information
  const protectedRootFolders = [
    `${drive}\\boot`,
    `${drive}\\recovery`,
    `${drive}\\system volume information`,
    `${drive}\\perflogs`,
    `${drive}\\programdata\\microsoft\\windows\\start menu`,
  ];
  for (const folder of protectedRootFolders) {
    if (isSameOrChild(norm, folder)) {
      return `System folder (${folder}) is permanently protected.`;
    }
  }

  // 6. User profile root itself & personal user folders (Documents, Desktop, Photos/Pictures, etc.)
  if (norm === userProfile) {
    return 'User profile root is permanently protected.';
  }

  const protectedUserFolders = [
    'documents',
    'desktop',
    'pictures',
    'photos',
    'videos',
    'music',
    'onedrive',
    'contacts',
    'favorites',
    'saved games',
    'links',
  ];
  for (const folder of protectedUserFolders) {
    if (isSameOrChild(norm, `${userProfile}\\${folder}`)) {
      return `User personal folder (${folder}) is permanently protected.`;
    }
  }

  // 7. Credentials, SSH keys, .env files anywhere
  const segments = norm.split('\\').filter(Boolean);
  for (const seg of segments) {
    if (CREDENTIAL_SEGMENT_NAMES.has(seg)) {
      return `Credential directory (${seg}) is permanently protected.`;
    }
  }
  if (
    CREDENTIAL_FILENAMES.has(baseName) ||
    baseName.startsWith('.env.') ||
    baseName.endsWith('.pem') ||
    baseName.endsWith('.key') ||
    baseName.endsWith('.pfx') ||
    baseName.endsWith('.p12')
  ) {
    return `Credential or secret file (${baseName}) is permanently protected.`;
  }

  return null;
}

/**
 * Hard-coded safety denylist. Cannot be overridden by AI or user config.
 * Checks both the lexical path and (when present on disk) the resolved symlink/junction realpath.
 */
export function checkDenylist(targetPath: string, opts: DenylistOptions = {}): DenylistCheckResult {
  if (!targetPath || !targetPath.trim()) {
    return { allowed: false, reason: 'Empty path is not allowed.', canonicalPath: '' };
  }

  const normalized = normalizeWinPath(targetPath);
  const lexicalViolation = checkNormalizedPath(normalized, opts);
  if (lexicalViolation) {
    return { allowed: false, reason: lexicalViolation, canonicalPath: normalized };
  }

  if (!opts.skipRealpath) {
    try {
      const real = fs.realpathSync(targetPath);
      const normalizedReal = normalizeWinPath(real);
      const realViolation = checkNormalizedPath(normalizedReal, opts);
      if (realViolation) {
        return {
          allowed: false,
          reason: `Symlink/junction resolves to protected path: ${realViolation}`,
          canonicalPath: normalizedReal,
        };
      }
      return { allowed: true, canonicalPath: normalizedReal };
    } catch {
      // Path may not exist yet or be virtual (e.g. DISM entry); lexical check already passed
    }
  }

  return { allowed: true, canonicalPath: normalized };
}
