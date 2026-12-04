import { execFile } from 'node:child_process';
import os from 'node:os';
import type { ProcessEntry, SystemTelemetry } from './types.js';

const PROTECTED_WINDOWS_PROCESSES = new Set([
  'system',
  'idle',
  'registry',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'svchost',
  'dwm',
  'explorer',
  'winlogon',
  'fontdrvhost',
  'memory compression',
  'audiodg',
  'searchhost',
  'startmenuexperiencehost',
  'securityhealthservice',
  'msmpeng',
]);

export function classifyProcessForQuit(proc: {
  pid: number;
  name: string;
  memoryMb: number;
  cpuPercent: number;
  gpuPercent: number;
}): ProcessEntry {
  const lower = proc.name.toLowerCase().replace(/\.exe$/, '');
  const isSystem = PROTECTED_WINDOWS_PROCESSES.has(lower) || proc.pid <= 4;

  if (isSystem) {
    return {
      ...proc,
      isSystem: true,
      safeToQuit: false,
      quitReason: 'Core Windows process; protected from quitting.',
    };
  }

  if (proc.memoryMb >= 400 && proc.cpuPercent < 5) {
    return {
      ...proc,
      isSystem: false,
      safeToQuit: true,
      quitReason: `Idle process holding ${Math.round(proc.memoryMb)} MB RAM; likely safe to quit if unused.`,
    };
  }

  if (proc.cpuPercent >= 35) {
    return {
      ...proc,
      isSystem: false,
      safeToQuit: true,
      quitReason: `High CPU usage (${Math.round(proc.cpuPercent)}%); check if a background job is stuck.`,
    };
  }

  return {
    ...proc,
    isSystem: false,
    safeToQuit: false,
    quitReason: 'Active user application; save your work before quitting.',
  };
}

/**
 * Collects live Windows CPU, Memory, GPU, and top processes with "what can I quit" annotations.
 */
export function collectWindowsTelemetry(): Promise<SystemTelemetry> {
  const totalMemBytes = os.totalmem();
  const freeMemBytes = os.freemem();
  const usedMemBytes = totalMemBytes - freeMemBytes;
  const memoryTotalGb = Math.round((totalMemBytes / 1024 ** 3) * 10) / 10;
  const memoryUsedGb = Math.round((usedMemBytes / 1024 ** 3) * 10) / 10;
  const memoryPercent = Math.round((usedMemBytes / totalMemBytes) * 100);

  return new Promise((resolve) => {
    const psScript = `
$cpu = (Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average).Average
if ($null -eq $cpu) { $cpu = 0 }
$gpu = 0
try {
  $gpuSamples = (Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -ErrorAction Stop).CounterSamples
  $gpu = [math]::Min(100, [math]::Round(($gpuSamples | Measure-Object -Property CookedValue -Sum).Sum))
} catch { $gpu = 0 }
$procs = Get-Process -ErrorAction SilentlyContinue |
  Sort-Object WorkingSet64 -Descending |
  Select-Object -First 12 Id, ProcessName, @{N='MemMb';E={[math]::Round($_.WorkingSet64 / 1MB, 1)}}, @{N='CpuSec';E={[math]::Round($_.CPU, 1)}}
[pscustomobject]@{ cpu = [math]::Round($cpu); gpu = $gpu; procs = $procs } | ConvertTo-Json -Compress
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, timeout: 8000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          resolve({
            cpuPercent: 0,
            memoryPercent,
            memoryUsedGb,
            memoryTotalGb,
            gpuPercent: 0,
            processes: [],
            checkedAtIso: new Date().toISOString(),
          });
          return;
        }
        try {
          const parsed = JSON.parse(stdout);
          const rawProcs = Array.isArray(parsed.procs) ? parsed.procs : parsed.procs ? [parsed.procs] : [];
          const processes: ProcessEntry[] = rawProcs.map((p: Record<string, unknown>) =>
            classifyProcessForQuit({
              pid: Number(p.Id) || 0,
              name: String(p.ProcessName || 'unknown'),
              memoryMb: Number(p.MemMb) || 0,
              cpuPercent: Math.min(100, Math.round((Number(p.CpuSec) || 0) % 100)),
              gpuPercent: 0,
            })
          );

          resolve({
            cpuPercent: Math.max(0, Math.min(100, Number(parsed.cpu) || 0)),
            memoryPercent,
            memoryUsedGb,
            memoryTotalGb,
            gpuPercent: Math.max(0, Math.min(100, Number(parsed.gpu) || 0)),
            processes,
            checkedAtIso: new Date().toISOString(),
          });
        } catch {
          resolve({
            cpuPercent: 0,
            memoryPercent,
            memoryUsedGb,
            memoryTotalGb,
            gpuPercent: 0,
            processes: [],
            checkedAtIso: new Date().toISOString(),
          });
        }
      }
    );
  });
}

/**
 * Terminates a non-system process by PID (refuses protected Windows processes).
 */
export function terminateUserProcess(pid: number, processName: string): Promise<{ ok: boolean; reason: string }> {
  const classified = classifyProcessForQuit({
    pid,
    name: processName,
    memoryMb: 0,
    cpuPercent: 0,
    gpuPercent: 0,
  });
  if (classified.isSystem) {
    return Promise.resolve({
      ok: false,
      reason: `Refused to terminate protected Windows process "${processName}" (PID ${pid}).`,
    });
  }

  return new Promise((resolve) => {
    execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, (err) => {
      if (err) {
        resolve({ ok: false, reason: err.message });
        return;
      }
      resolve({ ok: true, reason: `Terminated ${processName} (PID ${pid}).` });
    });
  });
}
