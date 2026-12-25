# 更新日志

本文件记录 `ic-skills` npm 包 / 多 Agent 插件化封装的版本变更；各 Skill 的内容版本见 `skills-manifest.json`。

## [1.2.0] - 2026-12-25

### 新增

- 新增单 npm 包多 Agent 插件化支持，原生兼容 Agent Plugins 1.0（Cursor / Codex / Antigravity / VS Code）、Claude Code、OpenCode v2 与 DeepSeek Harness (DSH)。
- 新增根 `plugin.json`、`.claude-plugin/plugin.json`、`cordis.patch.yml`、`adapters/opencode.mjs`、`adapters/dsh.mjs`、`bin/ic-skills.mjs` 与 `scripts/verify-npm-compat.mjs`。
- 新增零依赖 `ic-skills` CLI，支持 `--target`、`--skill`、`--link`、`--copy`、`--dry-run`、`--uninstall`、`--list`、`--dest-root`。
- 保持 `skills/` 为全部 13 个 Skill 的唯一事实源；`engine/`、`tools/`、`shared/`、`primitives/`、`mcp/` 与 `install.sh` 原样随包分发。

### 兼容性

- `dependencies` 为空；`@opencode/plugin` 与 `@deepseek-ai/cordis` 仅作为可选 `peerDependencies`。
- `engines.dsh` 声明为 `^0.3.0-rc.4`，以当前 DSH `0.3.0-rc.4` 为基线。
- `npm pack` 不包含 `tests/`、`scripts/`、构建缓存或防御性占位包。
