# 更新日志

本文件记录 `dsh-ssh-key-guard` 的版本变更。更早的版本未维护变更日志。

## [0.7.0] - 2026-12-26

### 新增

- 新增 gpg-agent（`enable-ssh-support`）支持：自动发现 `$GNUPGHOME/S.gpg-agent.ssh`、`$HOME/.gnupg/S.gpg-agent.ssh`、`$XDG_RUNTIME_DIR/gnupg/S.gpg-agent.ssh`、`/run/user/<uid>/gnupg/S.gpg-agent.ssh`，并扫描 Linux `/proc` 中的 `gpg-agent` 进程（支持 `--homedir` 与 `GNUPGHOME`）；与 ssh-agent 共用 `SSH_AUTH_SOCK` 固定软链、协议探活和“优先选择有身份 agent”策略。
- `createAgentLinkManager` 快照新增 `agentKind`（`ssh-agent` / `gpg-agent`），供提示词说明当前固定软链指向的 agent 类型。
- 规则保护范围补充 `~/.gnupg/` 下的私钥材料与 agent 配置/socket；`ssh-agent-discovery` skill 增加 gpg-agent SSH socket 探测与 `gpgconf` 兜底。

### 文档

- README、根 README 与发布状态文档更新到 `0.7.0`；插件描述、设置页提示与 locale 文案补充 gpg-agent 说明。

## [0.6.0] - 2026-12-24

### 新增

- 新增 `lib/agent-probe.js`：纯 Node.js `node:net` 发送 5 字节 OpenSSH `SSH_AGENTC_REQUEST_IDENTITIES` 探活（零子进程、零指纹泄露、`<5ms`、跨 Linux/macOS、5 秒 TTL 缓存、多 agent 粘滞偏好与 `dispose()` 归属安全清理），并在 `$XDG_RUNTIME_DIR/dsh-ssh-key-guard/agent.sock`（或校验属主并收紧为 `0700` 的私有 tmp 目录，绝不写入 `~/.ssh/`、绝不修改宿主 `process.env`、绝不修改 `XDG_RUNTIME_DIR` 本身权限）原子维护固定路径软链；软链更新失败时如实标记 `error` 状态并降级提示词至 `ssh-agent-discovery`。
- 升级 `ssh_config` 解析并导出 `inspectSshConfig()`：支持引号感知去注释、`Match host` 实体主机名提取、按 `Host`/`Match` 作用域一致判定 `IdentityAgent` 及原生加固指令（`BatchMode` / `IdentitiesOnly` / `ForwardAgent` / `ClearAllForwardings` / `PermitLocalCommand`）。
- 启用“2+3 融合”策略：仅当 `ssh_config` 的 `IdentityAgent` 全局一致生效时无前缀直连；否则提示词注入恒定固定软链路径以保护 LLM Prompt Cache。
- 插件设置页新增可折叠的推荐 `ssh_config` 原生加固片段提示卡片（注明 `IdentitiesOnly yes` 仅在配合 `IdentityFile` 时启用）。

### 优化

- 精简 `rules.md`（约减半体积），并将 R4 明确收敛至 SSH/密钥通道（说明不限制用户明确授权且不携带密钥材料的常规 `curl`/`gt`/`npm` 等工具）。
- `skills/ssh-agent-discovery.md` 精简为跨平台（Linux + macOS）应急排查兜底。
- 新增 `test/agent-probe.test.mjs`（mock Unix socket 协议探活、原子软链/目录加固/可逆清理、不污染 `process.env`、作用域化 `inspectSshConfig`）。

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
