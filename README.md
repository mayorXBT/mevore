<div align="center">

# Mevore

**See what is filling C: on Windows, let your AI CLI judge what is safe, and clear it only after you confirm.**

[![CI](https://github.com/mayorXBT/mevore/actions/workflows/ci.yml/badge.svg)](https://github.com/mayorXBT/mevore/actions/workflows/ci.yml)
[![Sponsor](https://img.shields.io/badge/Sponsor-mayorXBT-ea4aaa?logo=githubsponsors)](https://github.com/sponsors/mayorXBT)
![Windows 10 / 11](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-lightgrey)
![Claude Code](docs/badges/agent-claude-code.svg)
![Codex CLI](docs/badges/agent-codex-cli.svg)
![Gemini CLI](docs/badges/agent-gemini-cli.svg)
![Grok CLI](docs/badges/agent-grok-cli.svg)
![Antigravity CLI](docs/badges/agent-antigravity-cli.svg)
![Custom CLI](docs/badges/agent-custom-cli.svg)

<img width="452" alt="Mevore light-mode isometric flyout showing the C: drive volume block, reclaimable space, and scanned cleanup zones" src="docs/screenshots/01_overview_light.png" />

<img width="452" alt="Mevore dark-mode isometric flyout showing the C: drive volume block, reclaimable space, and scanned cleanup zones" src="docs/screenshots/01_overview_dark.png" />

</div>

---

## Why

Windows will tell you C: is full. It will not tell you that a chunk of that is npm caches, stale `node_modules`, or other junk Disk Cleanup never looks at. AppData is a black hole.

Mevore is a small Windows 10/11 desktop app that does the looking, then waits for you:

- **Finds the usual suspects, plus the ones Disk Cleanup skips.** Temp files, Windows Update and Delivery Optimization caches, browser caches, GPU/game shader caches (NVIDIA, AMD, DirectX, Steam), package-manager caches (npm, pnpm, yarn, pip, uv, NuGet, Cargo, Gradle, Maven, Go, Winget, Chocolatey, Scoop), old Downloads, crash dumps, thumbnail caches, and old project build folders (`node_modules`, `.vs`, `target`, `dist`, and the like) across `C:` and secondary volumes.
- **Lets your AI CLI judge each item concurrently.** Pick Mock, Claude Code, Codex, Gemini, Grok, or Antigravity (`agy`) in Settings. Evaluations run with bounded concurrency, in-memory verdict caching, streamed progress, and optional batch-JSON mode. Metadata only: path, size, age, and category. Never file contents. If it is unsure, the answer is no.
- **Hands you a ticked checklist with recovery tools.** Items are grouped by category, with idle age, culprit lines, hover reasons, Reveal in File Explorer, and one-click Recycle Bin restore from the journal or toast. Switch Safe, Balanced, or Aggressive. Nothing is removed until you confirm.
- **Shows Memory, CPU, and GPU telemetry.** Click a meter to open processes sorted by usage, with a "safe to quit" hint. Force-quit is available for non-system processes.
- **Offloads files to an external drive safely.** Move selected items to a connected USB/external drive (`E:\Mevore-Archive\<date>\`) with chunked copy, per-file BLAKE3-256 verification, timestamp preservation (created/modified/accessed), long-path (`>260` chars) support, mid-file cancellation with staging cleanup, and a standalone `batch-manifest.json` on the external drive for one-click **Bring back** in the journal. After verified copy, originals are removed permanently by default (the archive is the backup); Recycle Bin for originals is opt-in only, and space freed on `C:` is reported only after originals are actually removed. BitLocker-locked, network, and read-only drives are excluded automatically.
- **Clears safely.** Dry-run is on by default. Deletes go to the Recycle Bin unless you opt in to permanent delete. A hard denylist in code cannot be overridden by the AI, OneDrive cloud-only placeholders are excluded and never opened, on-demand UAC runs only for confirmed admin items, and the main process will only delete or offload ids from the last scan after re-checking the activity guard.

## Install

There is no packaged installer yet. Releases are coming. For now, run it from source on Windows 10 or 11 with [Node.js 22](https://nodejs.org/):

```bash
git clone https://github.com/mayorXBT/mevore.git
cd mevore
npm ci
npm run build
npm run start --workspace=@mevore/desktop
```

That last command rebuilds the desktop app and opens the Electron window, with a tray icon.

`npm run dev` starts the Vite UI at `http://localhost:5173` for frontend work. That path uses a preview adapter with mock data. It does not scan or delete your disk.

## Running locally

**Prerequisites.** [Node.js 22](https://nodejs.org/). The Electron app runs on Windows 10 or 11.

**Install.** From the repository root:

```bash
npm ci
```

**Environment.** This repository has no `.env.example`. Nothing needs to be set before install, dev, build, or test.

**Dev.**

```bash
npm run dev
```

That starts the Vite UI at `http://localhost:5173` with a preview adapter and mock data. To rebuild and open the Electron window:

```bash
npm run start --workspace=@mevore/desktop
```

**Build and test.**

```bash
npm run build
npm run typecheck
npm test
```

## Usage

The app opens in **dry-run** mode, with a banner that says so. A scan runs automatically and is read-only. Tick what you want to clear, or change the cleanup level (the default is Balanced). Press **Clean up** or `Ctrl+Backspace`, then confirm on the sheet.

A tray icon appears on launch. It shows free space on C:, can trigger a read-only scan, and can reopen the window.

Open **Settings** for:

- **AI judge CLI:** Mock Agent (tests), Claude Code, Codex CLI, Gemini CLI, Grok CLI, or Antigravity CLI (`agy`). Metadata only.
- **Dry-run mode:** on by default. Simulated cleanups are still written to the local journal.
- **Permanent delete:** off by default. Recycle Bin is the default path.
- **Low-disk alert threshold:** the in-app banner when free space on C: drops below the floor you pick (15 / 20 / 40 / 60 GB).
- Light or dark theme.

`Ctrl+K` opens the command palette. Search for scan, cleanup level, installed apps, the deletion journal, dry-run, theme, settings, WinSxS cleanup via DISM, an uninstall leftovers preview, or force-quit.

Installed apps offers a guided two-stage uninstall: Stage 1 launches the app's own registered uninstaller (non-protected apps only), and Stage 2 lets you confirm AppData folder leftovers to the Recycle Bin and `HKCU\Software\*` registry keys (always exporting a timestamped `.reg` backup to `%LOCALAPPDATA%\Mevore\backups\` first).

For scripts and terminal workflows, `@mevore/core` also provides a strictly read-only headless CLI (`mevore --scan --plain` / `mevore --scan --json` / `--demo`). Opt-in weekly safe cleanup routines can be enabled in Settings for approved regeneratable caches only (Recycle Bin only, inactive in dry-run and demo mode).

Every deletion attempt is appended to a local JSONL journal at `%LOCALAPPDATA%\Mevore\logs\deletion-journal.jsonl`.

### Keys

| Key | Action |
| --- | --- |
| `Ctrl+K` | Open or close the command palette |
| `Ctrl+Backspace` | Open the confirm sheet for the selected items |
| `Esc` | Close the palette, settings, confirm sheet, or preview |
| `↑` `↓` / `Enter` | Move and run a command in the palette |

Clicking works too: checklist rows, gauges, cleanup levels, and the footer actions.

## How it decides

### Cleanup levels

Changing the level pre-checks items that match it. You can still tick or untick anything that is not locked.

| Level | Pre-checked |
| --- | --- |
| Safe | Temp files, Windows Update and Delivery Optimization caches, crash dumps, thumbnail caches, browser caches, package-manager caches |
| Balanced (default) | Everything in Safe, plus `Windows.old`, the Recycle Bin, and Downloads idle for 60+ days |
| Aggressive | Everything in Balanced, plus old project build outputs (`.vs`, `node_modules`, `target`, `dist`, `build`, `bin`, `obj`) under `source\repos`, `Projects`, or `dev`, idle for 30+ days |

Report-only items, DISM-only items, locked items, manual items (including Downloads files over 250 MB idle for 6+ months), and anything the AI rejected are never pre-checked.

### AI verdicts

The judge must return a single JSON object:

| Field | Type | Meaning |
| --- | --- | --- |
| `safe_to_delete` | boolean | Whether this item is safe to clear |
| `confidence` | number 0..1 | How sure the judge is |
| `reason` | one-line string | Shown on hover |
| `regeneratable` | boolean | Whether the item can be rebuilt |

If the output is missing, invalid, or confidence is below 0.5, Mevore defaults to **not safe**. The prompt contains metadata only.

### Culprit finder, labels, and `--demo` mode

- **Culprit finder**: Under large folders, Mevore follows the biggest child while it holds over 50% of its parent, stops at whole units (`node_modules`, `.next`, `.gradle`, VM disks), and prints `└ mostly in <path> · <size> · <pct>%`.
- **Verdict labels**: Items are tagged `junk` (regenerates automatically), `unused` (likely unneeded, your call), `system` (tool-managed, naming the official Windows command such as `DISM`, `docker system prune`, or `wsl --manage`), or `yours` (active personal files), with compact last-used ages (`today`, `7d`, `5mo`, `1y`).
- **Demo mode (`--demo`)**: Launch with `electron . --demo` (or `?demo=1` in Vite dev) for a synthetic Windows disk that reads and deletes nothing on disk—useful for screenshots, demos, and first-run trials.

## What it will and won't remove

- **Recycle Bin by default.** Permanent delete requires both the Settings opt-in and a confirm.
- **Dry-run first.** With dry-run on, nothing on disk is changed. The journal still records what would have happened.
- **Hard denylist, checked twice.** Once at scan time, then again immediately before delete, including symlink and junction targets. The AI cannot override it.
- **Trust boundary.** The UI may only send candidate ids. The Electron main process looks up each path from the last scan in its own memory, re-resolves it, and refuses unknown ids, forged paths, or a path whose target changed after the scan.
- **Activity guard.** Checked at scan time and again right before delete: running browsers lock their own caches (`Chrome`, `Edge`, `Firefox`), directories inside a Git repository with uncommitted, untracked, or unpushed work are refused, and locked files surface a quiet reason in the checklist instead of failing mid-delete.
- **WinSxS** is never file-deleted. The only path is official `DISM.exe /Online /Cleanup-Image /StartComponentCleanup`, and only with Administrator rights when dry-run is off.
- **Docker and WSL virtual disks** (`.vhdx`) are report-only. Mevore will not delete them.
- **Never removed:** drive roots; `Program Files` and `Program Files (x86)`; the Windows directory (except a narrow set of cache paths such as `Windows\Temp` and the Update download cache); `WinSxS` by direct delete; `Boot`, `Recovery`, `System Volume Information`, `PerfLogs`, and the Start Menu; Windows registry hives; the user profile root; personal folders (Documents, Desktop, Pictures, Photos, Videos, Music, OneDrive, Contacts, Favorites, Saved Games, Links); credential directories (`.ssh`, `.gnupg`, `.aws`, `.kube`, `.azure`); and secret files (`.env`, keys, `.pem`, `.pfx`, and similar).

The rules live in [`packages/core/src/denylist.ts`](packages/core/src/denylist.ts).

## Development

```bash
npm ci
npm test          # @mevore/core Vitest suite; fixture folders only
npm run typecheck
npm run build
npm run dev       # Vite UI preview (mock data, no real disk)
```

CI runs the full build, typecheck, and tests on `windows-latest`, and the core tests on `ubuntu-latest`. See [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

This is an npm workspaces monorepo. The engine in `packages/core` is UI-independent, so the shell can move to Tauri later without a rewrite.

```
packages/core/                UI-independent TypeScript engine
  src/
    types.ts                  shared scan, verdict, delete, app, and telemetry types
    denylist.ts               hard-coded protected paths, including symlink realpath checks
    scanner.ts                Windows scan targets and cleanup-level pre-checks
    agentBridge.ts            mock and CLI AI judge; metadata only; schema-checked JSON
    deleter.ts                Recycle Bin / permanent / dry-run delete, JSONL journal, DISM
    session.ts                main-process scan store; delete by id from the last scan only
    watcher.ts                free-space poller and low-disk alerts
    apps.ts                   installed-app list and leftover preview
    telemetry.ts              CPU / RAM / GPU gauges, process list, and force-quit
    index.ts                  package exports
  tests/                      Vitest; writes only to temp fixture folders
apps/desktop/                 thin Electron shell + React / Vite flyout
  electron/
    main.ts                   window, tray, IPC, scan session, low-disk notification
    preload.ts                context-isolated IPC bridge
  src/
    main.tsx                  React entry
    App.tsx                   flyout UI, views, confirm flow
    api.ts                    Electron bridge, plus a browser preview adapter
    styles.css                light and dark isometric (--iso-*) tokens
    components/
      CommandPalette.tsx      Ctrl+K actions
      ConfirmModal.tsx        cleanup & external-drive offload confirm sheet
      Gauge.tsx               Memory / CPU / GPU drafting telemetry bars
      IsometricArt.tsx        2:1 isometric SVG drive unit, category objects, and scenes
      SettingsSheet.tsx       AI CLI, dry-run, permanent delete, theme
      StorageBar.tsx          hero isometric drive volume card
```

## Sponsor

If Mevore saves you time or disk space, you can support development via [GitHub Sponsors](https://github.com/sponsors/mayorXBT).

## License

[MIT](LICENSE) © mayorXBT.
