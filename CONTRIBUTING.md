# Contributing to Mevore

Mevore removes files on Windows machines, so changes touching scanning, denylists, or deletion have a high safety bar, while new Windows classification patterns and culprit stop points are always welcome.

## Getting Started

```bash
npm install
npm test
npm run typecheck
npm run build
```

### Safe Local Trials (`--demo` and Dry-Run)
- **Zero-disk demo mode**: Run Mevore with `--demo` (e.g., `electron . --demo` inside `apps/desktop`, or `?demo=1` in the Vite dev server) to explore a synthetic Windows disk. `--demo` reads and deletes nothing on disk.
- **Dry-run mode**: Keep dry-run enabled while developing against real paths. All unit tests must run strictly on isolated temporary fixture directories—never real system paths.

## Good First Contributions

- **New Windows junk / unused / system patterns**: Add rules to [`packages/core/src/classifyWindows.ts`](packages/core/src/classifyWindows.ts) with a concise one-line reason explaining how the item regenerates or which official Windows tool manages it (for `system` items, always include `systemCommand`, e.g., `DISM`, `docker system prune`, `wsl --manage`). Prefer `unused` over `junk` when an item cannot be recreated automatically.
- **Culprit stop points**: Add Windows folder or bundle types that should be treated as a single unit to `isWholeUnit` in [`packages/core/src/classifyWindows.ts`](packages/core/src/classifyWindows.ts).
- **Suggest a pattern without code**: Open an issue using the **Junk pattern** template in `.github/ISSUE_TEMPLATE/junk_pattern.yml`.

## Non-Negotiable Safety Rules

1. **Hard denylist**: Never weaken `packages/core/src/denylist.ts`. System folders, `Program Files`, user personal folders (`Documents`, `Desktop`, `Pictures`/`Photos`), user profile root, registry hives, `.ssh`/`.gnupg`/`.env`, and symlink/junction escapes remain permanently blocked in code and cannot be overridden by AI.
2. **Recycle Bin by default**: Permanent deletion must remain strictly opt-in.
3. **Explicit confirmation**: Nothing is deleted without user confirmation via checkboxes.
4. **Tool-owned targets**: Docker/WSL `.vhdx` disks remain report-only; `WinSxS` is cleaned only via official `DISM`.
5. **Metadata-only AI**: Never send file contents to an AI CLI—only `{ path, sizeBytes, ageDays, category }`.

## Pull Requests

- Keep PRs scoped to one change and include fixture unit tests for new rules.
- Run `npm run typecheck`, `npm run build`, and `npm test` before pushing.
