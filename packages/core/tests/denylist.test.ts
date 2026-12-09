import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkDenylist } from '../src/denylist.js';

const TEST_USER_PROFILE = ['C:', 'Users', 'Alice'].join('\\');

const TEST_ENV = {
  systemDrive: 'C:',
  userProfile: TEST_USER_PROFILE,
  skipRealpath: true,
};

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('hard denylist', () => {
  it('blocks Windows system roots, WinSxS, Program Files, drive roots, and registry hives', () => {
    const blocked = [
      'C:\\',
      'D:\\',
      'C:\\Windows',
      'C:\\Windows\\System32',
      'C:\\Windows\\System32\\cmd.exe',
      'C:\\Windows\\SysWOW64\\kernel32.dll',
      'C:\\Windows\\WinSxS\\amd64_pkg',
      'C:\\Program Files\\MyApp',
      'C:\\Program Files (x86)\\OldApp',
      `${TEST_USER_PROFILE}\\NTUSER.DAT`,
      'C:\\Windows\\System32\\config\\SYSTEM',
      'C:\\Temp\\backup.hiv',
    ];

    for (const p of blocked) {
      const res = checkDenylist(p, TEST_ENV);
      expect(res.allowed, `expected ${p} to be blocked`).toBe(false);
    }
  });

  it('blocks user profile root, Documents, Desktop, Pictures/Photos, and credential files', () => {
    const blocked = [
      TEST_USER_PROFILE,
      `${TEST_USER_PROFILE}\\Documents\\tax-2026.pdf`,
      `${TEST_USER_PROFILE}\\Desktop\\notes.txt`,
      `${TEST_USER_PROFILE}\\Pictures\\vacation.jpg`,
      `${TEST_USER_PROFILE}\\Photos\\family.png`,
      `${TEST_USER_PROFILE}\\OneDrive\\work.docx`,
      `${TEST_USER_PROFILE}\\.ssh\\id_ed25519`,
      `${TEST_USER_PROFILE}\\Projects\\app\\.env`,
      `${TEST_USER_PROFILE}\\Projects\\app\\.env.production`,
      `${TEST_USER_PROFILE}\\certs\\server.pem`,
    ];

    for (const p of blocked) {
      const res = checkDenylist(p, TEST_ENV);
      expect(res.allowed, `expected ${p} to be blocked`).toBe(false);
    }
  });

  it('allows explicit Windows cache sub-paths and safe temp/package cache paths', () => {
    const allowed = [
      'C:\\Windows\\Temp\\installer-123.tmp',
      'C:\\Windows\\SoftwareDistribution\\Download\\abc',
      'C:\\Windows\\Minidump\\crash.dmp',
      `${TEST_USER_PROFILE}\\AppData\\Local\\Temp\\build.log`,
      `${TEST_USER_PROFILE}\\AppData\\Local\\npm-cache\\_cacache`,
      `${TEST_USER_PROFILE}\\Projects\\legacy\\node_modules`,
    ];

    for (const p of allowed) {
      const res = checkDenylist(p, TEST_ENV);
      expect(res.allowed, `expected ${p} to be allowed, got: ${res.reason}`).toBe(true);
    }
  });

  it('blocks symlinks/junctions that escape into a protected folder', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mevore-deny-test-'));
    tempDirs.push(root);

    const fakeProfile = path.join(root, 'FakeUser');
    const fakeDocs = path.join(fakeProfile, 'Documents');
    const fakeTemp = path.join(fakeProfile, 'AppData', 'Local', 'Temp');
    fs.mkdirSync(fakeDocs, { recursive: true });
    fs.mkdirSync(fakeTemp, { recursive: true });
    fs.writeFileSync(path.join(fakeDocs, 'secret.txt'), 'keep me');

    const escapeLink = path.join(fakeTemp, 'tricky-link');
    fs.symlinkSync(fakeDocs, escapeLink, process.platform === 'win32' ? 'junction' : 'dir');

    const res = checkDenylist(escapeLink, {
      systemDrive: 'C:',
      userProfile: fakeProfile,
      skipRealpath: false,
    });
    expect(res.allowed).toBe(false);
    expect(res.reason).toContain('Symlink/junction resolves to protected path');
  });
});
