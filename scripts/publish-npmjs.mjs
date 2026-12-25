#!/usr/bin/env node

// 把 dist/ 里的插件 tarball 发布到 npm 官方源（registry.npmjs.org）。
// 与 publish-packages.mjs（Gitea）互不影响：这里不重写包名、不加 scope，
// 直接发布 npm pack 生成的 tarball，保证 registry 上的内容与 dist 完全一致。

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(repoRoot, 'dist')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const DEFAULT_REGISTRY = 'https://registry.npmjs.org'

const colorEnabled = process.stdout.isTTY === true && !process.env.NO_COLOR
const paint = (code, text) => (colorEnabled ? `\u001b[${code}m${text}\u001b[0m` : text)
const c = {
  bold: (t) => paint('1', t),
  dim: (t) => paint('2', t),
  green: (t) => paint('32', t),
  yellow: (t) => paint('33', t),
  red: (t) => paint('31', t),
  cyan: (t) => paint('36', t),
}
const log = (...args) => console.log(...args)
const note = (...args) => console.log(c.dim(args.join(' ')))

function fail(message) {
  console.error(`\n${c.red('[npm-publish] 失败：')}${message}`)
  process.exit(1)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

const HELP = `把 dist/ 里的插件 tarball 发布到 npm 官方源

用法：node scripts/publish-npmjs.mjs [选项]

选项：
  --registry <url>    注册表地址（默认 ${DEFAULT_REGISTRY}）
  --tag <name>        dist-tag（默认 latest）
  --token-env <name>  访问令牌的环境变量名（默认 NPM_TOKEN）
  --otp <code>        账号仍保留 TOTP 验证器时的一次性口令（passkey 账号请先 npm login，或用勾选 Bypass 2FA 的 token）
  --plugin <name>     只发布指定插件（可重复，或逗号分隔）
  --dry-run           只做预检并打印计划，不执行 npm publish
  --force             跳过非维护者提前中止检查
  --no-verify         发布后不校验注册表
  -h, --help          显示本帮助

包名不重写：发布名就是各插件 package.json 里的 name（无 scope）。
npm 不允许覆盖已发布版本，每次发布前必须先在 package.json 里 bump version。

令牌：<https://www.npmjs.com/settings/~/tokens> 生成（只有 granular token），权限至少
Read and write，并勾选 Bypass 2FA 才能在非交互环境发布。只通过环境变量传入，
脚本不会回显或写入磁盘。也可以先 npm login（2 小时会话）再运行，不设 NPM_TOKEN。

示例：
  npm run build
  node scripts/publish-npmjs.mjs --dry-run
  export NPM_TOKEN=<令牌>          # 或先 npm login
  node scripts/publish-npmjs.mjs
  node scripts/publish-npmjs.mjs --plugin dsh-content-guard --otp 123456
`

function parseArgs(argv) {
  const options = {
    registry: DEFAULT_REGISTRY,
    tag: 'latest',
    tokenEnv: 'NPM_TOKEN',
    otp: undefined,
    plugins: [],
    dryRun: false,
    force: false,
    verify: true,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      const value = argv[index + 1]
      if (!value || value.startsWith('--')) fail(`${arg} 需要跟随一个值`)
      index += 1
      return value
    }
    switch (arg) {
      case '--registry':
        options.registry = next()
        break
      case '--tag':
        options.tag = next()
        break
      case '--token-env':
        options.tokenEnv = next()
        break
      case '--otp':
        options.otp = next()
        break
      case '--plugin':
        options.plugins.push(...next().split(',').map((item) => item.trim()).filter(Boolean))
        break
      case '--dry-run':
        options.dryRun = true
        break
      case '--force':
        options.force = true
        break
      case '--no-verify':
        options.verify = false
        break
      case '--help':
      case '-h':
        options.help = true
        break
      default:
        fail(`未知参数 ${arg}（用 --help 查看用法）`)
    }
  }
  options.registry = options.registry.replace(/\/+$/, '')
  if (options.tag.length === 0) fail('--tag 不能为空')
  return options
}

function loadDistPlugins() {
  if (!existsSync(distDir)) fail(`找不到 ${distDir}，请先在仓库根执行 npm run build`)
  const manifestPath = join(distDir, 'manifest.json')
  if (existsSync(manifestPath)) {
    let manifest
    try {
      manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    } catch (error) {
      fail(`无法解析 ${manifestPath}：${error.message}`)
    }
    if (!Array.isArray(manifest.plugins) || manifest.plugins.length === 0) fail('dist/manifest.json 里没有插件记录')
    return manifest.plugins.map((entry) => ({
      name: entry.name,
      version: entry.version,
      file: resolve(repoRoot, entry.tarball),
      bytes: entry.bytes,
    }))
  }

  const records = readdirSync(distDir)
    .filter((file) => file.endsWith('.tgz'))
    .sort()
    .map((file) => {
      const match = file.match(/^(?<name>.+)-(?<version>\d+\.\d+\.\d+(?:[-+][^/]*)?)\.tgz$/)
      if (!match) return undefined
      return { name: match.groups.name, version: match.groups.version, file: join(distDir, file) }
    })
    .filter(Boolean)
  if (records.length === 0) fail(`${distDir} 里没有找到 <name>-<version>.tgz，请先 npm run build`)
  return records
}

function npmEnv(options, token) {
  const uid = process.getuid?.() ?? 'user'
  const env = {
    ...process.env,
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    npm_config_loglevel: 'error',
    // HOME 里的 npm 缓存可能属主不对/不可写，统一用按 UID 隔离的临时缓存，行为与 build 脚本一致。
    npm_config_cache: process.env.npm_config_cache ?? process.env.NPM_CONFIG_CACHE ?? join(tmpdir(), `dsh-xplugin-npm-cache-${uid}`),
  }
  if (token) {
    const url = new URL(options.registry)
    // npm 通过 npm_config_//host/path/:_authToken 读取动态配置；只写内存环境，不落盘。
    const authKey = `//${url.host}${url.pathname.replace(/\/?$/, '/')}:_authToken`
    env[`npm_config_${authKey}`] = token
    env.npm_config_always_auth = 'true'
  }
  if (options.otp) env.npm_config_otp = options.otp
  return env
}

function whoami(options, token) {
  try {
    return execFileSync(npm, ['whoami', '--registry', options.registry], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: npmEnv(options, token),
    }).trim()
  } catch {
    return undefined
  }
}

async function fetchPackument(name, options) {
  const response = await fetch(`${options.registry}/${encodeURIComponent(name)}`, {
    headers: { accept: 'application/json' },
  })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function fetchVersion(name, version, options) {
  const response = await fetch(`${options.registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
    headers: { accept: 'application/json' },
  })
  if (response.status === 404) return undefined
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

async function fetchVersionWithRetry(name, version, options, attempts = 5) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const data = await fetchVersion(name, version, options)
      if (data) return data
      lastError = new Error('注册表暂未查到该版本')
    } catch (error) {
      lastError = error
    }
    if (attempt < attempts) {
      const delayMs = 1000 * 2 ** (attempt - 1)
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delayMs))
    }
  }
  throw lastError ?? new Error('校验超时')
}

function publishTarball(plugin, options, token, extraArgs = []) {
  const args = [
    'publish',
    plugin.file,
    '--registry',
    options.registry,
    '--tag',
    options.tag,
    '--access',
    'public',
    ...extraArgs,
  ]
  if (options.otp) args.push('--otp', options.otp)
  return execFileSync(npm, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: npmEnv(options, token),
  })
}

function describeFailure(error) {
  const stdout = typeof error?.stdout === 'string' ? error.stdout : ''
  const stderr = typeof error?.stderr === 'string' ? error.stderr : ''
  const message = `${stdout}${stderr}`.trim()
  return message || error?.message || String(error)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return
  }

  const token = process.env[options.tokenEnv]
  let user
  if (!options.dryRun) {
    user = whoami(options, token)
    if (!user) {
      fail(`没有可用的 npm 登录态。请任选一种：
  1) 在自己的终端执行 npm login（浏览器 passkey，2 小时会话，凭据写入 ~/.npmrc）；
  2) export ${options.tokenEnv}=<npm 访问令牌> 后再运行本脚本。
      <https://www.npmjs.com/settings/~/tokens> 生成 granular token，权限 Read and write，并勾选 Bypass 2FA。
  令牌不要提交到仓库，也不要贴进聊天窗口。`)
    }
  }

  let plugins = loadDistPlugins()
  if (options.plugins.length > 0) {
    const all = plugins
    const missingNames = options.plugins.filter((name) => !all.some((plugin) => plugin.name === name))
    if (missingNames.length > 0) {
      fail(`dist 里没有找到以下插件：${missingNames.join(', ')}（可用：${all.map((p) => p.name).join(', ')}）`)
    }
    const wanted = new Set(options.plugins)
    plugins = all.filter((plugin) => wanted.has(plugin.name))
  }

  log(c.bold(`\n发布到 npm 官方源：${options.registry}（tag=${options.tag}）`))
  note(`  插件：${plugins.map((plugin) => `${plugin.name}@${plugin.version}`).join(', ')}`)
  note(`  账号：${user ?? '（dry-run 未登录校验）'}`)
  note(`  令牌：来自环境变量 ${options.tokenEnv}${token ? '（已提供，不回显）' : '（未提供，回退 npm login）'}`)
  if (options.dryRun) log(c.yellow('  dry-run：不执行 npm publish'))

  // 预检：包名占用情况与版本冲突（npm 不允许覆盖已发布版本）。
  for (const plugin of plugins) {
    if (!existsSync(plugin.file)) fail(`找不到 tarball ${plugin.file}，请先 npm run build`)

    let packument
    try {
      packument = await fetchPackument(plugin.name, options)
    } catch (error) {
      fail(`预检 ${plugin.name} 失败：${error.message}`)
    }
    if (!packument) {
      note(`  ${plugin.name} 未被占用，将首发 ${plugin.version}`)
      continue
    }
    if (packument.versions?.[plugin.version]) {
      fail(`${plugin.name}@${plugin.version} 已存在于 ${options.registry}，npm 不允许覆盖。请先 bump package.json 的 version 并重新 build。`)
    }
    const maintainers = Array.isArray(packument.maintainers) ? packument.maintainers.map((item) => item.name) : []
    if (user && maintainers.length > 0 && !maintainers.includes(user)) {
      const msg = `${plugin.name} 已存在，维护者：${maintainers.join(', ')}（当前账号 ${user} 不在其中，发布会 403）`
      if (!options.force) fail(`${msg}。如确认需强行尝试，请显式传入 --force。`)
      note(`  ${c.yellow('警告')} ${msg}`)
    } else {
      note(`  ${plugin.name} 已存在，将新增版本 ${plugin.version}`)
    }
  }

  const results = []
  for (const plugin of plugins) {
    log(`\n${c.bold(`${plugin.name}@${plugin.version}`)} ${c.dim(basename(plugin.file))} ${formatBytes(plugin.bytes)}`)
    if (options.dryRun) {
      log(`  ${c.cyan('npm publish --dry-run')} ${basename(plugin.file)} --registry ${options.registry} --tag ${options.tag}`)
      let info
      try {
        const stdout = publishTarball(plugin, options, token, ['--dry-run', '--json'])
        const parsed = JSON.parse(stdout)
        info = Array.isArray(parsed)
          ? parsed[0]
          : (parsed?.[plugin.name] ??
            (typeof parsed?.name === 'string' || typeof parsed?.filename === 'string'
              ? parsed
              : Object.values(parsed ?? {})[0]))
      } catch (error) {
        fail(`dry-run 校验 ${plugin.name}@${plugin.version} 失败：\n${describeFailure(error).slice(0, 800)}`)
      }
      const count = info?.entryCount ?? info?.files?.length
      log(`  ${c.green('✓')} 打包校验通过：${count ?? '?'} 个文件，${formatBytes(info?.size)}`)
      results.push({ plugin, dryRun: true })
      continue
    }
    try {
      publishTarball(plugin, options, token)
    } catch (error) {
      const message = describeFailure(error)
      if (/EOTP|one-time password|two-factor/i.test(message)) {
        fail(`发布被要求 2FA：先在终端 npm login（浏览器 passkey，2 小时会话）后重跑；或用勾选 Bypass 2FA 的 granular token 作为 NPM_TOKEN。--otp 只适用于仍保留 TOTP 的账号。\n${message.slice(0, 500)}`)
      }
      if (/E403|403 Forbidden|not authorized|you must be logged in|too similar/i.test(message)) {
        fail(`没有发布权限（403）。检查：令牌是否属于包维护者、是否勾选 Read and write；包名是否已被他人占用，或与现有包名过于相似（npm 会拒绝仅差大小写/标点的名字）。\n${message.slice(0, 500)}`)
      }
      if (/EPUBLISHCONFLICT|409|previously published|cannot publish over/i.test(message)) {
        log(`  ${c.yellow('已存在')} ${plugin.name}@${plugin.version}（跳过）`)
        results.push({ plugin, skipped: true })
        continue
      }
      fail(`${plugin.name}@${plugin.version} 发布失败：\n${message.slice(0, 800)}`)
    }
    log(`  ${c.green('✓')} 已发布 ${plugin.name}@${plugin.version}`)
    results.push({ plugin })
  }

  let verifyFailures = 0
  if (options.verify && !options.dryRun) {
    log(c.bold('\n校验注册表'))
    for (const result of results) {
      if (result.skipped) continue
      let published
      try {
        published = await fetchVersionWithRetry(result.plugin.name, result.plugin.version, options, 5)
      } catch (error) {
        log(`  ${c.red('校验失败')} ${result.plugin.name}@${result.plugin.version}：${error.message}`)
        verifyFailures += 1
        continue
      }
      const hasBundle = Boolean(published.dsh?.bundle?.patch)
      const hasClient = Boolean(published.dsh?.client)
      if (!hasBundle) {
        log(`  ${c.red('校验失败')} ${result.plugin.name}@${result.plugin.version}：缺少 dsh.bundle.patch 元数据`)
        verifyFailures += 1
        continue
      }
      log(`  ${c.green('✓')} ${result.plugin.name}@${result.plugin.version}（dsh 元数据在）${hasClient ? '，含 client' : ''}`)
      note(`       https://www.npmjs.com/package/${result.plugin.name}/v/${result.plugin.version}`)
    }
  }

  if (options.dryRun) {
    log(`\n${c.green('✓')} dry-run 完成：${results.filter((item) => item.dryRun).length} 个预检通过（未执行发布）`)
  } else {
    log(`\n${c.green('✓')} 完成：${results.filter((item) => !item.skipped && !item.dryRun).length} 个发布，${results.filter((item) => item.skipped).length} 个跳过`)
  }
  log('')
  if (verifyFailures > 0) {
    fail(`发布后校验有 ${verifyFailures} 项未通过，请检查注册表状态`)
  }
}

main().catch((error) => fail(error?.stack ?? String(error)))
