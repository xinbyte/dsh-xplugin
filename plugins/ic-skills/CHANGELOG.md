# 更新日志

本文件记录 `ic-skills` npm 包 / 多 Agent 插件化封装的版本变更；各 Skill 的内容版本见 `skills-manifest.json`。

## [1.2.1] - 2026-12-25

### 修复与增强（严格对齐各家 Agent 官方规范）

- **Agent Plugins 1.1.0 合规**：根 `plugin.json` 升级至规范 `$schema: "https://agent-plugins.org/schemas/1.1.0/plugin.schema.json"`（修复 1.0.0 闭合 schema 中出现 `displayName` 的非合规问题），并按 §4.3.1 新增便携图标 `assets/icon.png`（512×512 PNG）与 `assets/icon.svg`。
- **Claude Code 合规**：`.claude-plugin/plugin.json` 移除与默认 `skills/` 重复的 `"skills"` 覆盖，补充 `icon` / `documentationUrl` / `supportUrl` / `defaultEnabled`；将 npm CLI 入口从 `bin/ic-skills.mjs` 迁至 `cli/ic-skills.mjs`（`package.json` `bin` 同步指向 `./cli/ic-skills.mjs`），避免 `claude.ai` 与 Cowork 拒绝包含 `bin/` 目录的插件。
- **DeepSeek Harness (DSH) 生产级适配**：
  - `adapters/dsh.mjs` 优先使用官方 `ctx.skills.registerProvider`（`BUNDLED_SKILL_RANK = 600`、`source: 'bundled'`、按需懒加载，不覆写用户的项目级/用户级自定义 Skill），并在无 `registerProvider` 的宿主中自动降级到 `ctx.skills.register`；支持通过配置传入 `skills` 子集白名单。
  - 为 DSH 与 OpenCode 注入的每个 Skill 正文前置运行时路径提示（`IC_SKILLS_ROOT` 与 `SKILL_DIR`），解决工作目录在用户 RTL 工程中时无法解析 `engine/`、`tools/`、`shared/`、`primitives/` 相对路径的问题。
  - 补齐 DSH 插件管理元数据：`locale/zh.json`、`locale/en.json`、根 `icon.svg`、`dsh.compatibility`（`dshReleases`），并在 `package.json` `exports` 中暴露 `./package.json`、`./locale/*.json`、`./icon`、`./server`。
- **OpenCode v2 合规**：`adapters/opencode.mjs` 按官方文档在注册 `ctx.skill.transform` 前预加载全部 Skill（避免回放回调内重复同步读盘），设置 `autoinvoke: true`，保留已有同名用户/项目 Skill（`editor.get` 去重），并支持 `opencode.jsonc` 中的 `options.skills` 过滤。
- **Cursor 与脚本移植性**：
  - `install.sh`、`install.py` 与 `cli/ic-skills.mjs` 新增原生 Cursor Agent Skills 目标 `--target cursor-skills`（写入 `.cursor/skills/<name>` / `~/.cursor/skills/<name>`）。
  - 修复 npm 包内无 `.cursor/rules` 目录时 `sh install.sh --target cursor` 报错的问题：纯 POSIX `awk` 现场从 `skills/<name>/SKILL.md` 渲染 `.mdc`。
  - `skills/fe-lint-gate/scripts/lint_excerpts.py` 与 `skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py` 支持通过 `IC_SKILLS_ROOT` 环境变量定位 `engine/`，并在拷贝脱离仓库后给出明确报错指引。
- **CI 与合规验证**：新增零依赖全端合规测试套件 `scripts/verify-npm-compat.mjs`（覆盖 Agent Plugins 1.1.0、Claude Code、DSH、OpenCode v2、CLI 与 `npm pack` 拆包实测）并接入 `.github/workflows/ci.yml`。

## [1.2.0] - 2026-12-25

### 新增

- 新增单 npm 包多 Agent 插件化支持，原生兼容 Agent Plugins、Claude Code、OpenCode v2 与 DeepSeek Harness (DSH)。
- 新增根 `plugin.json`、`.claude-plugin/plugin.json`、`cordis.patch.yml`、`adapters/opencode.mjs`、`adapters/dsh.mjs`、零依赖 CLI 与防混淆占位包 `icskill`。
- 保持 `skills/` 为全部 13 个 Skill 的唯一事实源；`engine/`、`tools/`、`shared/`、`primitives/`、`mcp/` 与 `install.sh` 原样随包分发。
