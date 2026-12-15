# dsh-npm-registries

让 DSH 的插件管理器支持**第三方 npm 包注册表**（默认：自建 Gitea npm），
从而让放在自建注册表里的插件也能以「注册表包名」安装，并获得插件页的
自动更新检查与一键更新。

源地址、优先级、匹配规则都可以在**插件页的「配置」**里改，保存后立即生效
（不重启插件）；也可以继续写在 profile 的 `cordis.patch.yml` 里。

## 为什么需要它

DSH 只对「以包名从注册表安装」的第三方 bundle 提供版本区块与**可更新**提示；
从 tarball URL、git 地址或本地路径安装的插件不参与更新检查。

但 pnpm 的 `--registry` 是全局的，且 pnpm 11 在每次安装 / 删除前会用**当前生效
的注册表**校验 lockfile 里每个 tarball 的元数据（`ERR_PNPM_TARBALL_URL_MISMATCH`）。
如果 profile 里既有 npm 官方源的包、又有自建注册表的包：

- 直接用第三方注册表做 `--registry` 会把已有 npm 官方源依赖也拿到第三方源解析，404；
- 用 npm 官方源做默认注册表时，自建注册表的 lockfile 条目又无法通过元数据校验，
  之后任何插件安装 / 删除都会中断。

本插件的做法：

1. 在 `127.0.0.1:4781` 起一个极小的 **npm registry 元数据代理**：按包名和
   **优先级**把 `GET /<package>` 的 metadata 请求路由到自定义源或 npm 官方源，
   先问的源 404 时自动回退到另一个。
2. 对自定义源的 packument 补全 `dsh` 字段（见下节），使插件管理器能识别组合包。
3. 随包的 `cordis.patch.yml` 把这个代理设为 `plugin-manager` 的 `registry`。

于是 pnpm 始终只看到「一个注册表」（代理），既有 npm 官方源依赖照常解析和
校验，自建注册表里的包也能以注册表 spec 安装 / 更新；tarball 仍由 pnpm 从包
元数据里的 `dist.tarball` 地址直接下载。

## 在界面上配置

打开 **插件 → 已安装插件 → dsh-npm-registries → 配置**，可以修改：

- **优先级**：`自定义源优先`（默认）或 `npm 官方源优先`。
  同名包先问优先级高的源，只有它返回 404 才回退到另一个源。把官方源设为优先，
  可以避免 npm 官方版被自建源的同名包遮蔽。
- **自定义源地址**：每行一个 registry URL，按顺序尝试；留空表示只用官方源。
- **npm 官方源地址**：默认 `https://registry.npmjs.org/`。
- **适用包名（正则）**：只有匹配的包才会走自定义源，默认 `@xinb/` 与四个
  `dsh-*` 插件；不匹配的包只问官方源。
- **补全 dsh 元数据**：自定义源缺 `dsh` 字段时，按需下载 tarball 补全。

保存后 Host 侧通过 volatile 配置立即刷新路由；只有 `port`、token 这类字段仍
需要改 `cordis.patch.yml` 并重启。

## 配置项

| 项 | 默认 | 说明 |
|---|---|---|
| `port` | `4781` | 代理监听端口（仅监听 127.0.0.1）。改动后必须同步修改 `cordis.patch.yml` 里的 registry 地址 |
| `priority` | `custom` | `custom` = 自定义源优先；`official` = npm 官方源优先 |
| `customRegistries` | `['https://git.xinb.cc/api/packages/xinb/npm/']` | 自定义源地址，按数组顺序尝试；空数组表示不用自定义源 |
| `officialRegistry` | `https://registry.npmjs.org/` | npm 官方源地址（可换成镜像） |
| `match` | `^(?:@xinb/\|dsh-(?:content-guard\|ssh-key-guard\|terminal-appearance\|npm-registries)$)` | 哪些包名走自定义源（正则源码） |
| `enrich` | `true` | 是否为自定义源的 packument 补全 `dsh` 元数据 |
| `authTokenEnv` | `GITEA_TOKEN` | 读取包下载 token 的环境变量名；留空表示不读环境变量 |
| `authTokenFile` | `''` | 读取包下载 token 的文件路径；非空时在环境变量没有 token 时读取。token 不会写入日志 |

`priority`、`customRegistries`、`officialRegistry`、`match`、`enrich` 是
volatile 字段：设置页保存后原地生效。`port` 与 token 字段不是 volatile，
改动需要重启插件。

<details>
<summary>0.4.0 的 routes 配置如何迁移</summary>

0.5.0 移除了 `routes`，改用 `customRegistries` + `match` + `priority`。
旧的默认路由等价于：

```yaml
priority: custom
customRegistries:
  - https://git.xinb.cc/api/packages/xinb/npm/
match: '^(?:@xinb/|dsh-(?:content-guard|ssh-key-guard|terminal-appearance|npm-registries)$)'
enrich: true
```

如果旧配置里不同规则指向不同注册表，请拆成多个源或把 `match` 放大到所有
需要的包名——代理会按 `customRegistries` 的顺序逐个尝试，404 再换下一个。

</details>

## 为什么需要补全 `dsh`

Gitea 的 npm registry 不是原样转发 `package.json`：它在发布时把 manifest 解析进
固定的 `npm.Metadata` 结构体，读取 packument 时再由代码逐字段重建 version 对象。
因此 `dsh` 这类自定义字段不会出现在 `pnpm view` 的结果里——即使 tarball 里的
`package.json` 明确含有 `dsh.bundle`。插件管理器把 `dsh` 当作「是否组合包」的
判据，于是注册表安装 / 更新会被拒绝（“这个版本没有声明组合包”）。

代理会对自定义源的 packument 做补全：按每个版本的 `dist.tarball` 下载 tarball，
解压并读取其中的 `package/package.json`，把 `dsh` 合并回 version 对象，再返回给
pnpm。tarball 内容不可变，代理按 `dist.tarball + integrity` 做进程内缓存。
npm 官方源的 packument 自带完整 manifest，不补全。

限制与行为：

- 只有匹配 `match` 且来自 `customRegistries` 的 packument 才补全。
- latest 版本优先，单个 packument 最多补全 32 个版本；并发 4。
- 单个 tarball 限制 8 MiB（压缩后）、32 MiB（解压后），超限跳过。
- 下载失败、tarball 损坏或没有 `dsh` 时保留原 packument，不阻断安装。
- 私有注册表的 tarball 需要认证；token 只发送给**与注册表最终地址同源**的
  tarball（302 到规范域名后也按最终地址判断），不会发给其它 `dist.tarball` 主机。

## 安装

从 Gitea Packages 安装（见根 README）。建议用 tarball URL 安装本插件；安装 /
启用后代理立即生效，之后其它插件可以按包名从配置好的自定义源安装：

```bash
# 宿主停止时，或通过 Web 插件页安装
dsh plugin --profile web add dsh-content-guard@0.5.1
```

随后打开插件页即可看到注册表安装的插件「可更新」，点「更新到 x.y.z」执行
（HMR 下先卸载再安装，失败回滚）。

## 注意

- 插件必须处于启用状态（代理才在）。禁用 / 卸载本插件后 `plugin-manager` 的
  注册表恢复为 pnpm 默认值；此时若 profile 里已有自定义源 npm 包，后续 pnpm
  操作可能因 lockfile 元数据校验失败而中断。要停用它，先卸载那些包或把依赖
  换回 tarball URL。
- 代理只监听回环地址，不校验请求来源；它只转发 registry metadata 与补全所需的
  tarball 读取。
- patch 会整体替换 `plugin-manager` 行的 config。如果你在 profile 的
  `cordis.patch.yml` 再覆盖该行，你的层优先级更高，需要自行保留 `registry`
  与 `fallbackRegistries`。
- 补全依赖从注册表读取 tarball；需要认证的私有注册表请配置 token。

## 测试

```bash
npm test
```
