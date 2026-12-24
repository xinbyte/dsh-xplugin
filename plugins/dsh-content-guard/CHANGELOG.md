# 更新日志

本文件记录 `dsh-content-guard` 的版本变更。更早的版本未维护变更日志。

## [0.7.0] - 2026-12-24

### 新增

- 新增 `mode: 'redact'` 无痛静默脱敏模式：在发往模型 API 的克隆消息上将敏感片段原地替换为不从明文派生哈希的不透明占位符（私钥类为 `[REDACTED:private-key-pem]`，其他规则为按请求分配的 `[REDACTED:<rule>#1]`），不修改原始会话对象、不中断对话、不毒化历史上下文；重复出现的同一凭证全部替换并支持结构化 `tool-call` JSON 参数键名感知脱敏；重叠 span 按区间并集合并防止尾部漏脱敏；敏感附件无法原地脱敏时自动降级为 `ask`/`block`。
- `ruleOverrides` 扩展支持 `'ask' | 'redact' | 'block' | 'off'`，支持按规则混用策略（`block` 优先级最高）；混合审批路径放行后若 `redactOnly` 脱敏计数为 0 严格 fail-closed。
- 新增 9 个国内云 / IM Webhook / 基础设施检测器：阿里云 AccessKey、腾讯云 SecretId、飞书/钉钉/企业微信机器人 Webhook、HashiCorp Vault Token、Tailscale 密钥、`.npmrc` `_authToken`、`kubeconfig` `client-key-data`（共 37 个检测器）。

### 安全修复

- `skipAuxiliaryCalls` 默认改为 `false`：默认扫描 `compaction` / `session-title` 等辅助调用，且在 `mode: 'redact'` 下也优先弹窗询问用户；仅当审批服务不可用或位于 turn 之外时降级为文本自动脱敏、不可脱敏附件按 `failClosedOnError` 拒绝。
- 修复 `PLACEHOLDER_HINTS` 短词子串匹配导致高熵真实密码（偶含 `here`/`null`/`pwd`/`test` 等）被误放行的问题：拆分为强标记与词边界/低熵联合判定。

### 性能优化

- 所有 token 检测器、PEM 与 URI 匹配器加入精确锚点快速预筛，普通无密钥消息极速跳过。
- `messageFindings` 对不可变字符串 `content` 启用 `WeakMap` 一级引用缓存（防止数组/对象原地修改导致漏报），并剥离缓存键中的 `messageIndex`（命中时自动重绑位置）。

## [0.6.1] - 2026-12-24

### 文档

- 随包附带本更新日志，并在 README 增加“更新说明”入口。
- 无运行时行为变更。

## [0.6.0] - 2026-12-24

### 安全修复

- 修复同一文本块命中多个凭证时只报第一条的问题；`remember: session` 改为按单条凭证指纹记忆，监听 `session/disposed` 清理已销毁会话，`agentless` 请求不记忆授权。
- 修复多类私钥/凭据漏检：加密 PEM、带 OpenPGP 头的 PGP 私钥块、JSON 转义与 Base64 错位 PEM、数据库 URI、`Authorization` 头、命令 basename/注释/重定向/解释器读取。
- 附件扫描补齐 `uri-embedded-credentials` 与 `custom-pattern`；读取瞬时失败不再缓存为空结果，复用的 findings 会重绑定当前消息位置。
- 外部取消返回 `CONTENT_GUARD_CANCELLED`，即使 `failClosedOnError: false` 也不回落 `next()`；同会话并发相同命中合并为一次弹窗，等待者各自独立取消；全部等待者取消后立即摘除共享条目。
- 超过 `TEXT_SCAN_LIMIT`（2 MiB）或 `maxFileScanBytes` 发生截断时通过告警日志记录。

### 对抗加固

- 厂商 token 原生校验（GitHub/npm Base62 CRC32、age Bech32 等）；JWT 校验 `alg` 白名单；占位符只检查随机主体，修复 `age-secret-key`、`sk_test_` 等误放行。
- 扫描前剥离 ANSI 转义与零宽字符并回映射原始偏移；弹窗与错误详情中和换行及 `⟦`/`⟧`，避免 UI 伪造。
- 自定义正则区分小常数重复与无界嵌套量词，放行 IPv4/MAC 等模式；`RegExp` 实例与 `scanRoles` 入参校验。
- `showMatchedContent: 'none'` 时缓存中不保留摘录；`'both'` 会把命中原文拼入抛出的错误消息（默认 `'popup'` 不会），已在 README 说明。
- 补充可选 `peerDependencies`（`@deepseek-ai/schemastery`）与回归测试。

## [0.5.3] - 2026-12-23

### 修复

- 消息审核缓存键加入内容 SHA-256 与 `messageIndex`，消息内容变化后重新扫描。
- 附件读取支持请求 `AbortSignal`、30 秒超时与读取上限；缓存保持有界。
- 用户自定义正则增加长度上限与嵌套量词静态检查；README 修正配置说明。
