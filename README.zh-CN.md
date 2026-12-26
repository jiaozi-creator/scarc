# scarc · 从编程历史提取项目经验

[English](README.md) · [安全边界](SECURITY.md)

从 Claude Code、Codex、Cursor、Gemini CLI 和 Git 修复历史中提取候选经验。先看证据，再决定哪些经验值得写进项目规则。

## 运行演示

需要 Node.js 22.13 以上、pnpm 10 和 Git。在源码根目录运行以下命令。重复运行 demo 会重建工具生成的 .scarc-demo 目录。打开 http://127.0.0.1:4177 查看 Studio。
```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
node bin/scarc.mjs demo
node bin/scarc.mjs ui --demo
```

## 在自己的项目使用

把 ../my-project 替换为目标项目，RULE_SLUG 替换为 review 列出的规则名。以下命令在 scarc 源码根目录执行。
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

1. 将目标项目的 .scarc/ 加入其 .gitignore。里面可能含有会话片段、命令和运行输出。
2. compile --dry-run 离线预览，不写数据库。compile 只保存候选。仅 scan 支持 --all。开启 --llm 前检查目标地址和发送内容。
3. 在 Studio 检查适用范围、修复内容和验证命令。保存修改会将已批准规则退回草稿。通过 approve 发布，使用 revoke RULE_SLUG 撤回。
4. diff 查看冲突。用 resolve ID --action keep_old 保留旧规则，另可选 supersede、merge、dismiss。已有批准规则在决策前仍然有效，新规则需要单独批准。
5. doctor 检查符号与依赖漂移。doctor --fix --adopt-renames 更新锚点，改动后需要复审。相似名称不能证明代码语义一致。
6. 发布同步 SKILL.md、AGENTS.md、CLAUDE.md、Cursor 索引与 MCP。MCP 客户端用 node 启动已构建项目的 bin/scarc.mjs，参数依次为 mcp、--repo、目标项目绝对路径。

## 从 0.4 升级

先备份已有规则，检查旧 evidence.md 中的会话内容，再执行 `node bin/scarc.mjs sync --repo ../my-project`。旧版自动标记为 verified 的经验需要重新审核。同步会撤下带对应 scarc_id 的未批准 SKILL.md，旧证据文件可能仍在磁盘。若同步中断，排除文件冲突后重新运行 sync。

## v0.6 新功能与真实模型评测

构建后先运行第一组命令。第二组命令会向模型服务发送数据并可能产生费用，请先阅读 SECURITY.md，检查样例并选择模型。在另一个终端执行，替换 YOUR_MODEL。

~~~powershell
node bin/scarc.mjs demo
node bin/scarc.mjs recall "HTTP pnpm" --demo --file src/http.ts --budget 800 --limit 3 --json
node bin/scarc.mjs ui --demo
~~~

~~~powershell
node bin/scarc.mjs agent-eval .scarc-demo/examples/agent/task.json --demo --skill pnpm-npm-axios-fetch --model YOUR_MODEL --execute
~~~

- 默认读取 OPENAI_API_KEY。兼容接口使用 SCARC_CHAT_URL 指定完整 Chat Completions 地址，单独配置 SCARC_CHAT_KEY。需要支持 temperature=0、max_tokens 和 JSON 文本回复。本地回环地址允许无密钥。
- 真实项目将 --demo 换成 --repo 项目根目录。任务清单相对当前命令行目录，files 和 check 相对目标仓库根目录，必须已提交至 HEAD。参照 examples/agent/task.json。每次实验 1–20 对，每组最多 1–8 轮，最多 12 个可编辑文件，每个不超过 64 KB。
- 内置编程 Agent 将任务、指定文件、历史回复交给模型，仅实验组附加已批准的 resolution。两组都从相同 Git 提交开始，交替先后顺序，只允许整文件 JSON 替换。独立 Node 验收脚本只反馈通过或失败。工作树不安装依赖，请使用独立可运行的脚本。演示任务只能验证流程。
- 输出位于 .scarc/experiments/实验ID/。manifest.json 记录条件指纹，runs.jsonl 记录每轮操作及用量，summary.json 汇总完整配对。服务中断保留已完成日志。刷新 Studio 的 Experiments 查看结果。
- Context lab 和 MCP 的 scarc_search_skills 支持 query、file、limit、budget。按路径、关键词、意图和正文召回。预算按 context 的 UTF-8 字节数计算，包含分隔符，不含诊断 JSON。它不是模型的实际 Token 用量。
- Claude Code、Codex 和带 ID 的 Cursor 日志可按调用 ID 关联，Traces 展示失败、编辑和复验。调用顺序和路径重合是关联线索，不等于严格因果证明。无 ID 的记录保留顺序提取。
- TypeChecker 检查推断返回值、重载和浅层结构。旧版符号可以运行 doctor --fix 建立基线，改动后需要复审。它无法证明运行行为等价。

## 脚本回放和外部日志

**命令回放**　`node bin/scarc.mjs eval --repo ../my-project --allow-command "node scripts/check.mjs" --markdown` 只执行用户明确批准且与记录完全一致的相对路径 Node 脚本。默认从 HEAD 建立临时工作树，无法建立时使用文件快照。两个目录分别移除和写入目标 Skill。不会自动安装依赖。演示只检查生成文件，无模型调用。脚本拥有当前系统账户权限，请仅在可信项目中使用。

**外部实验**　自行用相同模型、工具预算、代码版本和验收测试运行两组独立任务，保留未参与经验提取的测试集。将日志传入 `node bin/scarc.mjs results runs.jsonl`。下方只展示格式。
```jsonl
{"task":"auth","trial":1,"model":"fixture","commit":"abc","check":"suite-v1","arm":"baseline","passed":false}
{"task":"auth","trial":1,"model":"fixture","commit":"abc","check":"suite-v1","arm":"skill","passed":true}
```

每行可增加由模型服务返回的非负整数 tokens。缺少任一组用量或基线用量合计为零时，节省比例为 null。程序拒绝重复、缺组、模型不同、同一任务轮次提交或验收条件不一致的数据。汇总依赖输入真实性。

离线提取采用启发式规则，可能漏掉并行调用、等价命令与跨任务修复。发布前请检查敏感信息和适用范围。
