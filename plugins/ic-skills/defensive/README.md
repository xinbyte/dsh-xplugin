# 防御性占位包

这些目录不是主包 `ic-skills` 的运行时依赖，只用于注册/保留易混淆的名称。每个占位包都：

- 在 `package.json` 中真实依赖主包 `ic-skills`；
- 在 README 中写明“官方防混淆占位包”，并指向主包；
- 重新导出主包的 OpenCode 入口（`.`）与 DSH 入口（`./dsh`），保持基本可运行。

2026-12-25 发布结果：

| 包名 | 状态 | 说明 |
|---|---|---|
| `ic-skills` | 已发布 `1.2.0` | 主包 |
| `icskill` | 已发布 `1.2.0` | 依赖并转发 `ic-skills@1.2.0` |
| `icskills` | 未发布 | npm 返回 `403 Package name too similar`（与 `ic-skills` 相似）；npm 建议使用 scoped 名 `@xinbyte/icskills` |
| `ic-skill` | 未发布 | npm 返回 `403 Package name too similar`（与 `icskill` 相似）；npm 建议使用 scoped 名 `@xinbyte/ic-skill` |

如需发布 scoped 版本，可复制对应目录，将 `package.json` 的 `name` 改为 npm 建议的 scoped 名称后执行 `npm publish`。
