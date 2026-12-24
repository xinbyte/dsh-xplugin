> **插件内置二进制**：本包已附带 `gt {{GT_VERSION}}`（Linux amd64），无需另行安装。官方 `gt` Skill 假定 `gt` 已在 `PATH` 中；每次 `bash` 调用开头先执行：

```bash
export PATH={{GT_BIN_DIR}}:$PATH
export GITEA_CLI_NO_UPDATE_NOTIFIER=1
# 首次使用时可运行 gt --version 确认版本，后续调用无需重复检查
gt --version
```

`PATH` 设置只在当前 bash 调用中有效，每次调用都要重新执行。不要运行 `gt upgrade` 或用其它版本替换内置二进制；升级插件即可。不要打印或回显 token，不要运行 `gt auth token`。内置二进制仅支持 Linux x86_64。

---

以下为官方 gitea-cli `v{{GT_VERSION}}` 的 `gt` Skill 原文。
