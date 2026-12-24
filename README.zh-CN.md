# scarc（Scar Compiler）

[![CI](https://github.com/jiaozi-creator/scarc/actions/workflows/ci.yml/badge.svg)](https://github.com/jiaozi-creator/scarc/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-34d399.svg)](./LICENSE)
[![Node.js >= 22.5](https://img.shields.io/badge/node-%3E%3D22.5.0-38bdf8.svg)](https://nodejs.org/)

[English](./README.md) | [简体中文](./README.zh-CN.md)

> **将 Coding Agent 的每一次踩坑与纠错，编译成经过验证、带代码锚点、不会腐烂的标准 `SKILL.md` 包。**  
> 自动解析 **Claude Code / Codex / Cursor / Gemini CLI / Git 修复提交**，提供 **红绿知识冲突 Diff**、**TypeScript 真 AST + 依赖版本防腐烂体检**、**本地可视化 Studio**、**原生 MCP Server** 与 **基于 `git worktree` 的反事实 A/B 评测**。

<p align="center">
  <img src="./docs/assets/benchmark.svg" alt="scarc 反事实 A/B 评测图" width="680" />
</p>

---

## 30 秒极速体验

依赖 **Node.js >= 22.5.0**（使用内置 `node:sqlite`，零 C++ 原生编译依赖，支持 Windows Git Bash / macOS / Linux）：

```bash
git clone https://github.com/jiaozi-creator/scarc.git
cd scarc
pnpm install

# 类型检查 + 全套 5 组自动化单元测试
pnpm typecheck
pnpm test

# 运行完整 6 步端到端 Demo（降噪提取 -> 冲突裁决 -> AST 重命名自愈 -> Worktree 评测）
pnpm demo

# 启动本地 scarc Studio 网页控制台（http://127.0.0.1:4177）
pnpm ui:demo
```

---

## 在你自己的真实项目中使用

```bash
# 1. 初始化目标仓库配置（注意：避免使用会被 pnpm 拦截的 pnpm init）
pnpm scarc init --repo D:/your-project

# 2. 0-Token 扫描当前项目历史会话与中英文 Git 修复提交
pnpm scan --repo D:/your-project --git

# 3. 编译生成 .agents/skills/*/SKILL.md 以及 AGENTS.md / CLAUDE.md / Cursor Rules
pnpm compile --repo D:/your-project --git

# 可选：配置 API Key 开启大模型高质量蒸馏（支持 OpenAI 兼容 / DeepSeek / Anthropic / Gemini）
OPENAI_API_KEY="sk-..." pnpm compile --repo D:/your-project --git --llm

# 4. 冲突审查、AST 防腐烂体检与 Studio 浏览器可视化编辑
pnpm diff --repo D:/your-project
pnpm doctor --repo D:/your-project --fix --adopt-renames
pnpm ui --repo D:/your-project
```

---

## 接入 Cursor / Claude Code / Codex（原生 MCP Server）

`scarc mcp` 零依赖暴露 `scarc_list_skills`、`scarc_get_skill`、`scarc_search_skills`、`scarc_doctor_status` 四个工具。将以下配置填入 `.cursor/mcp.json` 或 Claude Code MCP 设置即可：

```json
{
  "mcpServers": {
    "scarc": {
      "command": "node",
      "args": [
        "--no-warnings=ExperimentalWarning",
        "--import",
        "tsx",
        "/你的本地路径/scarc/packages/cli/src/index.ts",
        "mcp",
        "--repo",
        "/目标项目路径"
      ]
    }
  }
}
```

---

## 隐私与开源协议

- **默认 100% 本地离线运行**：未显式传入 `--llm` 时不发出任何网络请求，个人会话日志不会上传。详见 [SECURITY.md](./SECURITY.md)。
- 基于 [MIT License](./LICENSE) 开源。
