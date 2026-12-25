# ssh-agent / gpg-agent socket 应急排查

`dsh-ssh-key-guard` 会在后台自动探测本机活跃的 `ssh-agent` 与 `gpg-agent` 提供的 SSH socket（`gpg-agent` 需启用 `enable-ssh-support`，socket 通常为 `S.gpg-agent.ssh`；Linux + macOS），并原子维护一个固定软链（不修改宿主 `process.env`）。**正常情况下直接使用提示词中给出的固定软链（或在 `ssh_config` 中配置 `IdentityAgent`）即可，无需执行本脚本。**

仅当固定软链认证失败（如 `Permission denied (publickey)`）或需要排查 socket 状态时使用本 skill。

## 跨平台精简探测

```bash
find_agent_sock() {
  gpg_ssh_socket=''
  if command -v gpgconf >/dev/null 2>&1; then
    gpg_ssh_socket=$(gpgconf --list-dirs agent-ssh-socket 2>/dev/null)
  fi
  for s in \
    "${SSH_AUTH_SOCK:-}" \
    "$gpg_ssh_socket" \
    "${GNUPGHOME:-$HOME/.gnupg}/S.gpg-agent.ssh" \
    "$HOME/.gnupg/S.gpg-agent.ssh" \
    "${XDG_RUNTIME_DIR:-/nonexistent}/gnupg/S.gpg-agent.ssh" \
    "/run/user/$(id -u)/gnupg/S.gpg-agent.ssh" \
    "${XDG_RUNTIME_DIR:-/nonexistent}/dsh-ssh-key-guard/agent.sock" \
    "${XDG_RUNTIME_DIR:-/nonexistent}/ssh-agent.socket" \
    "${XDG_RUNTIME_DIR:-/nonexistent}/openssh_agent" \
    "$HOME/.ssh/agent"/s.* \
    "${TMPDIR:-/tmp}"/ssh-*/agent.* \
    /tmp/ssh-*/agent.* \
    /private/tmp/com.apple.launchd.*/Listeners; do
    [ -n "$s" ] && [ -S "$s" ] && [ -O "$s" ] || continue
    if command -v timeout >/dev/null 2>&1; then
      SSH_AUTH_SOCK=$s timeout 2 ssh-add -l >/dev/null 2>&1
    else
      SSH_AUTH_SOCK=$s ssh-add -l >/dev/null 2>&1
    fi
    rc=$?
    if [ "$rc" -eq 0 ]; then printf '%s\n' "$s"; return 0; fi
    if [ "$rc" -eq 1 ]; then idle=${idle:-$s}; fi
  done
  [ -n "${idle:-}" ] && { printf '找到 ssh-agent/gpg-agent（%s）但无可用身份，请用户在终端执行 ssh-add（gpg-agent 需启用 enable-ssh-support 并加载对应密钥）。\n' "$idle" >&2; return 1; }
  printf '未找到可用 ssh-agent/gpg-agent SSH socket，请用户在终端执行 eval $(ssh-agent) && ssh-add，或启动带 enable-ssh-support 的 gpg-agent。\n' >&2
  return 2
}
```

退出码：`0` = 有可用身份；`1` = agent 在但无身份；`2` = 未找到可用 socket。

## 使用与约束

- 同一次 `bash` 调用内使用：`sock=$(find_agent_sock) || exit 2; SSH_AUTH_SOCK="$sock" ssh <别名> <远程命令>`（每次工具调用都是新 shell）。
- gpg-agent 的 `S.gpg-agent.ssh` 与 ssh-agent 协议兼容，找到后按同样方式设置 `SSH_AUTH_SOCK` 即可；是否可用取决于 `enable-ssh-support` 与已加载密钥。
- `ssh-add -l` 的输出包含指纹等密钥派生信息，必须丢弃（脚本已重定向），不要展示。
- 只允许 `ssh-add -l` 探测，禁止其它 `ssh-add` 子命令、`ssh-keygen`、读取 `~/.ssh` 或私钥文件。
- 远程访问仍受当前会话的 SSH 安全规则（授权主机、`-F` 白名单、禁止端口转发）约束。
