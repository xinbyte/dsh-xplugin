# icskills — ic-skills 官方防御性占位包

本包是 **npm 主包 [`ic-skills`](https://www.npmjs.com/package/ic-skills)** 的官方防混淆 / 防抢注占位包，不是独立实现。

- 它通过 `"dependencies": { "ic-skills": "1.2.1" }` 真正依赖主包，并重新导出主包的 OpenCode 插件入口（`.`）与 DSH 入口（`./dsh`）。
- 安装本包即可获得完整的主包功能与 13 个数字 IC 前端设计 Agent Skills；请优先直接安装 `ic-skills`。
- 维护仓库：<https://github.com/xinbyte/dsh-xplugin/tree/main/plugins/ic-skills>；主包文档：<https://sinkagi.com/zh/ic-skills/>。

```sh
npm install ic-skills
# 或使用本占位包（等价转发，依赖主包）：
npm install icskills
```
