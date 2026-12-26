# Changelog

All notable changes to **scarc** are documented in this file.

## [0.6.0] - Unreleased

- Introduce opt-in, model-backed paired experiments with a held-out Node check and usage logs.
- Match tool results by invocation ID, track concurrent failures and expose retry chains.
- Rank published guidance by query and path within an explicit UTF-8 budget.
- Compare TypeChecker contracts and inferred return types across project edits.
- Redesign Studio around the review queue, evidence, context selection and experiment summaries.

## [0.5.0] - Unreleased

- Compile drafts locally, inspect with review, approve or withdraw explicitly. Run sync when migrating.
- Require the original failed command to succeed after edits for error recovery.
- Replace synthetic token estimates and promotion with approved Node script replay.
- Summarize external matched Agent runs via results. No Agent performance claims are bundled.
- Package compiled JavaScript and Studio assets. Require Node 22.13+.

## [0.4.3] - 2026-12-24

### Added
- Complete GitHub open-source release kit: `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.env.example`, `.gitattributes`, issue/PR templates, bilingual READMEs, and embedded `docs/assets/benchmark.svg`.
- Cross-platform GitHub Actions CI matrix (`ubuntu-latest` + `windows-latest`, Node 22).
- Dedicated unit test suite for bilingual Git fix-commit mining (`tests/git-adapter.test.ts`).
- `pnpm setup` alias alongside `pnpm scarc init` to avoid colliding with pnpm's built-in `pnpm init`.

### Fixed
- Fixed `git log --grep` regex escaping in `packages/adapters/src/git.ts` so both English (`fix`/`bug`/`revert`/`hotfix`) and Chinese (`修复`/`解决`/`回滚`/`修正`) fix commits are mined reliably.
- Expanded Chinese developer correction patterns in the deterministic signal extractor.

## [0.4.2] - 2026-12-24

### Fixed
- Collapsed Windows JSON double slashes (`C://Users//...`) and blocked `.claude`/`.codex`/`.gemini`/`.cursor` internal paths.
- Stripped URLs (`https://...`) before file-path extraction so URLs are never sliced into fake drive paths (`s://github.com`).
- Filtered routine `File does not exist` read probes and serialized Cursor `Task` JSON payloads.
- Fixed `inferProjectName()` greedy matching on Windows absolute paths.

## [0.4.1] - 2026-12-24

### Added
- Native zero-dependency stdio **MCP Server** (`scarc mcp`) exposing `scarc_list_skills`, `scarc_get_skill`, `scarc_search_skills`, and `scarc_doctor_status`.
- Dark-mode SVG benchmark chart generator (`benchmark.svg`) and Studio inline Skill Editor (`PATCH /api/skills/:id`).
- `package.json` dependency version anchors in `scarc doctor`.

## [0.4.0] - 2026-12-23

### Added
- Initial Week 1–4 end-to-end architecture: multi-agent adapters (Claude Code, Codex, Cursor, Gemini CLI, Git), deterministic signal state machine, Knowledge Conflict Diff, TypeScript AST Doctor, local scarc Studio UI, and isolated `git worktree` counterfactual A/B evals.
