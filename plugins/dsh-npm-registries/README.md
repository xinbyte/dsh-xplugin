# dsh-npm-registries

让 DSH 的插件管理器支持**第三方 npm 包注册表**（默认：Gitea npm registry），
从而让放在自建注册表里的插件也能以「注册表包名」安装，并获得插件页的
自动更新检查与一键更新。

## 为什么需要它

DSH 只对「以包名从注册表安装」的第三方 bundle 提供版本区块与**可更新**提示；
从 tarball URL、git 地址或本地路径安装的插件不参与更新检查。

但 pnpm 的 `--registry` 是全局的，且 pnpm 11 在每次安装 / 删除前会用**当前生效
的注册表**校验 lockfile 里每个 tarball 的元数据（`ERR_PNPM_TARBALL_URL_MISMATCH`）。
如果 profile 里既有 npm 官方源的包、又有 Gitea npm 的包：

- 直接用第三方注册表做 `--registry` 会把已有 npm 官方源依赖也拿到第三方源解析，404；
- 用 npm 官方源做默认注册表时，Gitea 包的 lockfile 条目又无法通过元数据校验，
  之后任何插件安装 / 删除都会中断。

本插件的做法：

1. 在 `127.0.0.1:4781` 起一个极小的 **npm registry 元数据代理**：按包名把
   `GET /<package>` 的 metadata 请求路由到对应注册表，命中的第三方包优先问
   Gitea npm，其余问 npm 官方源；上游 404 时自动回退到 npm 官方源。
2. 随包的 `cordis.patch.yml` 把这个代理设为 `plugin-manager` 的 `registry`。

于是 pnpm 始终只看到「一个注册表」（代理），既有 npm 官方源依赖照常解析和
校验，Gitea npm 里的包也能以注册表 spec 安装 / 更新；tarball 仍由 pnpm 从包
元数据里的 `dist.tarball` 地址（Gitea / npm 官方源）直接下载。

## 配置

| 项 | 默认 | 说明 |
|---|---|---|
| `port` | `4781` | 代理监听端口（仅监听 127.0.0.1）。改动后必须同步修改 `cordis.patch.yml` 里的 registry 地址 |
| `fallbackRegistry` | `https://registry.npmjs.org/` | 没有路由命中的包使用的注册表，也是路由注册表 404 时的兜底 |
| `routes` | Gitea 路由（见下） | 路由规则：`match` 为正则源码，`registry` 为目标注册表 |

默认路由：

```js
[
  { match: '^@xinb\\/', registry: 'https://git.xinb.cc/api/packages/xinb/npm/' },
  {
    match: '^dsh-(content-guard|ssh-key-guard|terminal-appearance|npm-registries)$',
    registry: 'https://git.xinb.cc/api/packages/xinb/npm/',
  },
]
```

新增自己的第三方包时，在插件详情页的配置里追加一条 `routes` 即可（正则匹配
包名）。代理只做元数据转发，不做缓存，也不代理 tarball。

## 安装

从 Gitea Packages 安装（见根 README）。建议用 tarball URL 安装本插件；安装 /
启用后代理立即生效，之后其它插件可以按包名从 Gitea npm 安装：

```bash
# 宿主停止时，或通过 Web 插件页安装
dsh plugin --profile web add dsh-content-guard@0.5.0
```

随后打开插件页即可看到注册表安装的插件「可更新」，点「更新到 x.y.z」执行
（HMR 下先卸载再安装，失败回滚）。

## 注意

- 插件必须处于启用状态（代理才在）。禁用 / 卸载本插件后 `plugin-manager` 的
  注册表恢复为 pnpm 默认值；此时若 profile 里已有 Gitea npm 包，后续 pnpm
  操作可能因 lockfile 元数据校验失败而中断。要停用它，先卸载那些包或把依赖
  换回 tarball URL。
- 代理只监听回环地址，不校验请求来源；它只转发公开的 registry metadata，
  不持有凭据。
- patch 会整体替换 `plugin-manager` 行的 config。如果你在 profile 的
  `cordis.patch.yml` 再覆盖该行，你的层优先级更高，需要自行保留 `registry`
  与 `fallbackRegistries`。
- 需要认证的私有注册表暂未支持（上游请求不带凭据）。

## 测试

```bash
npm test
```
