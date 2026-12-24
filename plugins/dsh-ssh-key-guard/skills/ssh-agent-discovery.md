# ssh-agent socket 发现

扫描本机**正在运行**的 ssh-agent，验证哪些 socket 真正可用，并输出应配置为 `SSH_AUTH_SOCK` 的路径。

不要直接相信环境变量：`SSH_AUTH_SOCK` 可能未设置、属于别的会话，或指向已经失效的 socket。

## 何时使用

- `SSH_AUTH_SOCK` 为空，或不确定它是否仍然有效；
- `ssh` / `scp` / `sftp` / `git` 报 `Permission denied (publickey)`；
- 用户要求查找 ssh-agent 或配置 sock。

## 扫描脚本

整段复制到 `bash` 执行：

```bash
find_agent_sock() {
  socks=''
  add_sock() { [ -n "$1" ] && socks="$socks$1"$'\n'; }

  # 0) 先检查当前环境变量 SSH_AUTH_SOCK（若有效且归属当前用户，直接优先探测）。
  if [ -n "${SSH_AUTH_SOCK:-}" ] && [ -S "$SSH_AUTH_SOCK" ] && [ -O "$SSH_AUTH_SOCK" ]; then
    add_sock "$SSH_AUTH_SOCK"
  fi

  # 1) 正在运行的 ssh-agent：读 /proc/<pid>/comm 找进程，
  #    再从 -a 参数（兼容 `-a<sock>` 与 `-a <sock>`）或默认位置 /tmp/ssh-*/agent.<pid> 取 socket。
  for proc in /proc/[0-9]*; do
    [ -r "$proc/comm" ] || continue
    read -r comm < "$proc/comm" 2>/dev/null || continue
    [ "$comm" = 'ssh-agent' ] || continue
    pid=${proc##*/}
    sock=''
    if [ -r "$proc/cmdline" ]; then
      prev=''
      while IFS= read -r -d '' arg; do
        if [ "$prev" = '-a' ]; then sock=$arg; break; fi
        case "$arg" in
          -a?*) sock=${arg#-a}; break ;;
        esac
        prev=$arg
      done < "$proc/cmdline"
    fi
    if [ -z "$sock" ]; then
      for root in "${TMPDIR:-/tmp}" /tmp; do
        [ -d "$root" ] || continue
        sock=$(find "$root" -maxdepth 2 -type s -name "agent.$pid" 2>/dev/null | head -n 1)
        [ -n "$sock" ] && break
      done
    fi
    add_sock "$sock"
  done

  # 2) 兜底：常见 socket 目录（含 XDG_RUNTIME_DIR 与 OpenSSH 新版 ~/.ssh/agent/s.*）。
  if [ -n "${XDG_RUNTIME_DIR:-}" ]; then
    for s in "$XDG_RUNTIME_DIR/ssh-agent.socket" "$XDG_RUNTIME_DIR/openssh_agent"; do
      [ -S "$s" ] && add_sock "$s"
    done
  fi
  for s in "$HOME/.ssh/agent"/s.*; do
    [ -S "$s" ] && add_sock "$s"
  done
  for root in "${TMPDIR:-/tmp}" /tmp; do
    for s in "$root"/ssh-*/agent.*; do
      [ -S "$s" ] && add_sock "$s"
    done
  done

  # 3) 去重后逐个探测：仅探测当前用户拥有的 socket（-O）；
  #    ssh-add -l 的输出必须丢弃，只看退出码，并用 timeout 2 防止卡死（无 timeout 命令时回退直接调用）。
  #    0 = 有可用身份；1 = agent 在但没有身份；其它 = 连不上。
  chosen=''
  idle=''
  while IFS= read -r s; do
    [ -n "$s" ] || continue
    [ -S "$s" ] || continue
    [ -O "$s" ] || continue
    if command -v timeout >/dev/null 2>&1; then
      SSH_AUTH_SOCK=$s timeout 2 ssh-add -l >/dev/null 2>&1
    else
      SSH_AUTH_SOCK=$s ssh-add -l >/dev/null 2>&1
    fi
    rc=$?
    if [ "$rc" -eq 0 ]; then chosen=$s; break; fi
    if [ "$rc" -eq 1 ] && [ -z "$idle" ]; then idle=$s; fi
  done <<EOF
$(printf '%s' "$socks" | awk 'NF && !seen[$0]++')
EOF

  if [ -n "$chosen" ]; then
    printf '%s\n' "$chosen"
    return 0
  fi
  if [ -n "$idle" ]; then
    printf '找到 ssh-agent（%s）但没有可用身份；请用户在自己的终端执行 ssh-add。\n' "$idle" >&2
    return 1
  fi
  printf '没有找到可用的 ssh-agent socket；请用户在自己的终端执行 eval $(ssh-agent) && ssh-add。\n' >&2
  return 2
}
```

## 使用

找到 socket 后，把它与远程命令放在**同一次** `bash` 调用里（每次工具调用都是新 shell，单独的 `export` 不会跨调用保留）：

```bash
sock=$(find_agent_sock) || exit 2
SSH_AUTH_SOCK="$sock" ssh <别名> <远程命令>
```

也可以先单独运行 `find_agent_sock` 取得路径，再在后续命令前显式写 `SSH_AUTH_SOCK=<路径>`。

socket 路径本身不是密钥，可以输出；但 `ssh-add -l` 的输出包含指纹等密钥派生信息，必须丢弃（脚本已重定向），不要为了“确认”再执行一次并展示结果。

## 约束

- 只允许用 `ssh-add -l` 探测 socket；不要执行其它 `ssh-add` 子命令或 `ssh-keygen`，不要读取 `~/.ssh`、私钥或证书文件。
- 找不到 socket、或认证仍然失败时停止，把上面的提示转告用户，请用户在自己的终端处理。
- 远程访问仍受当前会话的 SSH 安全规则约束（授权主机、`-F` 白名单、禁止端口转发等）。
