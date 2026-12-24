# 更新日志

本文件记录 `dsh-ssh-key-guard` 的版本变更。更早的版本未维护变更日志。

## [0.5.5] - 2026-12-24

### 文档

- 随包附带本更新日志，并在 README 增加“更新说明”入口。
- 无运行时行为变更。

## [0.5.4] - 2026-12-24

### 修复

- 修复配置表单 4 处状态机/并发问题：保存中禁用控件并保留在途编辑、改回原值后重置 baseline、空白输入不产生多余 `unset`、非空 base 层可清空 `forceConfigPath`；新增 `retryLatest()`。
- `forceConfigPath` 与 `sshConfigPath`/别名表联动；相对 `sshConfigPath` 按 `$HOME` 解析；收紧 `forceConfigPath` 正则并拒绝 `..` 与控制字符，统一使用 `formatCodeSpan`。
- 支持 `Host=`/`Include=` 等号语义与引号包裹别名，未闭合引号丢弃；规则文件与 SSH 配置缓存改为有界，`expandGlob` 增加候选上限。
- `ssh-agent-discovery` 脚本优先验证现有 `$SSH_AUTH_SOCK`，支持 `-a<sock>`、`timeout 2`、属主检查与安全遍历，并补充 `$XDG_RUNTIME_DIR`、`~/.ssh/agent` 兜底。
- `rules.md` 的 HTTP 授权增加“仅直接 user 消息有效”的来源约束，补充 `git`/`gt` 协同说明；新增插件 `icon.svg` 与可选 `peerDependencies`。

## [0.5.3] - 2026-12-23

### 修复

- 规则/SSH 配置按 `stat` 签名缓存（含 2 秒快速编辑窗口）；支持 `Include`（相对/通配/引号/深度与文件数限制/循环检测）。
- 别名与路径增加 Markdown 转义；模板占位符改为单遍替换。
- 客户端自持配置表单模型，移除对 `@deepseek-ai/dsh-client-ui-primitives` 的直接依赖；补充客户端测试。
