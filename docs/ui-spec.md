# Mevore UI Specification (`docs/ui-spec.md`)

> Design system, layout hierarchy, interaction mechanics, typography, and light/dark token reference for the **Mevore** Windows 10/11 utility flyout.

---

## 1. Layout & Hierarchy (State by State)

### Window Form Factor & Density
- **Compact single-column utility flyout / popover**, NOT a multi-column admin dashboard with a permanent left sidebar.
- **Target frame width**: `396px–420px` (compact tray flyout mode) with fluid max-height (`640px–740px`) and smooth `min-height` transitions (`350ms`) when sheets or lists expand.
- **Vertical reading order**:
  1. **Window Chrome / Header**: Minimal native Windows 11 top bar (app mark + title + theme toggle + Settings gear + minimize/close controls).
  2. **Drive Hero & 60-Tick Storage Bar** (`padding: 14px 16px`): Drive label, hero available capacity (`24px`, semibold, `-0.3px` tracking), right-aligned reclaimable figure (`15px`, semibold, green), and a `60`-segment horizontal capacity bar (`18px` tall, `1.5px` radius per tick).
  3. **Live Telemetry Strip** (`padding: 10px 8px`): Three equal columns (`Memory`, `CPU`, `GPU`) separated by `1px` vertical hairlines (`alpha 0.10`), each housing a `64×64px` 60-tick radial arc gauge and a clickable `22px` pill label.
  4. **Primary State Surface**:
     - **Low-disk alert state**: Calm inline notification banner at the top of the card when drive free space is below the user's configured floor (e.g., `20 GB`), offering a one-click jump into review.
     - **Scanning state**: Subtle inline progress indicator in the verdict header while metadata is evaluated by the configured AI CLI (never blocks reading existing telemetry).
     - **Verdict Summary** (`padding: 14px 8px 10px`): Single conversational sentence with inline interactive chips (cleanup level pill + total reclaimable figure + top category chips) whose hover highlight extends `6px` horizontally without shifting text flow.
     - **Grouped Checklist** (`padding: 0 8px 8px`): Section header (`12px`, medium) with quiet right-aligned controls (re-scan / Ask AI icon button `22×20px` + level dropdown `20px` tall). Below it, compact category rows (`min-height: 38px`, `padding: 3px 8px`, `gap: 8px`, `radius: 14px`).
     - **Expanded Child Rows** (`min-height: 28px`, `padding-left: 33px`): Individual paths, ages, sizes, and lock pills (`Report only`, `DISM only`, `Admin`).
     - **Hover-Only Chrome**: Per-row info button (`ⓘ`, `16×16px`) stays hidden until row hover/focus, keeping the resting list calm and uncluttered; hovering/focusing `ⓘ` reveals a `260px` floating verdict card (`radius: 12px`) with one-line AI reason, confidence, and regeneratable flag.
  5. **Bottom Action Bar** (`height: 40px`, `padding: 0 10px`, `1px` top hairline):
     - Left: Quiet status & safety indicator (e.g., `Recycle Bin · Denylist active`) or transient inline toast after an action (`Freed X.X GB` + `22px` pill button to view journal).
     - Right: Primary CTA (`height: 28px`, `12px / 600`) with keyboard keycap hints (`18×18px`, `radius: 5px`, `10px`) + `Ctrl+K` actions trigger.

### Secondary Views & Bottom Sheets
- **Processes ("What Can I Quit")**: Activated by clicking any gauge label (`Memory`, `CPU`, `GPU`) or via `Ctrl+K`. Replaces the checklist with a segmented `Memory / CPU / GPU` tab bar (`height: 24px`, `radius: 14px`) and process rows (`20×20px` icon + name + hover `ⓘ` advisor reason + resource value + Force Quit action). Core OS processes are dimmed (`opacity: 0.5`) and non-interactive.
- **Installed Apps**: Accessible via `Ctrl+K` (`uninstall`) or header switcher. Lists apps with size and idle age; clicking opens an **Uninstall & Leftovers Preview Sheet** listing AppData and Registry leftovers before any action.
- **Confirm Sheet**: Rises from the bottom over a dimmed scrim (`radius: 18px 18px 0 0`). Lists every selected item with individual checkboxes, total size, Recycle Bin vs opt-in Permanent Delete indicator, and Dry-run banner when active.
- **Space Freed Result**: Replaces the confirm sheet with a calm confirmation view: large freed-GB figure, count of recycled/simulated items, and `Done` / `View Journal` actions.
- **Command Palette (`Ctrl+K`)**: Instant bottom sheet (`transition: none` on open, `32px` action rows, `40px` search input docked at the bottom separated by a `0.5px` hairline). Supports fuzzy filtering for `uninstall`, `force quit`, `scan`, cleanup levels, `dry-run`, `theme`, `settings`, and `DISM`.
- **Settings Sheet**: Houses AI Judge CLI selection (`Mock`, `Claude Code`, `Codex`, `Gemini CLI`), Dry-run default toggle, Recycle Bin vs opt-in Permanent Delete, low-disk threshold, Auto-mode opt-in (with explicit acknowledgement), and Light / Dark theme switch.

---

## 2. Extracted Numerical Design Tokens

### Reference Color Architecture (Alpha-Layered Foreground Greys)
Rather than unrelated flat grey hexes, all secondary ink, subtle fills, hairlines, and hover states derive from a single foreground RGB channel (`0 0 0` in Light, `255 255 255` in Dark) modulated by alpha:

| Role | Reference Light | Reference Dark | Mevore Windows 11 Adaptation (Original) |
|---|---|---|---|
| Foreground RGB base | `0 0 0` | `255 255 255` | `15 23 42` (Light) / `241 245 249` (Dark) |
| Secondary text | `alpha 0.60` | `alpha 0.60` | `alpha 0.62` |
| Hairlines & dividers | `alpha 0.10` | `alpha 0.10–0.12` | `alpha 0.10` (Light) / `alpha 0.12` (Dark) |
| Hover fill / quiet pill | `alpha 0.04–0.065` | `alpha 0.05–0.065` | `alpha 0.05` (hover), `alpha 0.10` (selected) |
| Unchecked checkbox fill | `alpha 0.10` (`0.16` hover) | `alpha 0.10` (`0.16` hover) | `alpha 0.12` (`0.18` hover) |
| Utility shell background | `#FFFFFF` (Light) | `#000000` (Dark) | Pure white / pure black canvas |
| Elevated surface / popover | `#FFFFFF` | `#2A2A2A` (`#333335` bubble) | `#FFFFFF` (Light) / `#242934` (Dark) |
| Primary accent | `#138AF2` | `#4FA3F8` | **Mevore Sapphire-Indigo**: `#1D4ED8` (Light) / `#60A5FA` (Dark) |
| Ready / Safe green | `#006B4F` / `#008A66` | `#59D499` | `#047857` (Light) / `#34D399` (Dark) |
| Green pill fill | `rgba(0,138,102,0.12)` | `rgba(89,212,153,0.15)` | `rgba(4,120,87,0.12)` / `rgba(52,211,153,0.15)` |
| Caution / Dry-run amber | `#8A5A00` / `#C75D07` | `#FFC531` / `#FF9217` | `#B45309` (Light) / `#FBBF24` (Dark) |
| Danger / Permanent red | `#B12424` | `#FF6363` | `#B91C1C` (Light) / `#F87171` (Dark) |
| Scrim backdrop | `rgba(0,0,0,0.12)` | `rgba(0,0,0,0.35)` | `rgba(15,23,42,0.16)` / `rgba(0,0,0,0.48)` |
| 5-stop gauge ramp | `#4FA3F8`, `#59D499`, `#FFC531`, `#FF9217`, `#FF6363` | same | `#3B82F6`, `#10B981`, `#F59E0B`, `#F97316`, `#EF4444` |

### Typography & Scale
- **Font stack (Windows 11 native for Mevore)**: `'Segoe UI Variable Text', 'Segoe UI Variable', 'Segoe UI', system-ui, sans-serif`; display numerals use `'Segoe UI Variable Display', 'Segoe UI Variable', sans-serif` with `font-variant-numeric: tabular-nums`.
- **Scale**:
  - Hero disk free figure: `24px`, weight `600`, letter-spacing `-0.3px`
  - Gauge numeric center: `17.9px` (`18px`), weight `600`, `%` unit `12px` weight `400`
  - Ready-to-free emphasis / Sheet heading: `15px`, weight `600`
  - Body / row title / verdict sentence / palette item: `13px`, line-height `1.25` (`17px` in summary)
  - Section headers / sizes / buttons / tooltips / toasts: `12px`, weight `500–600`
  - Row subtitles (item count + idle age): `11px`, `alpha 0.60`
  - Keyboard keycaps: `10px`, weight `500`, `min-width: 18px`, `height: 18px`, `radius: 5px`

### Spacing, Radii & Elevation
- **Container padding**: `14px 16px` (header), `10px 8px` (gauges), `0 8px 8px` (list scroll area), `0 10px` (footer bar).
- **Radii**: `18px` (outer utility shell & bottom sheet top corners), `14px` (rows, segmented tabs, inline chip hover halo), `12px` (floating info bubble & compact panels), `7px` (gauge label pill), `6px` (dropdown & toast button), `5px` (icon tile `20×20px` & keycaps), `4px` (checkbox `14×14px` & small icon tile `16×16px`), `1.5px` (storage bar ticks).
- **Multi-stop elevation shadow (Light)**: `0 1px 1px -1px rgba(0,0,0,.05), 0 4px 2px -3px rgba(0,0,0,.05), 0 8px 4px -6px rgba(0,0,0,.05), 0 12px 40px -12px rgba(0,0,0,.12), 0 24px 64px -24px rgba(0,0,0,.22)`.
- **Multi-stop elevation shadow (Dark)**: `0 0 0 1px rgba(255,255,255,.10), 0 1px 1px -1px rgba(0,0,0,.20), 0 12px 40px -12px rgba(0,0,0,.50), 0 24px 64px -24px rgba(0,0,0,.60)`.

---

## 3. Component Mechanics

1. **Verdict Header**: Inline summary sentence binding the active cleanup level, total selected reclaimable GB, and top category chips. Clicking the level chip cycles or opens the `Safe / Balanced / Aggressive` menu; clicking a category chip expands/highlights that group.
2. **Item Rows & Checkboxes**:
   - Group checkbox supports 3 states (`checked`, `unchecked`, `indeterminate/mixed` dash) with a `14×14px` rounded square (`radius: 4px`) and spring pop (`220ms`).
   - Clicking a group row expands/collapses its child items (`min-height: 28px`).
   - Locked items (Docker/WSL `Report only`, WinSxS `DISM only`, or AI-rejected) disable the checkbox and display a quiet lock badge with an explicit reason on hover.
3. **60-Tick Arc Gauges**:
   - `64×64px` SVG dial composed of `60` radial ticks (`stroke-width: 2.29px`) around a `270°` arc; lit ticks interpolate across the 5-stop ramp based on utilization, unlit ticks render at `alpha 0.14`.
   - Clicking a gauge's pill label opens the Processes view sorted by that metric (`Memory`, `CPU`, or `GPU`).
4. **Confirm Sheet & Toasts**:
   - Confirm sheet always requires explicit checkbox review before deletion and clearly differentiates **Dry-Run Preview** vs **Recycle Bin** vs **Permanent Delete (Opt-in)**.
   - Post-action inline toast replaces the left footer text for confirmation without obstructing the list.
5. **Command Palette (`Ctrl+K`)**:
   - Opens instantaneously (no slide lag), keyboard-navigable (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`), search input anchored at bottom, includes `uninstall <app>` and `force quit <process>` alongside scan/level/mode actions.

---

## 4. Interaction, Motion & Accessibility

- **Curves**:
  - Standard deceleration: `cubic-bezier(.2, .85, .25, 1)` (`--ease-out`)
  - Tactile checkbox/icon bounce: `cubic-bezier(.34, 1.56, .64, 1)` (`--spring`)
- **Durations**:
  - Hover background transitions: `120ms`
  - Hover info bubble appear: `160ms` (`--ease-out`)
  - Checkbox pop: `220ms` (`--spring`)
  - Scrim fade: `300ms`; bottom sheet slide: `350ms` (`--ease-out`); command palette open: `0ms` (instant)
  - Row removal collapse: `300ms–350ms`; stagger entrance: `28ms` per row index
- **Keyboard shortcuts**: `Ctrl+K` (Command Palette), `Ctrl+Backspace` (Review & Clean), `Escape` (close active sheet/popover), `ArrowUp/Down` + `Enter` (palette navigation).
- **Accessibility**: `:focus-visible` `2px solid var(--accent)` with `1px` offset; WCAG AA contrast verified in both Light and Dark; `@media (prefers-reduced-motion: reduce)` replaces transforms with `200ms` opacity fades and disables bounce/stagger.

---

## 5. Copy Tone (Style Only)

- **Calm, factual, and brief**: State what a cache is, why user data stays safe, and how the app rebuilds it—in one plain sentence.
- **No alarmism or filler**: Avoid exclamation marks, marketing hype, or technical jargon where plain nouns work.
- **Active verbs on controls**: `"Clean up"`, `"Scan"`, `"Force quit"`, `"Preview uninstall"`, `"View journal"`.
- **Transparent locks**: When an item is held back, explain the exact constraint plainly (e.g., *"Report-only virtual disk; compact manually"*, *"Requires Administrator via official DISM"*).

---

## 7. Restyle Update: Geist Typography & True-Black Dark Mode

### Offline Typography (Geist & Geist Mono, SIL OFL 1.1)
Bundled locally via the `geist` npm package (`Geist-Variable.woff2` and `GeistMono-Variable.woff2`, `font-weight: 100 900`, `font-display: swap`; zero CDN or external requests):
- `--font-sans: 'Geist', 'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif`
- `--font-display: 'Geist', 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif`
- `--font-mono: 'Geist Mono', 'Cascadia Code', Consolas, monospace`
- **Monospace numerals & technical metadata**: All sizes, byte counts, percentages, paths, ages, and culprits use `Geist Mono` with `font-variant-numeric: tabular-nums`. Large figures (`24px` free space, `30px` freed result, `16.5px` gauge center) use tight `-0.02em` to `-0.025em` tracking.

### True-Black Dark Mode & Restrained Light Mode Tokens
Built around terminal-grade restraint: flat canvas, `1px` hairlines instead of heavy cards or soft drop shadows, small `8×8px` category squares, slim dot-and-text status rows for dry-run and low-disk alerts, and semantic color only.

| Token | True-Black Dark | Contrast on `#000000` | Restrained Light | Contrast on `#FFFFFF` |
|---|---|---|---|---|
| Window canvas (`--shell-bg`) | `#000000` | — | `#FFFFFF` | — |
| Raised sheet (`--surface-raised`) | `#0A0A0A` | — | `#FAFAFA` | — |
| Overlay / bubble (`--surface-overlay`) | `#111111` | — | `#FFFFFF` | — |
| Hairline (`--hairline`) | `rgba(255,255,255,0.08)` | — | `rgba(17,17,17,0.09)` | — |
| Hover fill (`--hover-fill`) | `rgba(255,255,255,0.05)` | — | `rgba(17,17,17,0.045)` | — |
| Empty gauge/bar tick (`--tick-empty`) | `rgba(255,255,255,0.12)` | — | `rgba(17,17,17,0.12)` | — |
| Primary text (`--fg-primary`) | `#EDEDED` | `17.9:1` (AAA) | `#111111` | `18.8:1` (AAA) |
| Secondary text (`--fg-secondary`) | `rgba(255,255,255,0.58)` | `6.8:1` (AA+) | `rgba(17,17,17,0.60)` | `6.5:1` (AA+) |
| Safe / reclaimable (`--green`) | `#4ADE80` | `12.4:1` (AAA) | `#047857` | `5.5:1` (AA) |
| Unused / dry-run (`--amber`) | `#FBBF24` | `12.3:1` (AAA) | `#B45309` | `5.0:1` (AA) |
| Danger / low disk (`--red`) | `#F87171` | `7.5:1` (AAA) | `#B91C1C` | `6.4:1` (AA) |
| Solid primary CTA (`--accent-solid` + `#FFFFFF`) | `#2563EB` | `5.2:1` (AA) | `#1D4ED8` | `6.7:1` (AA) |

## 6. Notes
- Surface layering uses pure `#000000` / `#FFFFFF` canvases with `1px` hairlines (`rgba(255,255,255,0.08)` in Dark, `rgba(17,17,17,0.09)` in Light) and `#0A0A0A` / `#FAFAFA` barely-lifted sheets, avoiding heavy shadows and preserving crisp rendering across standard and HiDPI Windows displays.
