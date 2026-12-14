# 发布到 npm 官方源

本文说明如何把 `dsh-xplugin` 里的插件发布到 <https://www.npmjs.com>（`registry.npmjs.org`），
以及发布后 DSH 用户如何安装、更新。

Gitea 内网源的发布流程见根目录 README 的「源码构建」一节；两套发布互不影响，
可以同时存在。

> npm 的发布认证在 2025–2026 年改过：经典 token 已于 2025-12-09 全部吊销，
> `npm login` 只发 **2 小时**的会话令牌，2FA 只剩 WebAuthn（passkey / 安全密钥）。
> 网上大多数“创建 automation token”的教程已经过期，以本文和 npm 官方文档为准
> （[2FA 要求](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/)、
> [访问令牌](https://docs.npmjs.com/about-access-tokens)、
> [Trusted publishing](https://docs.npmjs.com/trusted-publishers)）。

## 0. 当前状态（2026-12-14 核实）

| 包名 | 版本 | npm 官方源 |
|---|---|---|
| `dsh-content-guard` | 0.5.0 | 未占用（404） |
| `dsh-ssh-key-guard` | 0.5.0 | 未占用（404） |
| `dsh-terminal-appearance` | 0.1.2 | 未占用（404） |
| `dsh-npm-registries` | 0.5.1 | 未占用（404） |

四个包都是无 scope 的公开包，包名与 `cordis.patch.yml` 的 bundle 名一致，发布后
`dsh plugin add <包名>` 可直接按名字安装。仓库侧已经准备好发布脚本、LICENSE 和
`keywords`，`--dry-run` 全绿。

## 1. 一次性准备

1. 注册 / 登录 <https://www.npmjs.com>，**验证邮箱**（未验证不能发布）。
2. 添加 **passkey 或安全密钥**（Touch ID / Face ID / Windows Hello / 硬件密钥）。
   npm 的 2FA 现在只支持 WebAuthn；新建 TOTP 验证器已被关闭。所有包发布都要求
   2FA，或使用勾选了 **Bypass 2FA** 的 granular token。
3. 选择一种发布凭据：
   - **人工发布（最简单）**：在终端执行 `npm login`，浏览器里用 passkey 确认，
     拿到 2 小时会话令牌，存在 `~/.npmrc`。登录后 2 小时内发布即可。
   - **脚本 / 非交互发布**：在 <https://www.npmjs.com/settings/~/tokens> 创建
     **Granular Access Token**：权限 `Read and write`，Packages 选
     `All packages`（首次发布的新包在逐包选择里可能还选不到），勾选
     **Bypass 2FA**，有效期尽量短。
     注意 Bypass 2FA 是给自动化留的兼容口子，npm 正在逐步收紧，不要长期保存。

> 令牌等同于账号密码：不要提交到仓库、不要写进 README/issue、不要贴进聊天窗口。
> 本仓库的脚本只从环境变量读取，不回显、不落盘。

## 2. 发布前检查

```bash
cd /data/dsh/home/dsh-set-workstation

npm run build                 # 重新生成 dist/*.tgz 与 manifest.json
node scripts/publish-npmjs.mjs --dry-run   # 预检包名/版本 + npm 打包校验
```

`--dry-run` 会做三件事，全部通过再继续：

- 查 `registry.npmjs.org/<包名>`，确认包名归属与 `<版本>` 是否已经存在；
- 用 `npm publish --dry-run` 校验 tarball 能被 npm 接受，并打印文件数；
- 不发起真正的发布请求。

npm 不允许覆盖已发布的版本，所以每次发布前先把对应插件的
`package.json` 的 `version` 加一（并同步 README 的版本表），再 `npm run build`。

## 3. 发布

```bash
# 先在终端登录（浏览器 passkey，2 小时会话）
npm login

# 然后立刻发布
node scripts/publish-npmjs.mjs
```

如果用的是 bypass-2FA 的 granular token（适合脚本 / CI）：

```bash
export NPM_TOKEN=<令牌>
node scripts/publish-npmjs.mjs
```

- 只发某一个：`node scripts/publish-npmjs.mjs --plugin dsh-content-guard`
- 发 beta：先把版本改成 `x.y.z-beta.1`，再 `--tag beta`（避免污染 `latest`）
- `--otp` 只有在账号还保留 TOTP 验证器时才有意义；passkey 不能折算成 OTP，
  所以看到 2FA 报错时应重新 `npm login`，或改用 bypass-2FA token。

脚本逐个 `npm publish <dist 里的 tgz>`，保持 registry 上的内容与 `dist/` 完全一致
（不重新打包、不改包名）。发布完会回读
`https://registry.npmjs.org/<包名>/<版本>`，确认版本存在且 `dsh.bundle` /
`dsh.client` 元数据在——这两项是 DSH 识别组合包、检查更新的依据。

如果只想手工发：

```bash
npm publish ./dist/dsh-content-guard-0.5.0.tgz --registry https://registry.npmjs.org --access public
```

## 4. 发布后验证

```bash
npm view dsh-content-guard version --registry https://registry.npmjs.org
npm view dsh-content-guard@0.5.0 dsh --json --registry https://registry.npmjs.org
```

- 包页面：<https://www.npmjs.com/package/dsh-content-guard>
- npm 官方源会把完整 `package.json`（含自定义 `dsh` 字段）放进 packument，
  所以**不需要** `dsh-npm-registries` 的元数据补全代理，更新检查也能正常工作。

## 5. 用户怎么装

npm 官方源是默认源，直接按包名安装即可：

```bash
dsh plugin --profile web add dsh-content-guard@0.5.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名。

## 6. 与 Gitea / dsh-npm-registries 的关系（重要）

`dsh-npm-registries` 0.5.0 的默认 `match` 仍覆盖这些 `dsh-*` 包名，且默认
**自定义源（Gitea）优先**。一旦公网用户装了该插件，这些名字就会被 Gitea 的
影子包盖住：轻则装到旧版本，重则在 Gitea 不可达时直接失败。

0.5.0 起可以在插件页直接改「优先级 / 自定义源 / 匹配规则」，公开发布到 npm
官方源之后需要二选一：

- 在插件页把优先级改成「npm 官方源优先」，或清空自定义源、把 `match` 缩到
  只覆盖确实在自建源的包；或
- 明确把它定位成内网用户专用插件，公网 README 里不要推荐安装。

另外，内网 Gitea 上已发布的同版本包不要删除，否则 `dsh-npm-registries` 的
lockfile 校验会失败（见该插件 README）。

## 7. 版本、撤回与废弃

- 覆盖发布：不行。只能 bump `version` 重新发。
- 72 小时内、且没有其它包依赖该版本时，可以 `npm unpublish <包名>@<版本>`；
  超过时限或在被依赖时，应改用 `npm deprecate <包名>@<版本> "原因"`，再发新版本。
- 删掉整个包会破坏已安装用户，不要用 `npm unpublish <包名> --force` 做“回滚”。

## 8. 可选：CI 自动发布

npm 现在的主推方案是 **Trusted publishing**（OIDC，无长期令牌）：在 npm 包的
设置页（或 `npm trust`）把包与仓库 / workflow 绑定，CI 里用 `id-token: write`
发布，无需 `NPM_TOKEN`。要求 npm CLI ≥ 11.5.1、Node ≥ 22.14.0；目前只支持
GitHub-hosted GitHub Actions、GitLab.com shared runners、CircleCI cloud，
自托管 runner 不在支持范围。

本仓库目前在内网 Gitea，没有受支持的 OIDC 提供方，所以 CI 方案要么：

- 把仓库镜像到 GitHub 再用 Trusted publishing；或
- 用有效期很短的 granular token（勾选 Bypass 2FA）存进 CI secret，
  发布后立即吊销。

```yaml
permissions:
  contents: read
  id-token: write          # Trusted publishing 需要
steps:
  - uses: actions/checkout@v4
  - uses: actions/setup-node@v4
    with:
      node-version: 24
      registry-url: https://registry.npmjs.org
  - run: npm ci && npm run build
  - run: node scripts/publish-npmjs.mjs
```

Trusted publishing 时不要给脚本传 `NPM_TOKEN`，npm 会用 OIDC 换短时凭据。

## 9. 发布清单

- [ ] 四个包的 `version` 已 bump，README 版本表同步
- [ ] `npm run build` 通过，`dist/manifest.json` 与源码版本一致
- [ ] `node scripts/publish-npmjs.mjs --dry-run` 全绿
- [ ] 工作区无未提交改动（`git status`）
- [ ] 已 `npm login`（2 小时会话内）或准备好 bypass-2FA token
- [ ] 发布后 `npm view` 能查到版本与 `dsh` 字段
- [ ] 需要时在 `dsh-npm-registries` 插件页调整优先级 / 自定义源 / `match`
