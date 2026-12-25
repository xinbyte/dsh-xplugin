# 发布到 npm 官方源

本文说明如何把 `dsh-xplugin` 里的插件发布到 <https://www.npmjs.com>（`registry.npmjs.org`），
以及发布后 DSH 用户如何安装、更新。

自建 Gitea 源的发布流程见根目录 README 的「源码构建」一节；两套发布互不影响，
可以同时存在。

> npm 的发布认证在 2025–2026 年改过：经典 token 已于 2025-12-09 全部吊销，
> `npm login` 只发 **2 小时**的会话令牌，2FA 只剩 WebAuthn（passkey / 安全密钥）。
> 网上大多数“创建 automation token”的教程已经过期，以本文和 npm 官方文档为准
> （[2FA 要求](https://docs.npmjs.com/requiring-2fa-for-package-publishing-and-settings-modification/)、
> [访问令牌](https://docs.npmjs.com/about-access-tokens)、
> [Trusted publishing](https://docs.npmjs.com/trusted-publishers)）。

## 0. 当前状态（2026-12-24 已发布）

| 包名 | 当前 latest | npm 官方源 |
|---|---|---|
| `dsh-content-guard` | 0.7.0 | 已发布（随包附带 CHANGELOG） |
| `dsh-gitea-cli` | 0.2.0 | 已发布（随包附带 CHANGELOG） |
| `dsh-ssh-key-guard` | 0.7.0 | 已发布（2026-12-26；随包附带 CHANGELOG） |
| `dsh-terminal-appearance` | 0.2.0 | 已发布（随包附带 CHANGELOG） |
| `ic-skills` | 1.2.1 | 已发布（2026-12-25；同步上游 v1.2.1：Agent Plugins 1.1.0、DSH registerProvider、OpenCode v2 与 Cursor `cursor-skills`） |

`ic-skills` 也是 DSH bundle，其 `cordis.patch.yml` 声明 `ic-skills/dsh`；其余四个包都是无 scope 的公开包，包名与 `cordis.patch.yml` 的 bundle 名一致，发布后
`dsh plugin add <包名>` 可直接按名字安装。仓库侧已经准备好发布脚本、LICENSE 和
`keywords`，`--dry-run` 全绿。`dsh-gitea-cli` 仅支持 Linux x64（`os: linux`、`cpu: x64`、
`dsh.bundle.platforms: [linux]`）；仓库公开地址为 <https://github.com/xinbyte/dsh-xplugin>（日常开发在自建 Gitea，GitHub 为同步镜像）。
首次发布时 npm 可能先显示 `0.0.0-stage` 占位版本，真实版本处理完成后会自动上线；
以 `npm view <包名> version` 为准。

### `ic-skills` 防御性占位包（2026-12-25）

- `icskill@1.2.1` 已发布：它通过 `dependencies: { "ic-skills": "1.2.1" }` 真正依赖主包，并在 README 中标明是官方防混淆占位包，入口转发主包的 OpenCode/DSH 入口。
- `icskills`、`ic-skill` 无 scope 名称被 npm 以 `403 Package name too similar` 拒绝（分别与 `ic-skills`、`icskill` 相似）；npm 建议必要时使用 `@xinbyte/icskills`、`@xinbyte/ic-skill`。本地包目录保留在 `plugins/ic-skills/defensive/`，无 scope 的相似名由 npm 策略阻止他人抢占。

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
cd <repo-root>

npm run check                 # 版本/CHANGELOG 一致性与敏感信息扫描
npm run build                 # 重新生成 dist/*.tgz 与 manifest.json
node scripts/publish-npmjs.mjs --dry-run   # 预检包名/版本 + npm 打包校验
```

`--dry-run` 会做三件事，全部通过再继续：

- 查 `registry.npmjs.org/<包名>`，确认包名归属与 `<版本>` 是否已经存在；
- 用 `npm publish --dry-run` 校验 tarball 能被 npm 接受，并打印文件数；
- 不发起真正的发布请求。

npm 不允许覆盖已发布的版本，所以每次发布前先把对应插件的
`package.json` 的 `version` 加一（并同步 README 的版本表），在 `CHANGELOG.md`
补充当前版本章节（并确认 `files` 包含 `CHANGELOG.md`），再 `npm run build`。
`npm run check` 会校验版本表、CHANGELOG 章节与打包清单是否一致。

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
npm publish ./dist/dsh-content-guard-0.7.0.tgz --registry https://registry.npmjs.org --access public
```

## 4. 发布后验证

```bash
npm view dsh-content-guard version --registry https://registry.npmjs.org
npm view dsh-content-guard@0.7.0 dsh --json --registry https://registry.npmjs.org
```

- 包页面：<https://www.npmjs.com/package/dsh-content-guard>
- npm 官方源会把完整 `package.json`（含自定义 `dsh` 字段）放进 packument，
  所以注册表安装的插件可以直接参与更新检查。

## 5. 用户怎么装

npm 官方源是默认源，直接按包名安装即可：

```bash
dsh plugin --profile web add dsh-content-guard@0.7.0
```

宿主运行中也可以在侧边栏「插件」→「添加插件」里填包名。

## 6. 版本、撤回与废弃

- 覆盖发布：不行。只能 bump `version` 重新发。
- 72 小时内、且没有其它包依赖该版本时，可以 `npm unpublish <包名>@<版本>`；
  超过时限或在被依赖时，应改用 `npm deprecate <包名>@<版本> "原因"`，再发新版本。
- 删掉整个包会破坏已安装用户，不要用 `npm unpublish <包名> --force` 做“回滚”。

## 7. 可选：CI 自动发布

npm 现在的主推方案是 **Trusted publishing**（OIDC，无长期令牌）：在 npm 包的
设置页（或 `npm trust`）把包与仓库 / workflow 绑定，CI 里用 `id-token: write`
发布，无需 `NPM_TOKEN`。要求 npm CLI ≥ 11.5.1、Node ≥ 22.14.0；目前只支持
GitHub-hosted GitHub Actions、GitLab.com shared runners、CircleCI cloud，
自托管 runner 不在支持范围。

本仓库的公开镜像在 GitHub（`https://github.com/xinbyte/dsh-xplugin`），日常开发在自建 Gitea 进行。GitHub 侧可配置 Trusted publishing；自建 Gitea 侧没有受支持的 OIDC 提供方，所以 CI 方案要么：

- 在 GitHub 镜像仓库上用 Trusted publishing；或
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

## 8. 发布清单

- [ ] 五个包的 `version` 已 bump，README 版本表同步
- [ ] `npm run build` 通过，`dist/manifest.json` 与源码版本一致
- [ ] `node scripts/publish-npmjs.mjs --dry-run` 全绿
- [ ] 工作区无未提交改动（`git status`）
- [ ] 已 `npm login`（2 小时会话内）或准备好 bypass-2FA token
- [ ] 发布后 `npm view` 能查到版本与 `dsh` 字段
