# dsh-content-guard

在上下文与附件发送给模型 API 之前审查内容：私钥材料、读取私钥的命令、密钥凭证与敏感文件。命中时弹窗授权；默认**不设超时**，一直等待人工在弹窗中确认（也可显式配置 `timeoutMs > 0` 恢复旧版“超时自动拒绝”）。

## 检测策略

优先精确格式，其次才用通用启发式，避免把文档、示例和代码当成凭证：

1. **厂商 token 按固定格式匹配**：AWS、GCP、GitHub、GitLab、Slack、Stripe、OpenAI、Anthropic、OpenRouter、Groq、npm、PyPI、Hugging Face、JWT、age、Google OAuth、DigitalOcean、Shopify、SendGrid、Telegram、Twilio、Datadog、Azure 等，命中后再做前缀/长度/字符集校验（JWT 解码校验 header 与 payload）。
2. **通用赋值规则要求强信号**：占位符（example/dummy/changeme/your-…）、变量引用（`process.env.X`、`${VAR}`、`config.x`）、文件路径、表达式（`getToken()`、`a["b"]`）、camelCase 标识符、单词/短语、重复串、顺序串（`abcdef…`）都不会命中；剩余值再按长度与熵判断。
3. **示例白名单**：`AKIAIOSFODNN7EXAMPLE`、jwt.io 示例 JWT、`example|sample|test|changeme|xxxx` 等标记、`example.com/localhost` 等文档宿主默认放行。
4. **私钥**：必须 `BEGIN … PRIVATE KEY` + 匹配 `END` + ≥128 字符高熵正文；正文含 synthetic/fixture/placeholder 等标记的测试样本不命中。
5. **降噪**：同一凭证值在一次请求里只报一次，弹窗按厂商分组；`remember: session` 下批准过的值不再重复询问。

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

其余配置项（自定义规则、附件扫描上限、扫描范围等）见插件配置页。压缩与标题生成发生在 turn 之外，无法弹窗，默认跳过；如需强制拦截，设 `skipAuxiliaryCalls: false` 且 `mode: block`。

授权默认一直等待人工确认：等待期间可中止会话/轮次（中止按取消处理，不发送请求）；只有在显式设置 `timeoutMs > 0` 时才会超时自动拒绝。

## 安装

```bash
# npm 官方源（首发后可用）
dsh plugin --profile web add dsh-content-guard@0.5.2

# 自建 Gitea 的 tarball
dsh plugin --profile web add https://git.ixinb.com/api/packages/xinb/generic/dsh-content-guard/0.5.2/dsh-content-guard-0.5.2.tgz
```

发布到 npm 官方源之前的安装方式见仓库根 README。

## 测试

以下测试命令只在源码仓库内可用；npm 发布包不包含 `test/`。

```bash
npm test
npm run test:e2e
```
