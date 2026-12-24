# scarc (Scar Compiler)

[![CI](https://github.com/jiaozi-creator/scarc/actions/workflows/ci.yml/badge.svg)](https://github.com/jiaozi-creator/scarc/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](./LICENSE)
[![Node.js >= 22.5](https://img.shields.io/badge/node-%3E%3D22.5.0-38bdf8.svg)](https://nodejs.org/)
[![agentskills.io](https://img.shields.io/badge/standard-agentskills.io-a78bfa.svg)](https://agentskills.io)

[English](./README.md) | [简体中文](./README.zh-CN.md)

> **Compile coding agent mistakes into verified, self-healing `SKILL.md` packages.**  
> Stop rewriting prompts. Turn **Claude Code**, **Codex**, **Cursor**, **Gemini CLI**, and **Git fix commits** into battle-tested skills with **Knowledge Conflict Diff**, **TypeScript AST staleness detection**, **local Studio UI**, **native MCP server**, and **isolated `git worktree` A/B evals**.

<p align="center">
  <img src="./docs/assets/benchmark.svg" alt="scarc Counterfactual A/B Benchmark" width="680" />
</p>

---

## Why scarc?

Every day you correct your coding agent on the same codebase rules—package managers, SQL parameterization, framework quirks—and the moment you close the session, that hard-won lesson disappears. Hand-written rules files quickly contradict each other and silently rot as code evolves.

**scarc treats agent experience like source code:**

1. **Deterministic Signal Extraction (0 LLM tokens):** Filters out tool-harness glitches (`InputValidationError`), clipboard wrappers, slash commands, and temp files to isolate real `error_recovery`, `user_correction`, and `retry_thrashing` episodes.
2. **Structured `ExperienceIR` & Knowledge Conflict Radar:** Detects contradicting rules (e.g., migrating from `npm + axios` to `pnpm + native fetch`) and presents aligned red/green diffs for `supersede`, `merge`, or `keep_old`.
3. **Self-Healing AST & Dependency Anchors (`scarc doctor`):** Uses the real TypeScript Compiler API (`ts.createSourceFile`) and `package.json` manifests to flag renamed symbols or upgraded dependencies—and auto-heals them via `--fix --adopt-renames`.
4. **Counterfactual Worktree A/B Evals (`scarc eval`):** Benchmarks Baseline vs. `+ SKILL.md` inside isolated `git worktree` sandboxes with guaranteed cleanup, exporting Markdown tables and `benchmark.svg`.
5. **Cross-Agent Delivery:** Outputs standard `.agents/skills/<slug>/SKILL.md` packages, syncs `AGENTS.md` / `CLAUDE.md` / `.cursor/rules/scarc-index.mdc`, and serves live skills over **native stdio MCP**.

---

## 30-Second Quickstart

Requires **Node.js >= 22.5.0** (uses built-in `node:sqlite`, zero native C++ compilation).

```bash
git clone https://github.com/jiaozi-creator/scarc.git
cd scarc
pnpm install

# Verify types & run all 5 automated test suites
pnpm typecheck
pnpm test

# Run the 6-step end-to-end demo (conflict diff -> AST rename heal -> worktree A/B eval)
pnpm demo

# Open local scarc Studio on the demo workspace (http://127.0.0.1:4177)
pnpm ui:demo
```

---

## Using scarc on Your Own Repository

```bash
# 1. Initialize .scarc/config.json in your target repo
pnpm scarc init --repo /path/to/your-repo

# 2. Scan local Claude Code / Codex / Cursor / Gemini sessions + Git fix commits (0 tokens)
pnpm scan --repo /path/to/your-repo --git

# 3. Compile into .agents/skills/*/SKILL.md + AGENTS.md + CLAUDE.md + Cursor rules
pnpm compile --repo /path/to/your-repo --git

# Optional: enable LLM distillation (OpenAI-compatible / DeepSeek / Anthropic / Gemini)
OPENAI_API_KEY="sk-..." pnpm compile --repo /path/to/your-repo --git --llm

# 4. Inspect conflicts, verify AST anchors, and open Studio UI
pnpm diff --repo /path/to/your-repo
pnpm doctor --repo /path/to/your-repo --fix --adopt-renames
pnpm ui --repo /path/to/your-repo
```

---

## Connect to Cursor / Claude Code / Codex via MCP

scarc ships a **zero-dependency stdio MCP server** exposing `scarc_list_skills`, `scarc_get_skill`, `scarc_search_skills`, and `scarc_doctor_status`.

Add this to your MCP client configuration (`.cursor/mcp.json` or Claude Code MCP settings):

```json
{
  "mcpServers": {
    "scarc": {
      "command": "node",
      "args": [
        "--no-warnings=ExperimentalWarning",
        "--import",
        "tsx",
        "/abs/path/to/scarc/packages/cli/src/index.ts",
        "mcp",
        "--repo",
        "/abs/path/to/your-project"
      ]
    }
  }
}
```

---

## CLI Command Reference

| Command | Description |
| --- | --- |
| `pnpm scarc init --repo <dir>` | Initialize `.scarc/config.json` & `.agents/skills/` (or `pnpm setup --repo <dir>`) |
| `pnpm scan [--repo <dir>] [--all] [--git]` | Scan sessions in repo scope (or across all local projects with `--all`) |
| `pnpm compile [--repo <dir>] [--git] [--llm]` | Compile clean episodes into `SKILL.md`, detect conflicts, bind AST anchors |
| `pnpm diff [--repo <dir>]` | Display open red/green Knowledge Conflicts with CJK-aligned borders |
| `pnpm resolve <id> --action <mode>` | Resolve conflict (`supersede` \| `keep_old` \| `merge` \| `dismiss`) |
| `pnpm doctor [--fix] [--adopt-renames]` | Check TypeScript AST symbol hashes & `package.json` dependency anchors |
| `pnpm eval [--markdown] [--promote] [--fail-on-regression]` | Run isolated `git worktree` A/B eval & export `latest-report.md` + `benchmark.svg` |
| `pnpm mcp --repo <dir>` | Start native stdio MCP server |
| `pnpm ui [--repo <dir>] [--port 4177]` | Launch local **scarc Studio** web console |

---

## Architecture

```text
scarc/
├── bin/scarc.mjs           # CLI launcher (silences Node 22 SQLite experimental warning)
├── packages/
│   ├── core/               # ExperienceIR types, node:sqlite store, path & CJK width utils
│   ├── adapters/           # Claude Code, Codex, Cursor (SQLite), Gemini CLI, Git fix commits
│   ├── extractor/          # Deterministic scar state machine & noise filters
│   ├── compiler/           # Offline 0-token compiler, fetch LLM distiller, Knowledge Conflict Radar
│   ├── doctor/             # TypeScript AST symbol hasher, dependency anchors, rename healer
│   ├── emitters/           # agentskills.io SKILL.md, AGENTS.md/CLAUDE.md/Cursor sync, MCP server
│   ├── eval/               # git worktree counterfactual A/B runner + Markdown/SVG reports
│   ├── ui/                 # Zero-build local scarc Studio (HTTP API + 5-panel dark UI)
│   └── cli/                # CLI commands & 6-step end-to-end demo
└── tests/                  # 5 automated node:test suites (11+ test cases)
```

---

## Privacy & License

- **100% Local-First**: No session logs leave your machine unless you explicitly run `--llm`. See [SECURITY.md](./SECURITY.md).
- Released under the [MIT License](./LICENSE).
