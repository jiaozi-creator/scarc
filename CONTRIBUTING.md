# Contributing to scarc

Thanks for your interest in **scarc**! Every coding agent leaves different trace formats, and contributions to adapters, noise filters, AST language providers, and eval benchmarks are very welcome.

## Development Setup

Requirements:
- **Node.js >= 22.5.0** (uses built-in `node:sqlite` — no native C++ toolchain needed)
- **pnpm >= 10**

```bash
git clone https://github.com/jiaozi-creator/scarc.git
cd scarc
pnpm install
pnpm typecheck
pnpm test
pnpm demo
```

## Monorepo Layout

| Package | Responsibility |
| --- | --- |
| `packages/core` | `ExperienceIR` schema, `node:sqlite` store, cross-platform path normalization, ANSI/CJK box renderer |
| `packages/adapters` | Session parsers for Claude Code, Codex, Cursor, Gemini CLI, and Git fix commits |
| `packages/extractor` | Deterministic error/correction state machine and harness-noise filters |
| `packages/compiler` | 0-token offline compiler, native `fetch` LLM distiller, Knowledge Conflict Radar |
| `packages/doctor` | TypeScript Compiler API AST symbol hashing, `package.json` dependency anchors, rename healing |
| `packages/emitters` | `agentskills.io` `SKILL.md` writer, `AGENTS.md`/`CLAUDE.md`/Cursor Rules sync, native stdio MCP server |
| `packages/eval` | Isolated `git worktree` counterfactual A/B runner, Markdown & SVG benchmark exporters |
| `packages/ui` | Zero-build local **scarc Studio** HTTP API + web console |
| `packages/cli` | CLI command dispatcher and end-to-end demo runner |

## Pull Request Checklist

1. Run `pnpm typecheck` with 0 errors.
2. Run `pnpm test` and add regression tests in `tests/` for any bug fix or new adapter.
3. Run `pnpm demo` to confirm the full 6-step pipeline passes cleanly.
4. Never commit real session traces, `.scarc/` databases, or API keys.
