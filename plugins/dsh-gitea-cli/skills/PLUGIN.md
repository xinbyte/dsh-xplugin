> **插件内置二进制**：本包已附带 `gt {{GT_VERSION}}`（Linux amd64）及轻量策略包装层 `shim/gt`，无需另行安装。官方 `gt` Skill 假定 `gt` 已在 `PATH` 中；每次 `bash` 调用开头先执行：

```bash
export PATH={{GT_SHIM_DIR}}:{{GT_BIN_DIR}}:$PATH
export GITEA_CLI_NO_UPDATE_NOTIFIER=1
```

首次使用如需确认版本，可单独执行 `gt --version`（无需每次调用重复检查）。`PATH` 设置只在当前 bash 调用中有效，每次调用都要重新执行。包装层会：① 自动禁止 `gt auth token`（防明文凭据导出）；② 拦截 `--editor`/`--web` 与不可逆删除（`repo delete`/`release delete`，需用户确认后显式设 `DSH_GT_ALLOW_DELETE=1`）；③ 对超长 `run logs`/`pr diff`/`api`/`issue view`/`pr view` 非 JSON 输出自动落盘保存并返回首尾摘要（加 `--raw-full` 可关闭）。常规读/评/建 PR/查 CI 均无感直通。不要运行 `gt upgrade` 或用其它版本替换内置二进制；内置二进制仅支持 Linux x86_64。

---

以下为官方 gitea-cli `v{{GT_VERSION}}` 的 `gt` Skill 原文。
