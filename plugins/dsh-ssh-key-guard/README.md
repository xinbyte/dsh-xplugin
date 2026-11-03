# dsh-ssh-key-guard

把 SSH 密钥安全规则注入每个 agent 的系统提示词（纯提示词）。规则文件为 `rules.md`，授权主机表从 `sshConfigPath` 的 `Host` 行解析。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `allowedCommands` | `ssh`, `scp` | 允许的远程命令（`ssh` / `scp` / `sftp` 子集） |
| `forceConfigPath` | `''` | 允许的 `-F` 固定路径；空表示禁止 |
| `sshConfigPath` | `$HOME/.ssh/config` | 解析 Host 别名的配置文件 |
| `rulesPath` | 包内 `rules.md` | 规则模板文件 |

`allowedCommands` 与 `forceConfigPath` 可在插件详情页直接修改并实时生效。

## 安装

```bash
npm run build
```

然后安装 `dist/dsh-ssh-key-guard-0.3.3.tgz`，或：

```bash
dsh plugin --profile web add dist/dsh-ssh-key-guard-0.3.3.tgz
```

## 测试

```bash
npm test
```
