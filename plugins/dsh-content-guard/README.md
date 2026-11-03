# dsh-content-guard

在上下文与附件发送给模型 API 之前审查内容：私钥材料、读取私钥的命令、密钥凭证与敏感文件。命中时弹窗授权，超时（默认 5 分钟）视为拒绝。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `mode` | `ask` | `ask` 弹窗授权；`block` 直接拒绝 |
| `timeoutMs` | `300000` | 授权超时（毫秒） |
| `sensitivity` | `standard` | `strict` / `standard` / `relaxed` 规则分级 |
| `showMatchedContent` | `popup` | `popup` / `both` / `none` 命中原文展示 |
| `scanRoles` | `user`, `tool`, `assistant` | 扫描的消息角色 |
| `disabledRules` | `[]` | 关闭指定规则或类别 |
| `locale` | `zh` | 文案语言 |

其余配置项（自定义规则、附件扫描上限、扫描范围等）见插件配置页。

## 安装

```bash
npm run build
```

然后安装 `dist/dsh-content-guard-0.3.2.tgz`，或：

```bash
dsh plugin --profile web add dist/dsh-content-guard-0.3.2.tgz
```

## 测试

```bash
npm test
npm run test:e2e
```
