# dsh-content-guard

在上下文与附件发送给模型 API 之前审查内容：私钥材料、读取私钥的命令、密钥凭证与敏感文件。命中时弹窗授权；默认**不设超时**，一直等待人工在弹窗中确认（也可显式配置 `timeoutMs > 0` 恢复旧版“超时自动拒绝”）。

## 更新说明

当前版本 `0.6.1` 随包附带 [CHANGELOG.md](CHANGELOG.md)，无运行时行为变更。`0.6.0` 为主要安全加固版本：

- 修复同一文本块多凭证漏报与 `remember: session` 授权绕过；按单条凭证指纹记忆并监听 `session/disposed` 清理。
- 修复加密/PGP/JSON 转义 PEM、数据库 URI、`Authorization` 头、附件 URI/`custom-pattern`、命令读取等漏检。
- 外部取消统一返回 `CONTENT_GUARD_CANCELLED` 且不回落 `next()`；并发相同命中合并为一次弹窗并支持独立取消。
- 增加截断告警、ANSI/零宽字符剥离、token 校验与 UI 伪造中和。

完整变更见 [CHANGELOG.md](CHANGELOG.md)。

## 检测策略

优先精确格式，其次才用通用启发式，避免把文档、示例和代码当成凭证：

1. **厂商 token 按固定格式匹配**：AWS、GCP、GitHub、GitLab、Slack、Stripe、OpenAI、Anthropic、OpenRouter、Groq、npm、PyPI、Hugging Face、JWT、age、Google OAuth、DigitalOcean、Shopify、SendGrid、Telegram、Twilio、Datadog、Azure 等，命中后再做前缀/长度/字符集校验（JWT 解码校验 header 与 payload）。
2. **通用赋值规则要求强信号**：占位符（example/dummy/changeme/your-…）、变量引用（`process.env.X`、`${VAR}`、`config.x`）、文件路径、表达式（`getToken()`、`a["b"]`）、camelCase 标识符、单词/短语、重复串、顺序串（`abcdef…`）都不会命中；剩余值再按长度与熵判断。
3. **示例白名单**：`AKIAIOSFODNN7EXAMPLE`、jwt.io 示例 JWT、`example|sample|test|changeme|xxxx` 等标记、`example.com/localhost` 等文档宿主默认放行。
4. **私钥**：必须 `BEGIN … PRIVATE KEY` + 匹配 `END` + ≥128 字符高熵正文；正文含 synthetic/fixture/placeholder 等标记的测试样本不命中。
5. **降噪与隔离**：同一凭证值在一次请求里只报一次，弹窗按厂商分组；`remember: session` 按单个凭证指纹记忆（同会话出现新密钥仍会重新弹窗，且最多保留 512 条/会话），监听 Cordis `session/disposed` 清理已销毁会话的授权缓存；`agentless` 请求绝不记忆授权；同会话并发相同命中通过单飞等待者集合合并为一次弹窗（任一等待者取消仅移出自己，全部等待者取消时才中止共享弹窗）。
6. **对抗加固与可观测性**：厂商 token 原生校验（GitHub/npm Base62 CRC32、age Bech32 等）与占位符识别；JWT 严格校验 JOSE `alg` 白名单；支持加密/OpenPGP/JSON 转义与 Base64 编码私钥及常见数据库 URI（文本与附件均扫描）；扫描前剥离 ANSI 转义与零宽字符并回映射原始偏移；弹窗与错误详情对换行与 `⟦`/`⟧` 做中和防伪造；超过 `TEXT_SCAN_LIMIT`（2 MiB）或 `maxFileScanBytes` 发生截断时会通过 `ctx.logger.warn` 记录告警；`showMatchedContent: 'both'` 会把命中原文拼入抛出的错误消息（可能进入错误日志，默认 `'popup'` 仅在弹窗展示）；外部取消统一返回 `CONTENT_GUARD_CANCELLED` 且永不回落放行。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `ask` | `ask` 弹窗授权；`block` 直接拒绝 |
| `timeoutMs` | `0` | 授权超时（毫秒）：`0` = 不超时，一直等待人工确认（默认）；`>0` = 旧版行为，超时自动拒绝（5000–600000） |
| `sensitivity` | `standard` | `strict` / `standard` / `relaxed` 规则分级 |
| `showMatchedContent` | `popup` | `popup` / `both` / `none` 命中原文展示 |
| `scanRoles` | `user`, `tool`, `assistant` | 扫描的消息角色 |
| `skipAuxiliaryCalls` | `true` | 跳过压缩、标题生成等 turn 之外的辅助调用（无法弹窗） |
| `disabledRules` | `[]` | 关闭指定规则或类别 |
| `disabledDetectors` | `[]` | 关闭指定厂商检测器（如 `github-token`） |
| `locale` | `zh` | 文案语言 |

其余配置项（自定义规则、附件扫描上限、扫描范围等）通过 profile 的 `cordis.patch.yml`（或插件配置文件）设置；本插件目前没有客户端配置页。自定义正则只做保守的静态检查（长度上限与嵌套量词）；像 `(a|aa)+` 这类重叠分支仍可能产生大量回溯，请避免编写复杂分支的正则。压缩与标题生成发生在 turn 之外，无法弹窗，默认跳过；如需强制拦截，设 `skipAuxiliaryCalls: false` 且 `mode: block`。

授权默认一直等待人工确认：等待期间可中止会话/轮次（中止按取消处理，返回 `CONTENT_GUARD_CANCELLED`，不发送请求）；只有在显式设置 `timeoutMs > 0` 时才会超时自动拒绝。

## 安装

```bash
dsh plugin --profile web add dsh-content-guard@0.6.1
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名 `dsh-content-guard`。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
npm run test:e2e
```
