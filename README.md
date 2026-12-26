# scarc · project skills from coding history

[简体中文](README.zh-CN.md) · [Security](SECURITY.md) · [MIT](LICENSE)

Find repeated corrections in Claude Code, Codex, Cursor, Gemini CLI and Git history.
Review a local draft, then publish a reusable project rule with evidence IDs. The offline
path uses heuristics. A successful command is evidence of a past event, never automatic approval.

## Try a disposable demo

Node 22.13+, pnpm 10 and Git. The demo creates a synthetic project in .scarc-demo/.
Repeat runs replace that generated directory. Studio listens on http://127.0.0.1:4177.
```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
node bin/scarc.mjs demo
node bin/scarc.mjs ui --demo
```

## Review before publishing

Run from the scarc checkout. Replace ../my-project and RULE_SLUG with your target and a reviewed slug.
```bash
node bin/scarc.mjs init --repo ../my-project
node bin/scarc.mjs scan --git --repo ../my-project
node bin/scarc.mjs compile --dry-run --git --repo ../my-project
node bin/scarc.mjs compile --git --repo ../my-project
node bin/scarc.mjs review --repo ../my-project
node bin/scarc.mjs diff --repo ../my-project
node bin/scarc.mjs approve RULE_SLUG --repo ../my-project
node bin/scarc.mjs ui --repo ../my-project
```

- Preview is offline and skips database writes. Compile writes drafts to .scarc/scarc.db.
  Only add --llm after reviewing the endpoint and data in scope. --all is scan-only.
- Resolve a conflict via `resolve ID --action keep_old`, supersede, merge or dismiss.
  A previously approved rule stays active pending a decision. Review any replacement.
- Approval synchronizes managed blocks in AGENTS.md, CLAUDE.md and Cursor rules,
  plus .agents/skills and the MCP catalog. Use `revoke RULE_SLUG` to withdraw.
  Edit drafts in Studio. Editing an approved rule withdraws it pending a fresh review.
- Run `doctor` for TypeScript and dependency drift. `doctor --fix --adopt-renames`
  updates suggested anchors and requires re-review. A rename does not establish semantic equivalence.
- To migrate from 0.4, back up generated rules, inspect old evidence and run `sync --repo ../my-project`.
  Old verified rows without explicit approval remain private. Sync removes owned inactive SKILL.md
  files and rebuilds managed blocks. Old evidence files may remain on disk.
- For MCP, configure command `node` with arguments `/absolute/scarc/bin/scarc.mjs`,
  `mcp`, `--repo`, `/absolute/my-project` after building.

## Version 0.6 · ranking, contracts and paired Agent runs

After building, try the first block locally. Run the last command in a second terminal only
after choosing a provider and inspecting the sample. Replace YOUR_MODEL with a Chat Completions
model supporting temperature 0, max_tokens and JSON responses. OpenAI uses OPENAI_API_KEY.
For a compatible endpoint set SCARC_CHAT_URL to the **full** URL and SCARC_CHAT_KEY separately.
No OpenAI credentials are forwarded to a custom endpoint. Localhost may omit the key.

~~~powershell
node bin/scarc.mjs demo
node bin/scarc.mjs recall "HTTP pnpm" --demo --file src/http.ts --budget 800 --limit 3 --json
node bin/scarc.mjs ui --demo
~~~

~~~powershell
node bin/scarc.mjs agent-eval .scarc-demo/examples/agent/task.json --demo --skill pnpm-npm-axios-fetch --model YOUR_MODEL --execute
~~~

The final command can incur charges. It sends the instruction, listed files, prior replies and
approved resolution (skill arm only) to your provider. The built-in editing Agent accepts only
JSON replacements for listed files, runs a fixed Node check, and retries on failure. Use an
isolated, disposable machine without secrets. See SECURITY.md before running generated code.

- In your own Git repository replace --demo with --repo PATH and supply a task file relative
  to your current directory. Use examples/agent/task.json as a template. Both arms start at
  the same HEAD SHA. Files and check are repository-relative paths committed at that revision.
  Use standalone Node checks without node_modules. No production data or real service access.
- Between 1 and 20 trials, 1–8 turns per arm, at most 12 editable files of 64 KB each.
  Arm order alternates. Only the selected resolution is added. Acceptance code is excluded from
  the prompt. Use a separate task set to measure generalization. This sample illustrates mechanics.
- Inspect .scarc/experiments/ID/{manifest.json,runs.jsonl,summary.json}. Refresh Studio to see
  completed runs. Partial logs are retained if the provider fails. Missing usage stays unknown.
- Recall uses scope, keywords, intent and body terms. Its budget is UTF-8 bytes of the **context**
  including separators, not the diagnostic JSON or a provider token count. MCP scarc_search_skills
  accepts query, file, limit and budget. Studio Context lab explains matches and supports copying.
- Claude Code and Codex IDs and available Cursor IDs connect edits and retries per session.
  File overlap and order are heuristics. ID-less data retains sequential extraction.
- TypeChecker checks inferred returns, overloads and shallow structural fields using the project
  tsconfig. Run doctor --fix and review again to establish contracts on older symbols. This cannot
  prove behavior equivalence or catch all type changes.

## Script replay and external logs

**Package checks.** `node bin/scarc.mjs eval --repo ../my-project --allow-command "node scripts/check.mjs" --markdown`
replays an exact matching command in two temporary worktrees without and with the target package.
Only relative Node .js/.mjs/.cjs scripts are accepted. Git defaults to HEAD, with a local snapshot fallback.
Dependencies are not installed. Use --fail-on-regression for a passing-to-failing change.
The demo checks generated file contents. No Agent runs and no token numbers are inferred.
Read [security limits](SECURITY.md) first.

**External Agent runs.** Use an independent harness with held-out tasks, a fixed tool budget and
the same acceptance test in both arms. Feed its logs to `node bin/scarc.mjs results runs.jsonl`.
Example format only:
```jsonl
{"task":"auth","trial":1,"model":"fixture","commit":"abc","check":"suite-v1","arm":"baseline","passed":false}
{"task":"auth","trial":1,"model":"fixture","commit":"abc","check":"suite-v1","arm":"skill","passed":true}
```

Use a single model per file. Include optional nonnegative integer `tokens` from provider usage.
Missing, duplicate or mismatched pairs fail validation. Savings are null unless all pairs have
both token totals and aggregate baseline usage is positive. The summary trusts your logs.

## Implementation

Adapters normalize traces. The extractor tracks corrections and command retries. The compiler
creates ExperienceIR drafts and checks rule conflicts. SQLite stores evidence and review state.
Emitters publish Markdown and serve MCP. Doctor tracks code anchors. Studio is a local review UI.

Offline detection may miss parallel calls, equivalent commands and multistep repairs. Inspect
every rule for scope and sensitive content. No performance improvement is assumed.
