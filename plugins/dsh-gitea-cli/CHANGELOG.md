# 更新日志

本文件记录 `dsh-gitea-cli` 的版本变更。更早的版本未维护变更日志。

## [0.2.0] - 2026-12-24

### 新增

- 新增薄型运行时包装层 `shim/gt`（不改动上游 `bin/gt` 及其 SHA-256）：自动设置 `GITEA_CLI_NO_UPDATE_NOTIFIER=1`；硬禁 `gt auth token`（即使前置 `-R` 等全局参数，exit 4）；阻止 `-e`/`--editor`/`-w`/`--web`/`--interactive`/`--select`（exit 2）；仅拦截不可逆删除 `repo delete` / `release delete`（含别名 `repo rm` / `release rm`，需 `DSH_GT_ALLOW_DELETE=1`）；对超长 `run logs`/`pr diff`/`api`/`issue view`/`pr view` 非 JSON 输出自动落盘（`0600`）并返回首尾摘要与文件路径句柄（`--json`/`--jq` 绝不从中间截断破坏 JSON 结构）。
- 新增构建期元数据提取脚本 `scripts/build.mjs`，生成 `lib/skill-meta.json`（供运行时零解析命中）与 `lib/gt-cli-meta.json`（从内置 `gt` 提取全部命令/别名/布尔与带值参数语义，消除跨命令短选项误判与绕过）；导出 `validateGtBinaryAsync()`、`GT_SHIM_DIR`、`GT_SHIM_BINARY`。

### 重构与性能

- 将 `SKILL.md` frontmatter 解析器拆分至独立模块 `lib/frontmatter.js`（`lib/index.js` 保持兼容重导出）。
- `sha256FileCached` 改为 256 KiB 分块读取（`openSync`/`readSync`/`closeSync`），消除冷启动时 36 MB 瞬时 Buffer 内存峰值。

## [0.1.4] - 2026-12-24

### 文档

- 随包附带本更新日志，并在 README 增加“更新说明”入口。
- 无运行时行为变更。

## [0.1.3] - 2026-12-24

### 修复

- 启动校验增加运行时平台/架构检查：不匹配时返回 `platform-mismatch` 并跳过 skill 注册；SHA-256 结果按 `stat` 签名缓存。
- frontmatter 解析支持块标量头行内注释，并容错跳过未知可选顶层字段（含嵌套块与 flow 集合），避免上游新增可选元数据导致整个 skill 跳过注册。
- `PLUGIN.md` 的版本号改为 `{{GT_VERSION}}` 动态渲染；首个 bash 代码块不再要求每轮执行 `gt --version`。
- README 的平台限制与发布状态说明同步更新。

## [0.1.2] - 2026-12-23

### 修复

- 启动时校验内置 `gt` 存在、可执行、版本元数据可读且 SHA-256 匹配；失败时告警并跳过 skill 注册。
- frontmatter 解析严格化（引号、折叠/字面块、BOM/CRLF）；解析失败不再静默回退到兜底文案。
