# dsh-ssh-key-guard

把 SSH 密钥安全规则注入每个 agent 的系统提示词（纯提示词）。规则文件为 `rules.md`，授权主机表从 `sshConfigPath` 的 `Host` 行解析（支持 `Include`）。

启用插件时还会注册一个 runtime skill `ssh-agent-discovery`：它提供扫描本机正在运行的 ssh-agent 与 gpg-agent（`enable-ssh-support`）SSH socket、验证并提取可用 `SSH_AUTH_SOCK` 的脚本。插件停用后 skill 随之移除。

## 更新说明

当前版本 `0.7.0` 新增 gpg-agent（`enable-ssh-support`）支持，并延续以原生 `ssh_config` 为核心的无感体验：

- 自动发现并探活 gpg-agent 的 `S.gpg-agent.ssh`（`$GNUPGHOME`、`~/.gnupg`、`$XDG_RUNTIME_DIR/gnupg`、`/run/user/<uid>/gnupg` 及 Linux `/proc` 中的 `gpg-agent` 进程），与 ssh-agent 共用固定软链与 `SSH_AUTH_SOCK` 用法；是否可用取决于 gpg-agent 已启用 `enable-ssh-support` 并加载了密钥。
- 新增 `lib/agent-probe.js`：纯 Node.js `node:net` 发送 5 字节 OpenSSH 协议探活（零子进程、零指纹泄露、跨 Linux/macOS、5 秒 TTL），并原子维护固定路径软链（不修改宿主 `process.env`、不写入 `~/.ssh/`）。
- 启用“2+3 融合”策略：`ssh_config` 已配置 `IdentityAgent` 时直接无前缀连接；未配置时注入恒定固定软链路径以稳定 LLM Prompt Cache。
- `inspectSshConfig()` 支持引号感知去注释、`Match host` 实体主机名提取及原生加固指令检测。
- 精简 `rules.md`（去除越界的全局 HTTP 禁令与长补丁），将 `ssh-agent-discovery.md` 精简为应急排查兜底。
- 设置页新增可折叠的推荐 `ssh_config` 原生加固片段提示卡片。

完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `allowedCommands` | `ssh`, `scp` | 允许的远程命令（`ssh` / `scp` / `sftp` 子集） |
| `forceConfigPath` | `''` | 允许的 `-F` 固定路径；空表示禁止 |
| `sshConfigPath` | 跟随 `forceConfigPath` 或 `$HOME/.ssh/config` | 解析 Host 别名的配置文件（相对路径按 `$HOME` 解析，支持 `~/`） |
| `rulesPath` | 包内 `rules.md` | 规则模板文件 |

`allowedCommands` 与 `forceConfigPath` 可在插件详情页直接修改并实时生效；当未显式指定 `sshConfigPath` 时，授权主机表会自动跟随 `forceConfigPath`。若保存时出现版本冲突，界面提供「用最新配置重试」操作（`retryLatest`），同时保留原有草稿避免误覆盖。

### 授权主机表、`Include` 与原生加固

- 解析 `Host` 与 `Match host` 行的实体别名（兼容 `=` 与引号包裹的别名，引号感知去注释；含 `*`、`?`、`!` 的通配模式跳过）。
- 支持 OpenSSH `Include`（兼容 `Include=`、相对路径、`~` / `~/`、`*`/`?`/`[...]` 单段通配；最多 64 文件、8 层深度、1024 glob 候选）。
- `inspectSshConfig()` 额外检测 `IdentityAgent` 及 OpenSSH 原生加固指令：`BatchMode yes`、`IdentitiesOnly yes`、`ForwardAgent no`、`ClearAllForwardings yes`、`PermitLocalCommand no`。
- 渲染进提示词前会转义路径与别名（动态长度反引号围栏 + 表格转义 + 清除控制字符）。

### 规则与别名缓存

`rulesPath` 按 `mtime`/`ctime`/`size`/`inode` 签名缓存文本（LRU 上限 128）；`sshConfigPath` 及 `Include` 文件缓存解析后的结构（含 2 秒快速编辑保护窗口），文件变化自动失效、不可读时回退 fail-safe 规则；模板占位符单遍替换。

### ssh-agent 自动探活与固定软链（不改宿主 `process.env`）

插件在 Node 侧用 `node:net` 发送 `SSH_AGENTC_REQUEST_IDENTITIES`（5 字节）探测本机活跃 socket（Linux `/proc` 中的 `ssh-agent`/`gpg-agent` + `XDG_RUNTIME_DIR` + `~/.ssh/agent` + `/tmp/ssh-*`；gpg-agent 的 `$GNUPGHOME`/`~/.gnupg`/`$XDG_RUNTIME_DIR/gnupg`/`/run/user/<uid>/gnupg`；macOS `launchd` `Listeners`），优先选有密钥的 socket，并通过「临时软链 + `rename`」原子维护：

- 优先 `$XDG_RUNTIME_DIR/dsh-ssh-key-guard/agent.sock`
- 回退 `$TMPDIR/dsh-ssh-agent-<uid>/agent.sock`（目录权限 `0700`，绝不写入 `~/.ssh/`）

配置 `forceConfigPath` 后：
- 若 `ssh_config` 已配置 `IdentityAgent`，直接无前缀执行 `-F` 命令；
- 否则提示词给出恒定软链路径 `SSH_AUTH_SOCK=<固定软链>`（重启 `ssh-agent` 后路径仍不变，保护 KV Cache）；
- `skills/ssh-agent-discovery.md` 保留为跨平台精简应急排查兜底。

## 安装

```bash
dsh plugin --profile web add dsh-ssh-key-guard@0.7.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-ssh-key-guard`。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
```

或仓库根目录：

```bash
node plugins/dsh-ssh-key-guard/test/verify.mjs
node plugins/dsh-ssh-key-guard/test/client.test.mjs
```
