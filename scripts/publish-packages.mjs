#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const distDir = join(repoRoot, 'dist')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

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
  console.error(`\n${c.red('[publish] 失败：')}${message}`)
  process.exit(1)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

const HELP = `把 dist/ 里的插件 tarball 发布到兼容 Gitea / Forgejo 的包注册表

用法：node scripts/publish-packages.mjs [选项]

选项：
  --host <url>        注册表地址（必填，也可通过环境变量 GITEA_HOST 提供）
  --owner <name>      仓库属主（默认 xinb）
  --type <kind>       generic | npm | both（默认 generic）
  --scope <name>      npm 包 scope（默认与 owner 相同）
  --token-env <name>  访问令牌的环境变量名（默认 GITEA_TOKEN）
  --plugin <name>     只发布指定插件（可重复，或逗号分隔）
  --insecure          跳过 TLS 证书校验（自签证书，仅限内网）
  --dry-run           只打印计划，不发请求
  --no-verify         上传后不校验
  -h, --help          显示本帮助

令牌：Gitea「设置 → 应用 → 生成令牌」，勾选 write:package（必要时加 read:package）；
只通过环境变量传入，脚本不会回显或写入磁盘。

示例：
  npm run build
  export GITEA_TOKEN=<令牌>
  node scripts/publish-packages.mjs --dry-run
  node scripts/publish-packages.mjs --type both --insecure
`

function parseArgs(argv) {
  const options = {
    host: process.env.GITEA_HOST ?? '',
    owner: 'xinb',
    type: 'generic',
    scope: undefined,
    tokenEnv: 'GITEA_TOKEN',
    plugins: [],
    insecure: false,
    dryRun: false,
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
      case '--host':
        options.host = next()
        break
      case '--owner':
        options.owner = next()
        break
      case '--type': {
        const value = next()
        if (!['generic', 'npm', 'both'].includes(value)) fail('--type 只支持 generic / npm / both')
        options.type = value
        break
      }
      case '--scope':
        options.scope = next()
        break
      case '--token-env':
        options.tokenEnv = next()
        break
      case '--plugin':
        options.plugins.push(...next().split(',').map((item) => item.trim()).filter(Boolean))
        break
      case '--insecure':
        options.insecure = true
        break
      case '--dry-run':
        options.dryRun = true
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
  options.host = options.host.replace(/\/+$/, '')
  options.scope = options.scope ?? options.owner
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
      sha256: entry.sha256,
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

function genericUrl(options, plugin) {
  const fileName = basename(plugin.file)
  return `${options.host}/api/packages/${encodeURIComponent(options.owner)}/generic/${encodeURIComponent(plugin.name)}/${encodeURIComponent(plugin.version)}/${encodeURIComponent(fileName)}`
}

async function publishGeneric(plugin, options, token) {
  const url = genericUrl(options, plugin)
  const label = `${plugin.name}@${plugin.version}（generic）`
  if (options.dryRun) {
    log(`  ${c.cyan('PUT')}  ${url}`)
    note(`       上传 ${basename(plugin.file)}，${formatBytes(plugin.bytes)}`)
    return { ok: true, url, dryRun: true }
  }
  const body = readFileSync(plugin.file)
  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `token ${token}`,
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.length),
    },
    body,
  })
  const text = await response.text().catch(() => '')
  if (response.status === 409) {
    log(`  ${c.yellow('已存在')} ${label}（409，跳过；如需覆盖请先在 Packages 页删除）`)
    return { ok: true, url, skipped: true }
  }
  if (!response.ok) {
    fail(`${label} 上传失败：HTTP ${response.status}\n${text.slice(0, 500)}`)
  }
  log(`  ${c.green('✓')} ${label}  ${formatBytes(plugin.bytes)}`)
  note(`       ${url}`)
  return { ok: true, url }
}

function npmRegistryUrl(options) {
  return `${options.host}/api/packages/${encodeURIComponent(options.owner)}/npm/`
}

function npmAuthEnv(options, token) {
  const registryHost = options.host.replace(/^https?:\/\//, '')
  const authKey = `//${registryHost}/api/packages/${options.owner}/npm/:_authToken`
  const env = {
    ...process.env,
    [`npm_config_${authKey}`]: token,
    npm_config_always_auth: 'true',
    npm_config_update_notifier: 'false',
    npm_config_fund: 'false',
    npm_config_audit: 'false',
    // HOME 里的 npm 缓存可能属主不对/不可写；与 build / publish-npmjs 保持一致。
    npm_config_cache: process.env.npm_config_cache ?? process.env.NPM_CONFIG_CACHE ?? join(tmpdir(), `dsh-xplugin-npm-cache-${process.getuid?.() ?? 'user'}`),
  }
  if (options.insecure) env.npm_config_strict_ssl = 'false'
  return env
}

function stageNpmPackage(plugin, options) {
  const stagingRoot = mkdtempSync(join(tmpdir(), 'dsh-xplugin-publish-'))
  execFileSync('tar', ['-xzf', plugin.file, '-C', stagingRoot], { cwd: stagingRoot, stdio: 'inherit' })
  const packageDir = join(stagingRoot, 'package')
  const manifestPath = join(packageDir, 'package.json')
  if (!existsSync(manifestPath)) fail(`${basename(plugin.file)} 内没有 package/package.json，不是合法的 npm 包`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const publishedName = options.scope === 'none' ? manifest.name : `@${options.scope}/${manifest.name}`
  manifest.name = publishedName
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  return { stagingRoot, packageDir, publishedName }
}

async function publishNpm(plugin, options, token) {
  const registry = npmRegistryUrl(options)
  const { stagingRoot, packageDir, publishedName } = stageNpmPackage(plugin, options)
  try {
    if (options.dryRun) {
      log(`  ${c.cyan('npm publish')} ${publishedName}@${plugin.version} → ${registry}`)
      note(`       工作目录：${packageDir}（解包自 ${basename(plugin.file)}）`)
      return { ok: true, url: registry, name: publishedName, dryRun: true }
    }
    const env = npmAuthEnv(options, token)
    let stdout
    try {
      stdout = execFileSync(npm, ['publish', '--registry', registry, '--access', 'public', '--json'], {
        cwd: packageDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      })
    } catch (error) {

      const message = `${error.stdout ?? ''}${error.stderr ?? ''}${error.message ?? ''}`
      if (/EPUBLISHCONFLICT|409|already exists|previously published/i.test(message)) {
        log(`  ${c.yellow('已存在')} ${publishedName}@${plugin.version}（npm，跳过）`)
        return { ok: true, url: registry, name: publishedName, skipped: true }
      }
      fail(`${publishedName}@${plugin.version} 发布失败：\n${message.slice(0, 800)}`)
    }
    let info
    try {
      info = JSON.parse(stdout)
    } catch {
      info = undefined
    }
    log(`  ${c.green('✓')} ${publishedName}@${plugin.version}（npm）`)
    note(`       ${registry}`)
    if (info && info.id) note(`       id ${info.id}`)
    return { ok: true, url: registry, name: publishedName }
  } finally {
    try {
      rmSync(stagingRoot, { recursive: true, force: true })
    } catch {

    }
  }
}

async function verifyGeneric(plugin, options, token) {
  const url = `${options.host}/api/v1/packages/${encodeURIComponent(options.owner)}/generic/${encodeURIComponent(plugin.name)}/${encodeURIComponent(plugin.version)}`
  const response = await fetch(url, { headers: { Authorization: `token ${token}` } })
  if (!response.ok) {
    log(`  ${c.yellow('校验未通过')} ${plugin.name}@${plugin.version} → HTTP ${response.status}（${url}）`)
    return false
  }
  const data = await response.json().catch(() => undefined)
  const files = Array.isArray(data?.files) ? data.files.map((item) => item.name ?? item) : []
  log(`  ${c.green('✓')} 校验 ${plugin.name}@${plugin.version}${files.length ? `（${files.join(', ')}）` : ''}`)
  return true
}

async function verifyNpm(plugin, options, token, publishedName) {
  const url = `${npmRegistryUrl(options)}${publishedName}`
  const response = await fetch(url, { headers: { Authorization: `token ${token}` } })
  if (!response.ok) {
    log(`  ${c.yellow('校验未通过')} ${publishedName}@${plugin.version} → HTTP ${response.status}`)
    return false
  }
  log(`  ${c.green('✓')} 校验 ${publishedName}@${plugin.version}（npm packument 可读）`)
  return true
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return
  }
  if (!options.host) {
    fail('缺少 --host（也可通过环境变量 GITEA_HOST 提供）')
  }

  const token = process.env[options.tokenEnv]
  if (!options.dryRun && !token) {
    fail(`环境变量 ${options.tokenEnv} 为空。请先创建包注册表访问令牌（write:package），然后：
      export ${options.tokenEnv}=<令牌>
    令牌不要提交到仓库，也不要贴进聊天窗口。`)
  }
  if (options.insecure) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
    log(c.yellow('⚠ 已跳过 TLS 证书校验（--insecure，仅限内网自签证书环境）'))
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

  log(c.bold(`\n发布到包注册表：${options.host}（owner=${options.owner}，type=${options.type}）`))
  note(`  插件：${plugins.map((plugin) => `${plugin.name}@${plugin.version}`).join(', ')}`)
  note(`  令牌：来自环境变量 ${options.tokenEnv}${token ? `（长度 ${token.length}，不回显）` : '（dry-run 未提供）'}`)
  if (options.dryRun) log(c.yellow('  dry-run：不发起任何请求'))

  const wantGeneric = options.type === 'generic' || options.type === 'both'
  const wantNpm = options.type === 'npm' || options.type === 'both'
  const results = []

  for (const plugin of plugins) {
    log(`\n${c.bold(`${plugin.name}@${plugin.version}`)} ${c.dim(basename(plugin.file))}`)
    if (wantGeneric) {
      const result = await publishGeneric(plugin, options, token)
      results.push({ plugin, kind: 'generic', ...result })
    }
    if (wantNpm) {
      const result = await publishNpm(plugin, options, token)
      results.push({ plugin, kind: 'npm', ...result })
      if (options.verify && !options.dryRun && result.name) {
        await verifyNpm(plugin, options, token, result.name)
      }
    }
    if (options.verify && !options.dryRun && wantGeneric) {
      await verifyGeneric(plugin, options, token)
    }
  }

  log(`\n${c.green('✓')} 完成：${results.filter((item) => !item.skipped).length} 个上传，${results.filter((item) => item.skipped).length} 个已存在跳过`)
  if (!options.dryRun) {
    log(`  包页面：${options.host}/${options.owner}/-/packages`)
    const genericResults = results.filter((item) => item.kind === 'generic' && item.url)
    for (const item of genericResults) log(`    ${item.plugin.name}@${item.plugin.version}：${item.url}`)
    if (wantNpm) {
      log(
        options.scope === 'none'
          ? '  npm 包（--scope none，保留原始包名）：'
          : `  npm 包（已重写 scope 为 @${options.scope}）：`,
      )
      for (const item of results.filter((entry) => entry.kind === 'npm' && entry.name)) {
        log(`    ${item.name}@${item.plugin.version}`)
      }
    }
  }
  log('')
}

main().catch((error) => fail(error?.stack ?? String(error)))
