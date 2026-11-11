# AGENTS.md

本仓库的 agent 协作约定。**git 远端操作请按本文执行**（DSH 环境下裸 `ssh` / 裸 `git push` 会失败）。

## 环境事实

| 项 | 值 |
|---|---|
| 仓库 | `/data/dsh/home/dsh-set-workstation` |
| remote `origin` | `git.xb:xinb/dsh-xplugin`（ssh 别名 `git.xb` → 内网 `192.168.2.222`，用户 `git`） |
| DSH 环境 `HOME` | `/data/dsh/home` |
| 系统 passwd home | `/home/node`（**OpenSSH 展开 `~` 用的是这个，不是 `$HOME`**） |
| SSH 配置 | `/data/dsh/home/.ssh/config`（必须显式用 `-F` 指定） |
| 认证方式 | ssh-agent socket（DSH 启动环境里 `SSH_AUTH_SOCK` 通常未设置，需要自己发现） |

结论：所有 git 远端操作都要显式带 `-F /data/dsh/home/.ssh/config`，否则默认 ssh 读的是 `/home/node/.ssh`，会报
`Host key verification failed`；认证则需要从 `/tmp/ssh-*/agent.*` 找到可用的 agent socket 并导出 `SSH_AUTH_SOCK`。

## 标准流程

### 1. 找可用的 ssh-agent socket（sock 失效时重复这一步）

```bash
for s in /tmp/ssh-*/agent.*; do
  [ -S "$s" ] || continue
  SSH_AUTH_SOCK="$s" ssh-add -l >/dev/null 2>&1 && { export SSH_AUTH_SOCK="$s"; break; }
done
[ -n "$SSH_AUTH_SOCK" ] && echo "SSH_AUTH_SOCK=$SSH_AUTH_SOCK" || echo "no usable agent sock"
```

- 退出码含义：`0` = agent 有可用身份（可用）；`1` = agent 在但没有身份；`2` = 没有 agent。
- **`ssh-add -l` 的输出必须丢弃**：它包含指纹等密钥派生信息，不得进入上下文/日志。
- 一个都找不到时，停止并请用户在其自己的终端执行 `eval $(ssh-agent) && ssh-add`（agent 不执行 `ssh-add`、不读取密钥）。

### 2. 连通性自检（可选）

```bash
ssh -F /data/dsh/home/.ssh/config git.xb true
```

判定标准：

- `exit=1` 且输出 `error: Too few arguments` → **ssh 层正常**（Gitea 拒绝非 git 命令，属于预期）；
- `exit=255` → ssh 层失败：`Host key verification failed` = 没带 `-F`；`Permission denied (publickey)` = sock 无效/未导出。

### 3. push（fetch / pull / ls-remote 同理）

```bash
cd /data/dsh/home/dsh-set-workstation
git -c core.sshCommand='ssh -F /data/dsh/home/.ssh/config' push origin main
```

也可先导出，之后直接写 git 命令：

```bash
export GIT_SSH_COMMAND='ssh -F /data/dsh/home/.ssh/config'
git fetch origin
git push origin main
```

### 4. 校验推送结果

```bash
git for-each-ref refs/remotes/origin/main --format='%(objectname:short)'
git rev-parse --short HEAD
```

两者一致即推送成功；`git status -sb` 不再显示 ahead。

## 记录值（最近一次验证）

- 时间：2026-11-11 14:05（Asia/Shanghai）
- `SSH_AUTH_SOCK=/tmp/ssh-uFeBxFEn6ygH/agent.19427`（探测退出码 0）

> ⚠️ 该路径会随 agent 重启而失效，**不要死记**；每次操作前优先跑第 1 步的发现流程，找不到再查记录值。

## 故障排查

| 现象 | 原因 | 处理 |
|---|---|---|
| `Host key verification failed` | 裸 ssh/git 没带 `-F`，读到了 `/home/node/.ssh` | 加 `-F /data/dsh/home/.ssh/config` |
| `Permission denied (publickey)` | `SSH_AUTH_SOCK` 未设置或 socket 已失效 | 重跑第 1 步发现 socket |
| `Could not resolve hostname githk` | 当前环境 `githk` 不可用 | 改用 `git.xb` |
| `error: Too few arguments` + exit 1 | 认证链路正常，Gitea 拒绝非 git 命令 | 无需处理，直接 push |
| `fatal: could not read Username` | 远端用了 https 形式 | 确认 remote 是 `git.xb:xinb/dsh-xplugin` |

## 安全约束（等同本仓库注入的 SSH 规则）

- **禁止读取/打印 `~/.ssh` 下任何内容**（含 `config`、`known_hosts`）；`ssh-add -l` 只允许重定向后看退出码。
- **禁止修改 `~/.ssh`**（包括让 ssh 自动追加 `known_hosts`）；不要使用 `-i`、`-o ProxyCommand=`、`-o IdentityFile=`、`-o UserKnownHostsFile=`。
- `-F` 只允许固定字面量 `/data/dsh/home/.ssh/config`，且只能出现在别名之前。
- 远程访问只允许 `ssh` / `scp` / `sftp` 到 `git.xb`、`githk` 两个别名。
- 推送前先 `git status` / `git diff` 自查；不使用 `git push --force`；不推未验证的改动。
