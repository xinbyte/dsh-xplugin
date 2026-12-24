# dsh-content-guard

在上下文与附件发送给模型 API 之前审查内容：私钥材料、读取私钥的命令、密钥凭证与敏感文件。命中时弹窗授权；默认**不设超时**，一直等待人工在弹窗中确认（也可显式配置 `timeoutMs > 0` 恢复旧版“超时自动拒绝”）。

## 更新说明

当前版本 `0.7.0` 新增 `mode: 'redact'` 无痛静默脱敏模式、修复后台辅助调用（`compaction`/`session-title`）静默放行漏洞、优化短占位词边界判定、补齐 9 个国内云/Webhook/基础设施检测器并加入快速预筛与 `WeakMap` 缓存。完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 检测策略

优先精确格式，其次才用通用启发式，避免把文档、示例和代码当成凭证：

1. **厂商 token 按固定格式匹配**：AWS、阿里云（`LTAI`）、腾讯云（`AKID`）、GCP、GitHub、GitLab、Slack、飞书/钉钉/企业微信 Webhook、Stripe、OpenAI、Anthropic、OpenRouter、Groq、npm/`.npmrc`、PyPI、Hugging Face、JWT、age、Google OAuth、DigitalOcean、Shopify、SendGrid、Telegram、Twilio、Datadog、Azure、HashiCorp Vault、Tailscale、kubeconfig `client-key-data` 等，命中后再做前缀/长度/字符集/校验和校验（JWT 解码校验 header 与 payload）。
2. **通用赋值规则要求强信号**：占位符（强标记子串 + 短词词边界/低熵联合判定，避免高熵真实密码因偶含 `here`/`null`/`pwd` 漏报）、变量引用（`process.env.X`、`${VAR}`、`config.x`）、文件路径、表达式（`getToken()`、`a["b"]`）、camelCase 标识符、单词/短语、重复串、顺序串（`abcdef…`）都不会命中；剩余值再按长度与熵判断。
3. **示例白名单**：`AKIAIOSFODNN7EXAMPLE`、jwt.io 示例 JWT、`example|sample|test|changeme|xxxx` 等标记、`example.com/localhost` 等文档宿主默认放行。
4. **私钥**：必须 `BEGIN … PRIVATE KEY` + 匹配 `END` + ≥128 字符高熵正文；正文含 synthetic/fixture/placeholder 等标记的测试样本不命中。
5. **降噪与隔离**：同一凭证值在一次请求里只报一次，弹窗按厂商分组；`remember: session` 按单个凭证指纹记忆（同会话出现新密钥仍会重新弹窗，且最多保留 512 条/会话），监听 Cordis `session/disposed` 清理已销毁会话的授权缓存；`agentless` 请求绝不记忆授权；同会话并发相同命中通过单飞等待者集合合并为一次弹窗（任一等待者取消仅移出自己，全部等待者取消时才中止共享弹窗）。
6. **对抗加固与可观测性**：厂商 token 原生校验（GitHub/npm Base62 CRC32、age Bech32 等）与占位符识别；JWT 严格校验 JOSE `alg` 白名单；支持加密/OpenPGP/JSON 转义与 Base64 编码私钥及常见数据库 URI（文本与附件均扫描）；扫描前剥离 ANSI 转义与零宽字符并回映射原始偏移；弹窗与错误详情对换行与 `⟦`/`⟧` 做中和防伪造；超过 `TEXT_SCAN_LIMIT`（2 MiB）或 `maxFileScanBytes` 发生截断时会通过 `ctx.logger.warn` 记录告警；`showMatchedContent: 'both'` 会把命中原文拼入抛出的错误消息（可能进入错误日志，默认 `'popup'` 仅在弹窗展示）；外部取消统一返回 `CONTENT_GUARD_CANCELLED` 且永不回落放行。
7. **快速预筛与无痛脱敏**：所有检测器配置精确锚点快速预筛，普通无密钥文本极速跳过；历史消息对不可变字符串启用 `WeakMap` 一级引用缓存，数组/对象内容走无 `messageIndex` 依赖的内容哈希缓存并自动重绑位置；`mode: 'redact'` 在克隆消息上原地替换为**不从明文派生哈希**的不透明占位符（私钥类为 `[REDACTED:private-key-pem]`，其他规则为按请求分配的 `[REDACTED:<rule>#1]`），重叠区间按并集合并，支持结构化 `tool-call` JSON 参数键名感知脱敏，不修改原对象、不毒化会话历史（无法脱敏的敏感附件自动降级为 `ask`/`block`）。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `ask` | `ask` 弹窗授权；`redact` 静默脱敏不中断；`block` 直接拒绝 |
| `timeoutMs` | `0` | 授权超时（毫秒）：`0` = 不超时，一直等待人工确认（默认）；`>0` = 旧版行为，超时自动拒绝（5000–600000） |
| `sensitivity` | `standard` | `strict` / `standard` / `relaxed` 规则分级 |
| `ruleOverrides` | `{}` | 按规则覆盖动作：`ask` / `redact` / `block` / `off` |
| `showMatchedContent` | `popup` | `popup` / `both` / `none` 命中原文展示 |
| `scanRoles` | `user`, `tool`, `assistant` | 扫描的消息角色 |
| `skipAuxiliaryCalls` | `false` | 默认扫描压缩与标题生成等辅助调用并优先询问用户；审批不可用或位于 turn 之外时降级为文本自动脱敏、附件按 `failClosedOnError` 拒绝 |
| `disabledRules` | `[]` | 关闭指定规则或类别 |
| `disabledDetectors` | `[]` | 关闭指定厂商检测器（如 `github-token`） |
| `locale` | `zh` | 文案语言 |

其余配置项（自定义规则、附件扫描上限、扫描范围等）通过 profile 的 `cordis.patch.yml`（或插件配置文件）设置；本插件目前没有客户端配置页。自定义正则只做保守的静态检查（长度上限与嵌套量词）；像 `(a|aa)+` 这类重叠分支仍可能产生大量回溯，请避免编写复杂分支的正则。压缩（`compaction`）与标题生成（`session-title`）默认开启扫描，且在 `mode: 'redact'` 下也优先弹窗询问用户（用户拒绝即拦截，批准后按规则放行/脱敏）；仅当宿主的审批服务不可用或位于 turn 之外时，文本命中自动脱敏兜底（`mode: 'block'` 仍直接拦截），不可脱敏的敏感附件按 `failClosedOnError` 拒绝。如确需完全跳过辅助调用，可显式设置 `skipAuxiliaryCalls: true`。

授权默认一直等待人工确认：等待期间可中止会话/轮次（中止按取消处理，返回 `CONTENT_GUARD_CANCELLED`，不发送请求）；只有在显式设置 `timeoutMs > 0` 时才会超时自动拒绝。

## 安装

```bash
dsh plugin --profile web add dsh-content-guard@0.7.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-content-guard`。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
npm run test:e2e
```
