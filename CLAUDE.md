# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

**Link Checker** is a Tauri v2 desktop app (Rust backend, React 19 + TypeScript 6 + Tailwind v4 frontend) with three jobs:

1. **Selector audits**: run a Check Template (selector, status, regex, attribute, accessibility or JavaScript checks) against a Target List of URLs.
2. **Link scans**: a BFS crawl that reports broken links.
3. **Accessibility audits**: WCAG / Section 508 / EN 301 549 checks, using a static Rust rule engine, or axe-core or IBM Equal Access in headless Chromium. Single URL scans check one page without an audit; they are saved as reports with `auditId` `"single-url"` and can be compared with each other.

The detailed docs live in `docs/`. Read the relevant one before making non-trivial changes:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the full command table, event channels, state management, routes, data model and on-disk layout. This is the most accurate reference.
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): setup, testing, release and troubleshooting. Parts of its CI and coverage sections are out of date (see "Gotchas" below).
- [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md), [docs/LINK_CHECKING.md](docs/LINK_CHECKING.md), [docs/FEATURES.md](docs/FEATURES.md): how each feature behaves.
- [docs/AUDIT.md](docs/AUDIT.md): the project audit. Code comments that cite `A-NN` (for example `A-08`, `A-75`) refer to findings in this file.
- `docs/plan.md`, `docs/a11y-plan.md`, `docs/checklist.md`: historical planning notes, not current behaviour.

## Commands

The package manager is **bun** (`bun@1.3.12`, lockfile `bun.lock`). Don't use npm or yarn.

```bash
bun install
bun tauri dev                 # full app with hot reload (starts Vite on :5173, strictPort)
bun run dev                   # frontend only; invoke() calls fail outside Tauri

bun run lint                  # ESLint
bun run typecheck             # tsc -b --noEmit
bun run format:check          # Prettier (bun run format to fix)
bun run test:run              # Vitest, single run
bunx vitest run src/__tests__/utils/csv.test.ts   # one file
bunx vitest run -t "pattern"                       # by test name
bun run test:coverage

cargo fmt --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml <name_filter>

bun tauri build               # production bundle → src-tauri/target/release/bundle/
```

The Rust crate needs `build/` to exist at compile time (`frontendDist`). Run `mkdir -p build` if `cargo check` complains on a clean checkout.

**CI** (`.github/workflows/ci.yml`) runs all of the above. Before calling a change done, check that it passes: lint, typecheck, `format:check`, `test:run`, `build`, `cargo fmt --check`, clippy with `-D warnings` on `--all-targets`, and `cargo test`. CI also runs `cargo audit` and checks that the versions in `package.json` and `src-tauri/Cargo.toml` match.

## Architecture in brief

```
React (src/)  ──invoke()──▶  #[tauri::command] (src-tauri/src/commands/*.rs)
   ▲                                │
   └──── app.emit("run:*", "linkcheck:*", "a11y:*") ◀── checker.rs / runs.rs / a11y_runner.rs / a11y_browser.rs
                                    │
                         AppState { Mutex<AppData>, Storage, Checker, A11yRunner }  (lib.rs)
                                    │
                         storage.rs → JSON files in app_data_dir
```

**Backend (`src-tauri/src/`)**
- `lib.rs`: defines `AppState`, sets up plugins, runs startup steps (migration, load, prune, window title) and registers every command in `generate_handler![]`.
- `models.rs`: all serde types that cross IPC or are written to disk.
- `storage.rs`: atomic JSON persistence. `data.json` holds config; there is one file per run, report and scan under `history/`, `a11y-history/` and `link-checks/`.
- `checker.rs`: the selector-audit engine (`reqwest` + `scraper`; `boa_engine` runs JS checks). Also holds the per-run `CancelRegistry`.
- `a11y.rs`: the static rule engine. `a11y_runner.rs` orchestrates it and allows one a11y job at a time. `a11y_browser.rs` runs axe-core or IBM Equal Access (`BrowserEngine`) through `chromiumoxide`.
- `commands/`: `target_lists`, `check_templates`, `audits`, `runs` (also contains the link crawler `check_links`), `a11y`, `files` (native dialogs), and `mod.rs` (`lock_data`, `mutate_data`).
- `assets/axe.min.js`, `assets/axe-extra-rules.js`, `assets/ace.js` (IBM Equal Access) and `assets/equal-access-run.js` are embedded with `include_str!`.

**Frontend (`src/`)**
- `lib/tauri.ts`: typed `invoke` wrappers. Components never call `invoke` directly.
- `types/index.ts`: TS mirrors of the Rust models.
- `hooks/`: providers, nested in `main.tsx` as `ThemeProvider > RunProvider > A11yRunProvider > StoreProvider > App`.
  - `StoreProvider` holds target lists, check templates and audits (not optimistic, except `patchCheckTemplate`, which is debounced and rolls back on failure).
  - `RunContext` holds selector-audit run state, and `A11yRunProvider` (`useA11yRun`) holds the accessibility scan state, so runs survive navigation.
  - A11y audits, reports and link scans are **not** in the store. Pages load them directly.
- `pages/`: one per route. Routes are declared in `App.tsx`.
- `components/`, `utils/` (a11y scoring and diffing, run diffing, CSV, URL resolution).
- Imports use the `@/` alias for `src/`.

## Conventions

- **Adding a command:** write a `#[tauri::command]` in `commands/<area>.rs`, register it in `lib.rs`'s `generate_handler!`, add a wrapper in `src/lib/tauri.ts`, and add or update types in `src/types/index.ts`. New plugin permissions go in `src-tauri/capabilities/default.json`.
- **Models:** use `#[serde(rename_all = "camelCase")]` and update the TS interfaces in the same change. Give every new field `#[serde(default)]` so old `data.json` and history files still load; history listings skip unparsable files silently. `AppData` itself is **not** camelCase-renamed, so its keys are snake_case on disk.
- **Mutating `data.json`:** go through `AppState::mutate_data(|d| …)`. It applies the change to a copy, saves, and commits in memory only after the save succeeds. Read with `lock_data()`, which is poison-tolerant. Don't mutate the locked data and save separately.
- **Errors:** commands return `Result<T, String>`. The frontend receives a rejected promise carrying the message.
- **Clearing optional fields on update:** Tauri treats JSON `null` the same as "missing / leave unchanged". The `update*` wrappers convert `null` to `""` (`clearNulls` in `lib/tauri.ts`), and the backend treats an empty string as "clear". Follow this pattern for any new clearable field.
- **Events:** every event payload carries its operation id (`runId`, `scanId` or `reportId`). Listeners must filter on it and call the unlisten function. A11y re-runs emit only `a11y:progress` and `a11y:result` with `rerun: true`; the command's return value is the terminal signal.
- **Filesystem:** the webview never picks paths. Use the `save_text_file` and `open_text_file` commands, which run native dialogs on the Rust side.
- **Style:** Prettier (no semicolons, single quotes, trailing commas, width 120). TS is `strict` with `verbatimModuleSyntax` (use `import type`) and `erasableSyntaxOnly` (no `enum`s or parameter properties). Unused args need a `_` prefix.
- **Tests:** frontend tests go in `src/__tests__/{components,hooks,lib,pages,utils}/` (jsdom, globals on). Mock Tauri modules with `vi.mock('@tauri-apps/api/core' | '/event', …)` and `vi.mock('@tauri-apps/plugin-opener', …)`; see the existing tests for patterns. Rust tests are inline `#[cfg(test)] mod tests`. `a11y_browser::tests::smoke_axe_scan_real_page` is `#[ignore]`d because it needs a real browser and network access; it scans with both browser engines.

## Gotchas

- **Version:** `tauri.conf.json` reads its version from `../package.json`, and the window title is set at runtime in `lib.rs`. When bumping, update `package.json` and `src-tauri/Cargo.toml` together (CI enforces this); `Cargo.lock` follows on the next build.
- **docs/DEVELOPMENT.md is partly stale.** CI now uses bun and runs `cargo test`, `fmt` and `format:check`. `@vitest/coverage-v8` is installed, and coverage thresholds are low baselines in `vitest.config.ts`. The window title is no longer hardcoded.
- **The axe-core and Equal Access engines need a Chromium-family browser.** It is found via `A11Y_CHROME_PATH`, then fixed macOS/Linux paths, then `which`. On Windows, `A11Y_CHROME_PATH` is effectively required. The static engine needs no browser.
- **Limits:** link crawl depth is capped at 5, with at most 500 URLs and 10 concurrent requests. Batch size is clamped to 1..=50, timeout to at least 1 s, and axe per-page timeout to at least 15 s. History retention is 90 days by default and is pruned at startup and after runs.
- `dist/` is stale and ignored; Vite builds into `build/`. `coverage/` and `download/` are also not source.
- App data lives at `~/Library/Application Support/com.alchietagudin.linkcheckerapp/` on macOS.
