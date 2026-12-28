# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

### Changed

- Update the pinned Pi SDK development and smoke-test dependencies `@earendil-works/pi-agent-core`, `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui` from 1.8.0 to 1.11.0 while preserving the public `*` peer dependency range (#123), and update the npm development dependency group `@types/node` from 26.6.11 to 26.6.12, `typebox` from 1.4.8 to 1.4.10 and `typescript` from 7.0.2 to 7.1.2 (#128). `extensions/index.ts` only calls `pi.registerTool` and `pi.registerCommand`, and the smoke test loads the actual package extension against a local deterministic OpenAI-compatible provider, so no smoke assertion changed; no runtime dependency was added. Bump `pi-qmd-adaptive-search` to 1.4.19 (2026-12-29).
- Bound the fallback `lead` and `highlights` reads to the same 20,000-character prefix that content scoring already uses. Scoring reads only the bytes its prefix can occupy, but the two presentation reads still called `fs.readFileSync` on the whole file, so every ranked result loaded a multi-megabyte note twice more — once for its `lead:` line and once for its highlight lines — and the highlight scan then stopped at `search.maxHighlightsPerResult` matches near the top anyway. `readLead` now takes the front matter or first paragraph from `readUtf8Prefix`, and `highlights` line-scans that prefix, so output is unchanged for every file the window covers while a `lead:` line or a matching line past it is no longer reported — the bound scoring has always had. `search.maxLeadChars` (300), `search.maxHighlightsPerResult` (2), `search.maxHighlightChars` (240), the code-point clamping, the `fileGlobs` / `excludeGlobs` filters, the walker, ranking, the result shape and the qmd path are unchanged, and no runtime dependency was added. Bump `pi-qmd-adaptive-search` to 1.4.15 (2026-12-05).
- Document the CLI flags `--help` and the README omitted: `qmd` now lists `[--dry-run|--plan] [--yes] [--force] [--path <dir>]` and `maintain` lists `[--targets <a,b>] [--dry-run|--plan] [--yes]`, matching the flags `COMMAND_FLAGS` already accepted. The README `## CLI` block mirrors the same two usage lines and explains that `--plan` is a preview that prints the plan and confirms nothing (unlike `--yes`), and records that the preview still creates the `.qmd-adaptive-search` scaffold on a directory that was never initialized, that `--force` applies to `qmd embed` only, and that `--path <dir>` applies to `qmd setup` only. No flag, default, or parsing behavior changed. The published package ships `README.md` and the CLI help text, so this documentation fix takes a patch release. Bump `pi-qmd-adaptive-search` to 1.4.14 (2026-12-04).
- Use the shared JSONL reader when reviewing pending suggestions.
- Pin Pi SDK development and smoke-test dependencies to 1.8.0 while preserving the public peer dependency range, and keep the smoke test free of the `PI_TELEMETRY=0` export that Pi SDK 1.7.0 made unread (install telemetry — `/api/report-install`, the `enableInstallTelemetry` setting and the `PI_TELEMETRY` environment variable — is still gone in 1.8.0). Pi SDK 1.8.0 turns `getShellConfig()` into an env-transport shell config for Git Bash and other `bash.exe` on Windows through the new `SHELL_COMMAND_ENV_VAR` export, adds the `pi.appendUsage()` extension API, and queues a second `prompt()` that reaches an idle session in the same tick instead of failing it; this package touches none of those surfaces — `extensions/index.ts` only calls `pi.registerTool` and `pi.registerCommand`, `src/` spawns `qmd` through `node:child_process` rather than `getShellConfig()`, and the smoke sends one prompt per Pi process — so no smoke assertion changed and `docs/verification/pi-sdk-smoke.json` is regenerated from an actual run against the new pins.
- Read only the scored prefix of each candidate file during fallback search instead of loading whole files. Content scoring was already bounded to 20,000 characters, so the bounded read returns identical scores while cutting bytes read on a large vault by about 4x.

### Added

- `npm run bench:fallback` measures the fallback walk-and-score hot path on a generated fixture.

### Fixed

- Reject value-taking CLI flags that are given no value. `parseArgs` used to store such a flag as boolean `true` (or silently consume the next flag as its value), so `search --query`, `feedback --selected`, `configure --preset`, `install-qmd --manager`, `qmd --path`, and `maintain --targets` reached their handlers with a non-string value or searched for the literal `true`. Value-taking flags are now derived from `COMMAND_FLAGS` minus `BOOLEAN_FLAGS`, and a missing value - whether `--flag` with no following token, `--flag` followed by another `--flag`, or the empty `--flag=` form - throws `--<flag> requires a value for "<command>"; see --help` (or `--<flag> requires a value; see --help` when no command was given), while `--flag=value` keeps working. Boolean flags and positional arguments are unchanged, and `runCli` surfaces the error as the existing non-zero exit with stderr output. New tests in `test/cli.test.ts` cover every value-taking flag plus the boolean/positional controls. Bump `pi-qmd-adaptive-search` to 1.4.18 (2026-12-14).
- Retry the failed qmd stage in `status`'s `qmdNextOperation` instead of skipping it. `nextQmdOperation` only checked whether `lastSetupJob` / `lastUpdateJob` / `lastEmbedJob` existed, while `finishBackgroundJob` writes failed jobs into those same fields, so a `qmd setup --yes` that exited non-zero was followed by a status recommending `update` with the reason `no confirmed qmd collection setup has been recorded` — advice that contradicted the failed setup the same status JSON already carried in `lastSetupJob` and `failedBackgroundJobs`. Each stage is now classified from its recorded job: `failed` returns that stage first, with a one-line reason naming the stage and repeating the job's `error` (or its `recoveryHint` when qmd printed nothing) clamped to 200 code points on a code-point boundary so a truncated reason never ends in a lone surrogate; `running` returns that stage and stops the walk, so no later stage is recommended while a job may still be in flight; `completed` and `skipped` count as recorded and advance to the next stage; and only a fully recorded `setup` → `update` → `embed` walk returns `null`. `install-qmd` still outranks every stage when qmd is unavailable, `finishBackgroundJob` still records failed jobs unchanged (status history needs them), and the recommended `command` stays a safe one — `qmd-adaptive-search qmd <stage> --dry-run`, or `qmd-adaptive-search status` for a running stage. New tests in `test/next-operation.test.ts` pin the six stage decisions plus the running, clamp and end-to-end `status` cases, and the README `qmd setup/update/embed safety` section documents the retry semantics. Bump `pi-qmd-adaptive-search` to 1.4.17 (2026-12-13).
- Refuse a `config.json` whose valid JSON is not an object instead of returning it as the loaded config. `loadConfig` already threw on invalid JSON (`readJson` only falls back on `ENOENT`), but `deepMerge(DEFAULT_CONFIG, patch)` returns a non-object patch as-is, so a `config.json` containing `[]`, `"text"`, `null` or `42` was silently returned instead of the merged settings. `loadConfig` now throws `qmd-adaptive-search config at <path> is not a JSON object; fix or remove the file` for any non-object parse, and an unparseable file is reported as `qmd-adaptive-search config at <path> is not valid JSON; fix or remove the file` with the parser's `SyntaxError` as its `cause` (the bare `Unexpected end of JSON input` named no file, so a config truncated by an editor or a bad merge was loud but not actionable). The corrupt file is never rewritten, and new tests pin both loud failures with the config path in the message, the byte-identical corrupt file, and the `autoInit: false` missing-config error naming the path. The README Troubleshooting section documents both errors and the repair (fix the file, or delete it and let the next command re-scaffold it). Bump `pi-qmd-adaptive-search` to 1.4.16 (2026-12-07).
- Reject a non-numeric or non-positive `--max` on the CLI instead of silently searching with a different count. `search` passed `Number(args.max)` straight to `adaptiveSearch`, so `search "x" --max abc` searched with `search.defaultMaxResults`, `--max 0` and `--max -3` were clamped up to `1`, and `--max 2.5` was truncated to `2`: four readings of one typo and no message telling the user the value was rejected. The CLI now validates the flag before any search runs, and a value that is not a positive integer exits non-zero with `--max must be a positive integer (got "abc"); see --help`. An absent `--max` still uses `search.defaultMaxResults`, and `adaptiveSearch`'s library-level clamp (so `--max 1000` still returns at most `search.hardMaxResults`, 30 by default) is unchanged. Bump `pi-qmd-adaptive-search` to 1.4.13 (2026-12-04).
- Clamp fallback search output text on code-point boundaries so `lead`, `highlights` and the `qmd search failed; fallback used` warning never carry a lone surrogate. All three were cut with a plain `slice(0, maxChars)`, so a CJK-supplementary or emoji character straddling the budget was cut in half; the cut now backs off one unit when it would fall between a high and a low surrogate, matching the rule already used by the compact `why:` summary. The `search.maxLeadChars` (300) and `search.maxHighlightChars` (240) budgets, the 240-character warning budget, the existing `trim()` behaviour, and the suffix-free shape of `lead`/`highlights` are unchanged. Bump `pi-qmd-adaptive-search` to 1.4.12 (2026-12-04).
- Stop boolean CLI flags from swallowing the next positional argument. `parseArgs` treated every flag as value-taking whenever a plain token followed, so `search --read-only "portable evidence"` failed with `query is required`, `maintain --yes learned-aliases learned-boosts` dropped the first target, and `configure --reset docs` fell back to the `mixed` preset. The documented boolean flags (`--read-only`, `--force`, `--reset`, `--approve`, `--yes`, `--dry-run`, `--plan`, `--help`) now stay boolean in both the space and `=` forms, leaving the following token positional; value-taking flags such as `--max 10` and `--max=10` are unchanged. Bump `pi-qmd-adaptive-search` to 1.4.11.
- Clamp the compact `why:` summary on code-point boundaries so `qmd_adaptive_search` never emits a lone surrogate. `summarizeWhy` joined the `why` entries and cut with `slice(0, maxLength - 1)`, so a reason containing an astral character (an emoji in a learned alias, a boosted path, or a matched query term) produced a broken character in the compact tool text whenever unit 119 was the high half of a surrogate pair; the cut now backs off one unit in that case. The 120-character budget, the `—` placeholder for an empty or whitespace-only summary, and the raw untruncated `compactSearchDetails(...).results[].why` entries are unchanged. Bump `pi-qmd-adaptive-search` to 1.4.10 (2026-12-03).
- Reject unknown and mistyped CLI flags instead of silently ignoring them. Each command validates its flags against the documented set (plus the aliases the code reads), and an unknown flag such as `search --readonly` or `qmd embed --dryrun` exits non-zero with a one-line `Unknown flag --<flag> for "<command>"; see --help` error before any state writes or operations run. `--flag=value` is now accepted alongside `--flag value` (`--max=10` equals `--max 10`), and CLI errors print a single message line instead of a stack trace. Bump `pi-qmd-adaptive-search` to 1.4.9.
- Skip malformed lines in `pending-suggestions.jsonl` instead of crashing `status`, `review`, and `maintain pending-suggestions`. `status` reports the dropped-line count as `pendingSuggestionsMalformed` plus a warning naming the file, the diagnosis backlog bucket mentions the skipped lines, and `review` returns the valid suggestions with a `malformedLineCount`. Bump `pi-qmd-adaptive-search` to 1.4.8.
- Adapt Pi extension command registrations to the SDK 1.1.0 `void` handler contract.

## [1.4.5] - 2026-11-02

### Fixed

- Read Pi SDK smoke-test versions from the exact development dependency pins.

## [1.4.1] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [1.4.0] - 2026-09-23

### Added

- Support opt-in external qmd collections through `collectionRoots` in project configuration (#54, #65), including snippets and collection-relative include/exclude globs. Local fallback remains project-only.

### Fixed

- Reject traversal and symlinks escaping configured collection roots.
- Resolve external result paths correctly across Windows volumes.

## [1.3.1] - 2026-08-22

### Changed

- Merge the 2026-08-22 managed OSS dependency and maintenance PR batch.

## [1.3.0] - 2026-08-09

### Added

- Add side-effect-free `search --read-only` for evidence compilers and CI callers.
- Read-only search consumes existing adaptive aliases and boosts without creating
  config, changing `.gitignore`, recording qmd jobs, or storing recent-search anchors.

### Changed

- Add Buy Me a Coffee sponsor button to README and native GitHub funding link via `.github/FUNDING.yml`.
- Add GitHub issue templates (bug report, feature request) and pull request template linked from CONTRIBUTING.md.

## [1.2.3] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.

## [1.2.2] - 2026-07-05

### Added

- Add CODE_OF_CONDUCT.md (Contributor Covenant v2.0) for OSS contributor standards.
- Add Dependabot configuration (`.github/dependabot.yml`) for automated npm and GitHub Actions dependency updates.

### Changed

- Update `@types/node` devDependency from `^25.9.1` to `^25.9.4`.

## [1.2.0] - 2026-06-22

### Added

- Maintainer cleanup workflow via `qmd-adaptive-search maintain` and `/qmd-a:maintain` / `/qmd-a:maintain-run` for resetting polluted local learned aliases, learned boosts, and stale pending suggestions without hand-editing files under `.qmd-adaptive-search/local/`.
- Explicit confirmation (`--yes` or interactive prompt) before destructive cleanup, plus dry-run plans and post-cleanup status counts aligned with diagnosis bucket vocabulary.
- Tests for cleanup behavior, confirmation boundaries, and shared-state safety.

### Changed

- Diagnosis recovery guidance now points maintainers to the maintenance workflow instead of manual JSON edits when learned state is polluted.

## [1.1.3] - 2026-06-19

### Changed

- README release docs now describe OIDC Trusted Publishing only; removed legacy token publish fallback instructions.

## [1.1.2] - 2026-06-17

### Added

- Ranking guardrails that ignore low-information learned alias keys, filter generic learned alias values, and soft-cap learned boosts so polluted local state cannot dominate unrelated searches.
- Regression tests for polluted learned state and informative learned alias success cases.
- Maintainer documentation for ranking guardrail behavior and tuning points in `src/ranking-guardrails.ts`.

## [1.1.1] - 2026-06-09

### Changed

- Release hygiene: complete `CHANGELOG.md` coverage for the safe-output slices (compact tool output, snippet-safe defaults, background job summary, and output contract docs) and align `[1.1.0]` release notes with `package.json`.

## [1.1.0] - 2026-06-08

### Added

- `/qmd-a:configure` now opens a Pi TUI preset picker for `docs`, `mixed`, `code`, and `privacy` when no argument is supplied.

### Changed

- README now presents `qmd-a:*` colon slash commands as the primary Pi UX and labels CLI flag forms as script/headless usage.

## [1.0.1] - 2026-06-06

### Added

- Maintainer-facing diagnosis pass (`diagnosis` field in `qmd_adaptive_status` output) that surfaces learned alias pollution, learned boost pollution, pending suggestion backlog, missing embeddings, and search history health in one summary.
- Recovery guidance for each diagnosis bucket, pointing maintainers to the next safe action.
- Search history diagnosis distinguishes current completed searches from stale failed/fallback history.
- Exported `diagnoseSearchQuality()` from the library API for programmatic access.

### Changed

- Document the safe search output contract: Pi tool path-first default, snippet omission, output caps, and `qmd_adaptive_status` for verbose background job details.

## [1.0.0] - 2026-06-04

### Breaking Changes

Removed deprecated Pi slash commands that were kept for one release after `0.3.0`. Use the `qmd-a:*` colon commands instead:

| Removed | Use instead |
| --- | --- |
| `/qmd-adaptive-init` | `/qmd-a:init` |
| `/qmd-adaptive-status` | `/qmd-a:status` |
| `/qmd-adaptive-review` | `/qmd-a:review` |
| `/qmd-adaptive-review approve` | `/qmd-a:approve` |
| `/qmd-adaptive-configure <preset>` | `/qmd-a:configure` |
| `/qmd-adaptive-install-qmd` | `/qmd-a:install` |
| `/qmd-adaptive-qmd-setup` | `/qmd-a:setup` |
| `/qmd-adaptive-qmd-setup --yes` | `/qmd-a:setup-run` |
| `/qmd-adaptive-qmd-update` | `/qmd-a:update` |
| `/qmd-adaptive-qmd-update --yes` | `/qmd-a:update-run` |
| `/qmd-adaptive-qmd-embed` | `/qmd-a:embed` |
| `/qmd-adaptive-qmd-embed --yes` | `/qmd-a:embed-run` |

CLI subcommands (`qmd-adaptive-search init`, `review --approve`, etc.) and the `.qmd-adaptive-search/` config directory are unchanged.

### Changed

- `adaptiveSearch` and `qmd_adaptive_search` return a compact `backgroundJobStatus` summary instead of verbose `backgroundJobs` arrays; full job objects and recovery hints remain available via `qmd_adaptive_status`.

## [0.3.2] - 2026-06-03

### Changed

- `qmd_adaptive_search` Pi tool now returns compact, path-first text by default instead of a pretty-printed JSON dump of the full search payload.
- Default Pi tool output omits per-result `lead` and `highlights` (snippet-safe path discovery mode).
- Tool `details` keeps lightweight `resultPaths` and per-result metadata for `qmd_search_feedback` without duplicating snippets or highlights.
- `maxResults` is hard-capped at `30` even when callers or config request more.

## [0.3.1] - 2026-06-02

### Fixed

- Added an explicit auto-release to publish workflow handoff so npm publishing runs after a version bump is merged to `main`.
- Bumped package metadata to publish a fresh npm version after the previously tagged `0.3.0` release did not reach npm.

## [0.3.0] - 2026-06-02

### Added

- Pi slash commands under the `qmd-a:*` namespace (`init`, `status`, `review`, `approve`, `configure`, `install`, `setup`, `setup-run`, `update`, `update-run`, `embed`, `embed-run`).
- Dedicated `/qmd-a:approve` command separate from `/qmd-a:review`.

### Changed

- Extension command registration moved to `src/extension-commands.ts` for testability.

### Deprecated

- Legacy `qmd-adaptive-*` hyphen commands remain registered for one release as compatibility aliases (including `approve` on `qmd-adaptive-review` and `--yes` on `qmd-adaptive-qmd-*`).

## [0.2.1] - 2026-06-02

### Changed
- Refresh README badges and sections to match the minimal docs policy.
- Document usage summary, package contents, security, and links.

## [0.2.0] - 2026-05-26

### Added
- qmd operation planning helper.
- qmd job state recording.
- Test coverage for qmd detection and fallback search.
- Feedback sharing guide documentation.
- Automated npm publishing CI workflow.
- Updated package publish workflow.

## [0.1.0] - 2026-05-21

### Added

- Initial CLI package scaffold.
- `search` command with qmd integration and fallback filename/content search.
- `feedback` command for local learned aliases and path boosts.
- `status` command for config, qmd, aliases, boosts, pending suggestions, and job state.
- `init` command for lightweight zero-config bootstrap.
- `configure` command with `docs`, `mixed`, `code`, and `privacy` presets.
- `review` command to inspect and promote pending suggestions into shared aliases/boosts.
- `install-qmd` helper command with explicit user confirmation.
- Node.js library API.
- TypeScript source/build pipeline.
- Pi package metadata and TypeScript extension entrypoint.
- Privacy-preserving local storage model.
- Node test coverage for search, feedback, and status.

### Notes

- MVP does not yet perform full qmd collection setup/update/embed orchestration.
- Background jobs are represented in status shape but not fully implemented.
