# Mevore UI Specification — Isometric System (`--iso-*`)

Mevore ships as a compact `452 × 740` Windows 10/11 tray flyout built around original 2:1 isometric illustrations, warm archival paper light surfaces, deep drafting slate dark surfaces, a single vermilion signal accent, and cool slate-teal shaded geometry.

---

## 1. Window & Layout

- **Flyout frame**: `452 × 740` default (`minWidth: 400`, `minHeight: 580`), frameless custom header with `-webkit-app-region: drag`, tray-minimize and hide-to-tray buttons.
- **Window background sync**: `main.ts` switches native `BrowserWindow` background color between `#F6F3EC` (light) and `#14171E` (dark) to prevent launch flash.
- **Primary views**:
  1. **Overview**: Isometric Drive Unit hero card, 3-column horizontal Memory / CPU / GPU drafting telemetry strip, `SCANNED ZONES` header with `Safe | Standard | Deep` preset toggle, flat isometric zone rows, and quick links (`Journal`, `Apps`, external drive badge).
  2. **Review**: Candidate checklist with `SAFE` / `CHECK` / `KEEP` verdict badges, confidence score, one-line AI reason, culprit line, last-used age, `Reveal` button, external drive selector, and dual actions (`Move to E:` / `Clean N`).
  3. **Cleaning / Transfer**: Animated 2:1 isometric conveyor-to-compactor scene (2.4s CSS loop, disabled under `prefers-reduced-motion`), live transfer progress bar, and mid-file `Cancel transfer` button for external-drive offloads.
  4. **Done**: Isometric check block, freed space figure (reported only after originals are removed), 3-metric summary grid, Recycle Bin notice when opt-in bin mode is used, and audit journal shortcut.
  5. **Empty & Error**: Dedicated 2:1 isometric vignettes (`EmptySlabSvg`, `ErrorBarrierSvg`) with clear recovery actions.
  6. **Journal / Apps / Processes**: Flat list views with one-click `Restore from Recycle Bin`, `Bring back` (external archive manifest restore), guided two-stage app uninstall, and process force-quit.

---

## 2. Design Tokens (`--iso-*`)

### Color Palette

| Token | Light | Dark | Purpose |
| --- | --- | --- | --- |
| `--iso-bg` | `#F6F3EC` | `#14171E` | Window canvas |
| `--iso-surface` | `#FDFBF7` | `#1B202A` | Primary panel & list container |
| `--iso-surface-alt` | `#EDE8DC` | `#232936` | Hover fill, segmented rail, recessed pills |
| `--iso-ink` | `#1A202C` | `#F2EFE9` | Primary headings & values |
| `--iso-ink-2` | `#4E5666` | `#AEB5C3` | Body copy & reasons |
| `--iso-ink-3` | `#6C7485` | `#838B9C` | Eyebrows, metadata, paths |
| `--iso-line` | `#D9D2C3` | `#2C3342` | 1px drafting borders & dividers |
| `--iso-stroke` | `#1A202C` | `#0B0D12` | Shared `1.5px` isometric SVG outline |
| `--iso-accent` | `#E0522D` | `#F06540` | Vermilion Signal — primary CTA, clutter stratum |
| `--iso-accent-top` | `#F26E4B` | `#FF8260` | Top lit face of accent geometry |
| `--iso-accent-right` | `#B53A1A` | `#BE4221` | Right shaded face of accent geometry |
| `--iso-face-top` | `#F3F6F8` | `#465368` | Top lit face of neutral isometric geometry |
| `--iso-face-left` | `#D4E0E7` | `#313C4E` | Left mid-tone face (top-left light source) |
| `--iso-face-right` | `#9BB1BF` | `#222938` | Right shaded face |
| `--iso-safe` / `-bg` | `#1F7A54` / `#E2F3EB` | `#4CC994` / `#173026` | `SAFE` verdict badge & drive LED |
| `--iso-check` / `-bg` | `#A85708` / `#FCEED6` | `#F2A84B` / `#332514` | `CHECK` badge & dry-run / warning notices |
| `--iso-keep` / `-bg` | `#555E70` / `#EAE6DC` | `#A5AEBF` / `#262C38` | `KEEP` badge & protected/report-only items |
| `--iso-error` / `-bg` | `#C2362B` / `#FBE6E4` | `#F26D60` / `#381D1B` | Low-disk alert & access-denied states |

### Typography

- **UI sans**: `'Inter', 'Geist', system-ui, -apple-system, sans-serif` (bundled offline `Geist-Variable.woff2` fallback).
- **Mono / numeric**: `'Geist Mono', Consolas, monospace` with `font-variant-numeric: tabular-nums` on all sizes, percentages, ages, and Windows paths.
- **Scale**:
  - Hero figure: `26px`, weight `700`, line-height `1.08`, tracking `-0.03em`
  - State title: `17px`, weight `700`, tracking `-0.02em`
  - Wordmark / modal title: `14px`, weight `700`
  - Row title: `12.5px`, weight `600`
  - Body / reason: `11.5px–12px`, weight `400`
  - Eyebrow / badge: `10px–10.5px`, weight `600–700`, uppercase, tracking `+0.04em` to `+0.05em`

### Radii & Motion

- **Radii**: `--iso-r-window: 14px`, `--iso-r-card: 10px`, `--iso-r-btn: 8px`, `--iso-r-pill: 6px`.
- **Isometric geometry**: True 2:1 projection, consistent top-left light source, shared `1.5px` stroke weight (`--iso-stroke`).
- **Motion**: Conveyor loop runs at `2.4s` (`isoBeltSlide`, `isoPressPulse`). All animations are disabled under `@media (prefers-reduced-motion: reduce)`.
