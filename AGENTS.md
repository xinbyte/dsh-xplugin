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
| Gitea 规范域名 | `https://git.ixinb.com`（`git.xinb.cc` 会 301 跳转并丢掉鉴权头） |
| Gitea 包发布令牌 | `/data/dsh/home/.gitea-token`（用户已授权用于发布；不要 `cat`/回显/提交到仓库或写入日志） |
| DSH profile | `web`，目录 `/data/dsh/profiles/web`；安装插件会写工作区外，沙箱下需要 `danger-full-access` |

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

## 插件包发布与安装

### 1. 发布到 Gitea Packages

源码推送仍走上文的 SSH 流程；包上传走 Gitea HTTPS API，两者互不影响。

```bash
cd /data/dsh/home/dsh-set-workstation
export GITEA_TOKEN="$(tr -d '\r\n' < /data/dsh/home/.gitea-token)"
node scripts/publish-packages.mjs --plugin <包名> --type both --scope none
```

例如本次发布 `dsh-gitea-cli`：

```bash
node scripts/publish-packages.mjs --plugin dsh-gitea-cli --type both --scope none
```

- 令牌只注入当前 shell 的 `GITEA_TOKEN`，**禁止回显、打印或写入仓库/日志/回复**；发布脚本只报告令牌长度。
- `--type both` 同时上传 Generic（tarball URL 安装）与 npm（Gitea 包注册表）；`--scope none` 保持包名不带 scope。
- 上传成功后会得到 Generic 地址：
  `https://git.ixinb.com/api/packages/xinb/generic/<包名>/<版本>/<包名>-<版本>.tgz`
- 该令牌目前只验证过包上传权限；`/api/v1/user` 返回 403（缺少 `read:user`），**不能当作 `gt` 的登录态**。
- 发布前如不确定，先加 `--dry-run` 预检；不要用 `git push` 发布包。

### 2. 安装到 web profile

```bash
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/<包名>/<版本>/<包名>-<版本>.tgz
```

`dsh plugin add` 会自动把新的 DSH bundle 写入 `dsh.profile.bundles`，无需手动编辑 profile 的 `package.json`。若在
`workspace-write` 沙箱下报 `EACCES: permission denied, open '/data/dsh/profiles/web/package.json.lock'`，申请
`danger-full-access` 后重跑该命令。

安装后校验：

```bash
node -e "const p=require('/data/dsh/profiles/web/package.json'); console.log(p.dependencies['<包名>']); console.log((p.dsh.profile.bundles||[]).includes('<包名>'))"
```

本次 `dsh-gitea-cli@0.1.0` 的安装地址和校验结果：

- 地址：`https://git.ixinb.com/api/packages/xinb/generic/dsh-gitea-cli/0.1.0/dsh-gitea-cli-0.1.0.tgz`
- 包内二进制：`/data/dsh/profiles/web/node_modules/dsh-gitea-cli/bin/gt`，可执行，`--version` 输出 `gt version 2.1.0`
- 运行中的 DSH 已识别该 bundle，并注册了 `gt` skill。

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
| `EACCES ... /data/dsh/profiles/web/package.json.lock` | 沙箱禁止写工作区外的 profile | 用 `danger-full-access` 重跑 `dsh plugin` 命令 |
| 包接口 401/403 | 未提供 `/data/dsh/home/.gitea-token` 或权限不足 | 注入 `GITEA_TOKEN` 后重试；不要打印令牌 |

## 安全约束（等同本仓库注入的 SSH 规则）

- **禁止读取/打印 `~/.ssh` 下任何内容**（含 `config`、`known_hosts`）；`ssh-add -l` 只允许重定向后看退出码。
- **禁止修改 `~/.ssh`**（包括让 ssh 自动追加 `known_hosts`）；不要使用 `-i`、`-o ProxyCommand=`、`-o IdentityFile=`、`-o UserKnownHostsFile=`。
- `-F` 只允许固定字面量 `/data/dsh/home/.ssh/config`，且只能出现在别名之前。
- 远程访问只允许 `ssh` / `scp` / `sftp` 到 `git.xb`、`githk` 两个别名。
- 不要使用 `git@git.xb` 这类 `user@host` 写法；写 remote 或命令时只用别名 `git.xb` / `githk`。
- 推送前先 `git status` / `git diff` 自查；不使用 `git push --force`；不推未验证的改动。
- `GITEA_TOKEN` / `/data/dsh/home/.gitea-token` 只用于用户授权的 Gitea 包发布；不得外传、回显或写入持久化位置。
