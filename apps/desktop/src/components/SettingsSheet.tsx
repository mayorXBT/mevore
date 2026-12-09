import React from 'react';
import { X } from 'lucide-react';
import type { AgentProviderId, VersionCheckResult } from '@mevore/core';

export interface SettingsSheetProps {
  open: boolean;
  agentProvider: AgentProviderId;
  onChangeAgent: (provider: AgentProviderId) => void;
  dryRun: boolean;
  onToggleDryRun: () => void;
  allowPermanentDelete: boolean;
  onTogglePermanent: () => void;
  thresholdGb: number;
  onChangeThreshold: (gb: number) => void;
  theme: 'light' | 'dark';
  onChangeTheme: (theme: 'light' | 'dark') => void;
  launchAtSignIn: boolean;
  onToggleLaunchAtSignIn: () => void;
  routineEnabled: boolean;
  onToggleRoutine: () => void;
  updateStatus: VersionCheckResult | null;
  onCheckUpdates: () => void;
  onClose: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  agentProvider,
  onChangeAgent,
  dryRun,
  onToggleDryRun,
  allowPermanentDelete,
  onTogglePermanent,
  thresholdGb,
  onChangeThreshold,
  theme,
  onChangeTheme,
  launchAtSignIn,
  onToggleLaunchAtSignIn,
  routineEnabled,
  onToggleRoutine,
  updateStatus,
  onCheckUpdates,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="iso-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Settings">
      <div className="iso-modal iso-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="iso-modal-head">
          <div>
            <div className="iso-eyebrow">PREFERENCES</div>
            <h2 className="iso-modal-title">Mevore Settings</h2>
          </div>
          <button type="button" className="iso-icon-btn" onClick={onClose} aria-label="Close settings">
            <X size={15} />
          </button>
        </div>

        <div className="iso-settings-body">
          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-agent-cli">
                AI judge CLI
              </label>
              <div className="iso-setting-sub">Metadata only (path, size, age, category). Never file contents.</div>
            </div>
            <select
              id="iso-agent-cli"
              className="iso-select iso-select-compact"
              value={agentProvider}
              onChange={(e) => onChangeAgent(e.target.value as AgentProviderId)}
            >
              <option value="mock">Mock Agent</option>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex CLI</option>
              <option value="gemini">Gemini CLI</option>
              <option value="grok">Grok CLI</option>
              <option value="antigravity">Antigravity (agy)</option>
            </select>
          </div>

          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-dryrun">
                Dry-run mode
              </label>
              <div className="iso-setting-sub">Preview and journal cleanups or offloads without modifying disk.</div>
            </div>
            <input id="iso-dryrun" type="checkbox" checked={dryRun} onChange={onToggleDryRun} />
          </div>

          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-perm">
                Allow permanent delete
              </label>
              <div className="iso-setting-sub">Off by default; Recycle Bin is used unless opted in here.</div>
            </div>
            <input
              id="iso-perm"
              type="checkbox"
              checked={allowPermanentDelete}
              onChange={onTogglePermanent}
            />
          </div>

          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-threshold">
                Low-disk alert floor
              </label>
              <div className="iso-setting-sub">Show warning when free space drops below this limit.</div>
            </div>
            <select
              id="iso-threshold"
              className="iso-select iso-select-compact"
              value={thresholdGb}
              onChange={(e) => onChangeThreshold(Number(e.target.value))}
            >
              <option value={15}>15 GB</option>
              <option value={20}>20 GB</option>
              <option value={40}>40 GB</option>
              <option value={60}>60 GB</option>
            </select>
          </div>

          <div className="iso-setting-row">
            <div>
              <span className="iso-setting-label">Appearance</span>
              <div className="iso-setting-sub">Warm archival paper or deep drafting slate.</div>
            </div>
            <div className="iso-seg-inline">
              <button
                type="button"
                className={`iso-seg-btn ${theme === 'light' ? 'iso-seg-active' : ''}`}
                onClick={() => onChangeTheme('light')}
              >
                Light
              </button>
              <button
                type="button"
                className={`iso-seg-btn ${theme === 'dark' ? 'iso-seg-active' : ''}`}
                onClick={() => onChangeTheme('dark')}
              >
                Dark
              </button>
            </div>
          </div>

          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-autostart">
                Launch at Windows sign-in
              </label>
              <div className="iso-setting-sub">Start quietly in the system tray.</div>
            </div>
            <input
              id="iso-autostart"
              type="checkbox"
              checked={launchAtSignIn}
              onChange={onToggleLaunchAtSignIn}
            />
          </div>

          <div className="iso-setting-row">
            <div>
              <label className="iso-setting-label" htmlFor="iso-routine">
                Weekly safe cache routine
              </label>
              <div className="iso-setting-sub">Recycle Bin only; inactive in dry-run or demo mode.</div>
            </div>
            <input id="iso-routine" type="checkbox" checked={routineEnabled} onChange={onToggleRoutine} />
          </div>

          <div className="iso-setting-row">
            <div>
              <span className="iso-setting-label">Version check (consent-only)</span>
              <div className="iso-setting-sub">
                {updateStatus ? updateStatus.message : 'No background update checks unless you click Check.'}
              </div>
            </div>
            <button type="button" className="iso-btn-ghost" onClick={onCheckUpdates}>
              Check
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
