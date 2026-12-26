# Community Launch Kit (Show HN / Reddit / X / 中文社区)

Ready-to-use launch copy for **scarc v0.5.0**. Update the real repository benchmark numbers once you run `npx scarc eval --llm` on your target codebase.

---

## 1. Hacker News (Show HN)

**Title:** `Show HN: scarc – Compile coding agent mistakes into self-healing SKILL.md packages`

**Body:**
> I got tired of correcting Claude Code, Cursor, and Codex on the exact same codebase rules every week, only to watch hand-written `AGENTS.md` / `SKILL.md` files silently contradict each other and rot after every refactor.
>
> So I built **scarc** (Scar Compiler) — a local-first TypeScript/Node 22 tool that treats coding agent experience like compiled code:
>
> 1. **Zero-token signal extraction (`npx scarc scan --git --pr`)**: Parses local Claude Code, Codex, Cursor, Gemini CLI logs, Git fix commits, and GitHub PR review comments through a deterministic state machine that drops harness glitches (`InputValidationError`, temp files, slash commands) and isolates real error-recovery & correction episodes.
> 2. **SQLite FTS5 + Knowledge Conflict Diff**: Deduplicates paraphrased rules and flags contradictions (e.g., migrating `npm + axios` -> `pnpm + native fetch`) with red/green diffs.
> 3. **Multi-language AST & Dependency Doctor (`npx scarc doctor --fix --adopt-renames`)**: Anchors rules to real symbols (TypeScript Compiler API + Python/Java/Go/Rust parsers) and manifests (`package.json`, `requirements.txt`, `go.mod`, `pom.xml`, `Cargo.toml`). Ships as a GitHub Action (`action.yml`) to comment on PRs when refactors break skills.
> 4. **Isolated `git worktree` Counterfactual A/B Eval (`npx scarc eval --llm`)**: Runs Baseline vs `+SKILL.md` patches in detached worktrees with real test verification and token tracking.
> 5. **Cross-agent delivery**: Emits `agentskills.io` `SKILL.md`, syncs `AGENTS.md`/`CLAUDE.md`/Cursor rules, runs a local Studio UI, and serves a zero-dependency stdio MCP server.
>
> Repo: https://github.com/jiaozi-creator/scarc  
> Try the 30-second offline demo: `npx scarc demo`
>
> Would love feedback on what noisy trace patterns you hit in your own agent workflows.

---

## 2. X / Twitter Launch Thread

**Tweet 1:**
> Every time you correct Claude Code, Cursor, or Codex, that lesson dies when you close the session.
>
> Hand-written rules files? They contradict each other and rot the moment you rename a function.
>
> I open-sourced **scarc** — a compiler that turns coding agent mistakes into verified, self-healing `SKILL.md` packages. 🧵👇
>
> [Attach `docs/assets/demo-preview.svg` or 15s screen recording]

**Tweet 2:**
> How it works (100% local, 0 tokens by default):
> - Mines Claude Code / Codex / Cursor / Gemini logs + Git fix commits + GitHub PR reviews
> - Filters harness noise & deduplicates via SQLite FTS5
> - Flags conflicting rules with red/green Knowledge Diff
> - Checks TS/Python/Java/Go/Rust AST anchors on every PR via GitHub Action

**Tweet 3:**
> Even better: `npx scarc eval --llm` spins up isolated `git worktree` sandboxes to A/B test Baseline vs `+SKILL.md` against your real test suite—only rules that actually lift Pass@1 or save tokens get promoted.
>
> Try it in 30 seconds (Node 22+):
> `npx scarc demo`
>
> GitHub (MIT): https://github.com/jiaozi-creator/scarc

---

## 3. 中文技术社区（V2EX / 掘金 / 微信群）

**标题：** 开源了一个叫 scarc 的工具：把 Claude Code / Cursor / Codex 的踩坑记录编译成“带 AST 防腐烂体检”的 SKILL.md

**正文要点：**
- **痛点**：每天给 AI 纠正同样的项目规范，关掉会话就忘；手写 `AGENTS.md` / `SKILL.md` 很快自相矛盾，代码一重构规范就过期变成“毒提示词”。
- **解法（scarc v0.5.0）**：
  1. **零 Token 本地提取**：解析 Claude Code / Codex / Cursor / Gemini CLI 会话 + 中英文 Git 修复提交 + GitHub PR Review 评论，过滤工具报错与临时文件噪音。
  2. **SQLite FTS5 去重 + 红绿冲突 Diff**：同类经验自动聚类加强，新旧规范打架弹窗裁决。
  3. **多语言 AST + 依赖版本体检（附带 GitHub Action）**：支持 TS/JS/Python/Java/Go/Rust 符号哈希及 `package.json`/`requirements.txt`/`pom.xml`/`go.mod`/`Cargo.toml` 锚定，重命名自动推测修复。
  4. **真 `git worktree` 反事实 A/B 评测**：支持 0-Token 沙盒与 `--llm` 真实补丁对照，自动生成 `benchmark.svg`。
  5. **一键交付**：输出标准 `SKILL.md`，同步 `AGENTS.md`/`CLAUDE.md`/Cursor Rules，自带本地 Studio 网页控制台、无感 Git `post-commit` Hook 与原生 stdio MCP Server。
- **体验**：`npx scarc demo` 或仓库 `https://github.com/jiaozi-creator/scarc`（MIT 开源，100% 本地优先不上传日志）。
