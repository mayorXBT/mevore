# Mevore — Direction F · Isometric

A self-contained `452 × 740` Windows tray-flyout redesign direction built around true 2:1 isometric illustrations, warm archival surfaces, deep drafting ink, one vermilion signal accent, and a cool slate-teal shaded-face tint.

- **Interactive showcase:** [mevore-direction-f-isometric.html](mevore-direction-f-isometric.html) (inline SVG + CSS, live light/dark toggle, all screens side by side)
- **Rendered PNGs (2× `452 × 740`):** `screenshots/` (`01_overview` through `06_error` in `_light.png` and `_dark.png`)

---

## Tokens (`--iso-*`)

### Colors
| Token | Light | Dark | Role |
|---|---|---|---|
| `--iso-bg` | `#F6F3EC` | `#14171E` | Window canvas |
| `--iso-surface` | `#FDFBF7` | `#1B202A` | Primary elevated panel / list container |
| `--iso-surface-alt` | `#EDE8DC` | `#232936` | Recessed tray, segmented rail, hover fill |
| `--iso-ink` | `#1A202C` | `#F2EFE9` | Primary text & headings |
| `--iso-ink-2` | `#4E5666` | `#AEB5C3` | Secondary descriptions & paths |
| `--iso-ink-3` | `#6C7485` | `#838B9C` | Metadata, eyebrows, confidence scores |
| `--iso-line` | `#D9D2C3` | `#2C3342` | 1px drafting dividers |
| `--iso-stroke` | `#1A202C` | `#0B0D12` | Shared `1.5px` isometric SVG outline |
| `--iso-accent` | `#E0522D` | `#F06540` | Vermilion Signal — primary CTA, active clutter slab |
| `--iso-accent-top` / `-right` | `#F26E4B` / `#B53A1A` | `#FF8260` / `#BE4221` | Top lit & right shaded faces of accent geometry |
| `--iso-face-top` / `-left` / `-right` | `#F3F6F8` / `#D4E0E7` / `#9BB1BF` | `#465368` / `#313C4E` / `#222938` | Cool slate-teal isometric faces (top-left light source) |
| `--iso-safe` / `-bg` | `#1F7A54` / `#E2F3EB` | `#4CC994` / `#173026` | Safe verdict badge |
| `--iso-check` / `-bg` | `#A85708` / `#FCEED6` | `#F2A84B` / `#332514` | Check verdict badge |
| `--iso-keep` / `-bg` | `#555E70` / `#EAE6DC` | `#A5AEBF` / `#262C38` | Keep verdict badge |
| `--iso-error` / `-bg` | `#C2362B` / `#FBE6E4` | `#F26D60` / `#381D1B` | Error / access-denied state |

### Typography (`Inter`)
- **Family:** `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` (tabular numerals on all sizes, counts, and confidence scores; monospace fallback for Windows paths)
- **Hero figure:** `28px / 1.08`, weight `700`, tracking `-0.03em`
- **Screen title / wordmark:** `14–15px / 1.3`, weight `700`, tracking `-0.02em`
- **Row / item title:** `13px / 1.45`, weight `600`
- **Body / reason:** `11.5–12.5px / 1.45`, weight `400`
- **Eyebrow / verdict badge:** `10.5–11px / 1.2`, weight `600`, uppercase, tracking `+0.04em` to `+0.05em`

### Radii & Shadows
- **Radii:** Window `--iso-r-window: 14px`, Card `--iso-r-card: 10px`, Button `--iso-r-btn: 8px`, Pill `--iso-r-pill: 6px`
- **Shadows:**
  - Light frame: `0 22px 48px -18px rgba(26, 32, 44, 0.22), 0 2px 6px rgba(26, 32, 44, 0.08)`
  - Dark frame: `0 26px 56px -16px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.04)`
  - Primary CTA: `0 1px 0 rgba(255, 255, 255, 0.22) inset, 0 2px 6px rgba(224, 82, 45, 0.28)`

---

## Rationale

Direction F turns Mevore from a generic system meter into a tactile Windows storage drafting bench. Instead of abstract rings or anonymous file lists, the drive itself appears as a cutaway 2:1 isometric storage block whose physical strata separate active system data, vermilion clutter, and dashed free headroom at a glance, while every cleanup category—nested `node_modules` crates, shelved package parcels, `Windows.old` archive drawers, fractured crash-dump tiles, fanned temp papers, and an open Recycle Bin—has its own recognizable physical metaphor. Pairing warm archival paper and deep slate-navy ink with a single vermilion signal accent and an understated conveyor-to-compactor cleaning loop makes safe, confirm-first cleanup feel legible, grounded, and unmistakably Mevore's own.

---

## Provenance Note

Every illustration, layout, token (`--iso-*`), class (`.iso-*`), animation, and line of copy in Direction F was drawn and written from scratch as hand-coded inline SVG and CSS specifically for Mevore. No external assets, kits, or third-party code were copied or sourced.
