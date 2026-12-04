import React from 'react';
import type { AgentProviderId } from '@mevore/core';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  agentProvider: AgentProviderId;
  onChangeAgent: (provider: AgentProviderId) => void;
  dryRun: boolean;
  onToggleDryRun: () => void;
  allowPermanentDelete: boolean;
  onTogglePermanent: () => void;
  theme: 'light' | 'dark';
  onChangeTheme: (theme: 'light' | 'dark') => void;
  lowDiskThresholdGb: number;
  onChangeThreshold: (gb: number) => void;
  autoMode: boolean;
  onToggleAutoMode: () => void;
  launchAtSignIn?: boolean;
  onToggleLaunchAtSignIn?: () => void;
  updateStatus?: string | null;
  onCheckUpdates?: () => void;
}

export const SettingsSheet: React.FC<SettingsSheetProps> = ({
  open,
  onClose,
  agentProvider,
  onChangeAgent,
  dryRun,
  onToggleDryRun,
  allowPermanentDelete,
  onTogglePermanent,
  theme,
  onChangeTheme,
  lowDiskThresholdGb,
  onChangeThreshold,
  autoMode,
  onToggleAutoMode,
  launchAtSignIn = false,
  onToggleLaunchAtSignIn,
  updateStatus,
  onCheckUpdates,
}) => {
  if (!open) return null;

  return (
    <>
      <div className="mv-scrim" onClick={onClose} aria-hidden="true" />
      <div className="mv-sheet" role="dialog" aria-modal="true" aria-label="Settings">
        <div className="mv-sheet-head">
          <b>Settings</b>
          <button type="button" className="mv-btn-ghost" onClick={onClose}>
            Done
          </button>
        </div>
        <div className="mv-sheet-body">
          <div className="mv-setting">
            <div>
              <label htmlFor="mv-agent-cli">AI judge CLI</label>
              <small>Metadata only (path, size, age, category). Never sends file contents.</small>
            </div>
            <select
              id="mv-agent-cli"
              value={agentProvider}
              onChange={(e) => onChangeAgent(e.target.value as AgentProviderId)}
            >
              <option value="mock">Mock Agent (Tests)</option>
              <option value="claude">Claude Code</option>
              <option value="codex">Codex CLI</option>
              <option value="gemini">Gemini CLI</option>
            </select>
          </div>

          <div className="mv-setting">
            <div>
              <label htmlFor="mv-dryrun">Dry-run mode</label>
              <small>Simulate cleanups and log to journal without touching disk.</small>
            </div>
            <input id="mv-dryrun" type="checkbox" checked={dryRun} onChange={onToggleDryRun} />
          </div>

          <div className="mv-setting">
            <div>
              <label htmlFor="mv-perm">Permanent delete (opt-in)</label>
              <small>Bypass the Windows Recycle Bin. Off by default.</small>
            </div>
            <input
              id="mv-perm"
              type="checkbox"
              checked={allowPermanentDelete}
              onChange={onTogglePermanent}
            />
          </div>

          <div className="mv-setting">
            <div>
              <label htmlFor="mv-threshold">Low-disk alert threshold</label>
              <small>Notify and suggest cleanup when free space drops below this floor.</small>
            </div>
            <select
              id="mv-threshold"
              value={lowDiskThresholdGb}
              onChange={(e) => onChangeThreshold(Number(e.target.value))}
            >
              <option value={15}>15 GB</option>
              <option value={20}>20 GB</option>
              <option value={40}>40 GB</option>
              <option value={60}>60 GB</option>
            </select>
          </div>

          <div className="mv-setting">
            <div>
              <label htmlFor="mv-auto">Scheduled weekly cleanup (opt-in)</label>
              <small>
                Weekly Recycle Bin cleanup for approved safe caches only (inactive in dry-run and demo mode).
              </small>
            </div>
            <input id="mv-auto" type="checkbox" checked={autoMode} onChange={onToggleAutoMode} />
          </div>

          <div className="mv-setting">
            <div>
              <label htmlFor="mv-theme">Appearance</label>
              <small>Switch between Windows 11 Light and Dark surfaces.</small>
            </div>
            <select
              id="mv-theme"
              value={theme}
              onChange={(e) => onChangeTheme(e.target.value as 'light' | 'dark')}
            >
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>

          {onToggleLaunchAtSignIn && (
            <div className="mv-setting">
              <div>
                <label htmlFor="mv-startup">Launch at sign-in</label>
                <small>Start Mevore in the system tray when you sign in to Windows.</small>
              </div>
              <input
                id="mv-startup"
                type="checkbox"
                checked={launchAtSignIn}
                onChange={onToggleLaunchAtSignIn}
              />
            </div>
          )}

          {onCheckUpdates && (
            <div className="mv-setting">
              <div>
                <label>Updates</label>
                <small>{updateStatus || 'Consent-only version check. Never auto-downloads binaries.'}</small>
              </div>
              <button type="button" className="mv-btn-ghost" onClick={onCheckUpdates}>
                Check now
              </button>
            </div>
          )}
        </div>
      </div>
    </>
  );
};
