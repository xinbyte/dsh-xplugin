#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pluginsRoot = join(repoRoot, 'plugins')
const distDir = join(repoRoot, 'dist')
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const npmCacheDir = join(tmpdir(), `dsh-xplugin-npm-cache-${process.getuid?.() ?? 'user'}`)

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
let quiet = false
const log = (...args) => {
  if (!quiet) console.log(...args)
}
const note = (...args) => {
  if (!quiet) console.log(c.dim(args.join(' ')))
}

function fail(message) {
  console.error(`\n${c.red('[build] 失败：')}${message}`)
  process.exit(1)
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
}

const elapsed = (start) => `${Date.now() - start} ms`

function parseArgs(argv) {
  const options = { plugins: [], test: false, e2e: false, pack: true, clean: false, quiet: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    switch (arg) {
      case '--plugin': {
        const value = argv[index + 1]
        if (!value || value.startsWith('--')) fail('--plugin 需要跟随插件名（plugins/ 下的目录名或 package.json 的 name）')
        options.plugins.push(...value.split(',').map((item) => item.trim()).filter(Boolean))
        index += 1
        break
      }
      case '--test':
        options.test = true
        break
      case '--e2e':
        options.test = true
        options.e2e = true
        break
      case '--no-pack':
        options.pack = false
        break
      case '--clean':
        options.clean = true
        break
      case '--quiet':
        options.quiet = true
        break
      case '--help':
      case '-h':
        options.help = true
        break
      default:
        fail(`未知参数 ${arg}（用 --help 查看用法）`)
    }
  }
  if (options.clean && argv.every((arg) => arg === '--clean' || arg === '--quiet')) {

    options.cleanOnly = true
  }
  return options
}

const HELP = `dsh-xplugin 统一构建脚本

用法：
  node scripts/build.mjs [选项]

选项：
  --plugin <name>   只处理指定插件（可重复，或逗号分隔）
  --test            构建后运行插件自身的测试（scripts.test）
  --e2e             再加端到端测试（scripts.test:e2e，需要真实 dsh 进程）
  --no-pack         不生成 dist/*.tgz
  --clean           先删除 dist/ 与各插件生成物（单独使用时只清理）
  --quiet           只输出错误与摘要
  -h, --help        显示本帮助

npm 快捷命令（仓库根）：
  npm run build        构建全部插件并打包
  npm test             构建 + 全部插件测试 + 打包
  npm run test:e2e     构建 + 测试 + e2e + 打包
  npm run clean        清理 dist/ 与生成物
`

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    fail(`${path} 不是合法 JSON：${error.message}`)
  }
}

function discoverPlugins() {
  if (!existsSync(pluginsRoot)) fail(`找不到插件目录 ${pluginsRoot}`)
  const found = []
  for (const entry of readdirSync(pluginsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue
    const dir = join(pluginsRoot, entry.name)
    const manifestPath = join(dir, 'package.json')
    if (!existsSync(manifestPath)) continue
    const pkg = readJson(manifestPath)
    if (!pkg.dsh || !pkg.dsh.bundle || !pkg.dsh.bundle.patch) continue
    if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string') fail(`${manifestPath} 缺少 name 或 version`)
    if (!Array.isArray(pkg.files) || pkg.files.length === 0) fail(`${manifestPath} 缺少非空 files 字段（打包以此为准）`)
    const patchPath = join(dir, pkg.dsh.bundle.patch)
    if (!existsSync(patchPath)) fail(`${manifestPath} 的 dsh.bundle.patch 指向不存在的文件：${pkg.dsh.bundle.patch}`)
    found.push({
      dir,
      dirName: entry.name,
      pkg,
      outputs: Array.isArray(pkg.xplugin?.build?.outputs) ? pkg.xplugin.build.outputs : [],
      hostModules: Array.isArray(pkg.xplugin?.testHostModules) ? pkg.xplugin.testHostModules : [],
    })
  }
  if (found.length === 0) fail(`${pluginsRoot} 下没有找到任何 DSH bundle 插件`)
  return found
}

function selectPlugins(all, wanted) {
  if (wanted.length === 0) return all
  const selected = []
  for (const name of wanted) {
    const plugin = all.find((item) => item.dirName === name || item.pkg.name === name)
    if (!plugin) fail(`没有找到插件 ${name}（可选：${all.map((item) => item.pkg.name).join(', ')}）`)
    if (!selected.includes(plugin)) selected.push(plugin)
  }
  return selected
}

function runNpmScript(plugin, script) {
  execFileSync(npm, ['run', script], {
    cwd: plugin.dir,
    stdio: 'inherit',
    env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' },
  })
}

function hasScript(plugin, script) {
  return typeof plugin.pkg.scripts?.[script] === 'string' && plugin.pkg.scripts[script].trim().length > 0
}

function locateDshInstallDir(moduleName) {
  const candidates = []
  const usable = (dir) => Boolean(dir && existsSync(join(dir, 'node_modules', moduleName)))

  try {
    const globalRoot = execFileSync(npm, ['root', '-g'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (globalRoot) candidates.push(join(globalRoot, '@deepseek-ai', 'dsh'))
  } catch {

  }

  try {
    const dshBin = execFileSync('which', ['dsh'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (dshBin) {
      const real = realpathSync(dshBin)
      if (real.endsWith(join('lib', 'bin.js'))) candidates.push(dirname(dirname(real)))
      candidates.push(resolve(dirname(real), '..', 'lib', 'node_modules', '@deepseek-ai', 'dsh'))
    }
  } catch {

  }

  if (process.env.DSH_HOST_NODE_MODULES) {
    candidates.push(resolve(process.env.DSH_HOST_NODE_MODULES, '..'))
  }
  candidates.push('/usr/local/lib/node_modules/@deepseek-ai/dsh')

  return candidates.find(usable)
}

function ensureHostModules(plugin) {
  if (plugin.hostModules.length === 0) return
  let hostDir
  for (const moduleName of plugin.hostModules) {
    const target = join(plugin.dir, 'node_modules', moduleName)
    if (existsSync(target)) continue
    if (!hostDir) hostDir = locateDshInstallDir(moduleName)
    const source = hostDir ? join(hostDir, 'node_modules', moduleName) : undefined
    if (!source || !existsSync(source)) {
      fail(`插件 ${plugin.pkg.name} 的测试需要宿主模块 ${moduleName}，但在本机 DSH 安装目录中找不到它。
      请在装有该版本 DSH 的机器上运行，或手动执行：npm install ${moduleName}`)
    }
    mkdirSync(dirname(target), { recursive: true })
    symlinkSync(source, target, 'dir')
    note(`        已链接宿主模块 ${moduleName} → ${source}`)
  }
}

function cleanPluginArtifacts(plugin) {
  const removed = []
  for (const output of plugin.outputs) {
    const path = join(plugin.dir, output)
    if (existsSync(path)) {
      rmSync(path, { recursive: true, force: true })
      removed.push(relative(repoRoot, path))
    }
  }
  for (const moduleName of plugin.hostModules) {
    const linkPath = join(plugin.dir, 'node_modules', moduleName)
    try {
      if (lstatSync(linkPath).isSymbolicLink()) {
        rmSync(linkPath, { force: true })
        removed.push(relative(repoRoot, linkPath))
        const scopeDir = dirname(linkPath)
        if (scopeDir !== join(plugin.dir, 'node_modules') && existsSync(scopeDir) && readdirSync(scopeDir).length === 0) {
          rmSync(scopeDir, { recursive: true, force: true })
        }
        const nmDir = join(plugin.dir, 'node_modules')
        if (existsSync(nmDir) && readdirSync(nmDir).length === 0) {
          rmSync(nmDir, { recursive: true, force: true })
        }
      }
    } catch {
      // missing symlink or already cleaned
    }
  }
  return removed
}

function cleanDist() {
  if (!existsSync(distDir)) return false
  rmSync(distDir, { recursive: true, force: true })
  return true
}

function buildPlugin(plugin) {
  const start = Date.now()
  if (hasScript(plugin, 'build')) {
    log(`  ${c.cyan('构建')}  npm run build`)
    runNpmScript(plugin, 'build')
  } else if (plugin.outputs.length > 0) {
    fail(`插件 ${plugin.pkg.name} 声明了生成物 ${plugin.outputs.join(', ')}，但没有 scripts.build`)
  } else {
    note('        无构建步骤（源码即产物）')
  }
  const missing = plugin.outputs.filter((output) => !existsSync(join(plugin.dir, output)))
  if (missing.length > 0) fail(`插件 ${plugin.pkg.name} 构建后仍缺少生成物：${missing.join(', ')}`)
  return elapsed(start)
}

const FORBIDDEN_PATTERNS = [
  { pattern: /^test\//, label: 'test/' },
  { pattern: /^node_modules\//, label: 'node_modules/' },
  { pattern: /^scripts\//, label: 'scripts/' },
  { pattern: /^src\//, label: 'src/' },
  { pattern: /^reports\//, label: 'reports/' },
  { pattern: /\.tgz$/, label: 'tarball' },
]

function globToRegExp(pattern) {
  let out = '^'
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += '.*'
        i += 1
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }
  }
  out += '$'
  return new RegExp(out)
}

function checkFilesField(packageFiles, packedPaths, plugin) {
  const problems = []
  for (const rawEntry of packageFiles) {
    const entry = rawEntry.replace(/^\.\//, '').replace(/\/+$/, '')
    if (entry.startsWith('!')) continue
    if (entry === '') continue
    if (!entry.includes('*') && !entry.includes('?')) {
      const asDirectory = [...packedPaths].some((path) => path.startsWith(`${entry}/`))
      if (!packedPaths.has(entry) && !asDirectory) problems.push(rawEntry)
      continue
    }
    const matcher = globToRegExp(entry)
    const matched = [...packedPaths].some((path) => matcher.test(path))
    if (!matched) problems.push(rawEntry)
  }
  if (problems.length > 0) {
    fail(`插件 ${plugin.pkg.name} 的 tarball 缺少 package.json files 声明的路径：\n  - ${problems.join('\n  - ')}`)
  }
}

function packPlugin(plugin) {
  const start = Date.now()
  const { name, version } = plugin.pkg
  const rawDshExport = plugin.pkg.exports?.['./dsh']
  const dshExport =
    typeof rawDshExport === 'string'
      ? rawDshExport
      : typeof rawDshExport?.default === 'string'
        ? rawDshExport.default
        : undefined
  const dshEntry = dshExport ? dshExport.replace(/^\.\//, '') : 'lib/index.js'
  const required = ['package.json', 'cordis.patch.yml', dshEntry, 'README.md']
  const missing = required.filter((path) => !existsSync(join(plugin.dir, path)))
  if (missing.length > 0) fail(`插件 ${name} 缺少必需文件，无法打包：\n  - ${missing.join('\n  - ')}`)

  mkdirSync(distDir, { recursive: true })
  mkdirSync(npmCacheDir, { recursive: true })
  const tgzName = `${name}-${version}.tgz`
  const tgzPath = join(distDir, tgzName)
  if (existsSync(tgzPath)) rmSync(tgzPath, { force: true })

  let stdout
  try {
    stdout = execFileSync(npm, ['pack', '--json', '--pack-destination', distDir, '--cache', npmCacheDir], {
      cwd: plugin.dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' },
    })
  } catch (error) {
    fail(`插件 ${name} 执行 npm pack 失败：${error.message}`)
  }

  let info
  try {
    const parsed = JSON.parse(stdout)
    info = Array.isArray(parsed)
      ? parsed[0]
      : (parsed?.[name] ?? (typeof parsed?.filename === 'string' ? parsed : Object.values(parsed ?? {})[0]))
  } catch (error) {
    fail(`插件 ${name} 无法解析 npm pack --json 输出：${error.message}\n----- stdout -----\n${stdout}`)
  }
  if (!info || typeof info.filename !== 'string') fail(`插件 ${name} 的 npm pack 未返回 tarball 文件名`)
  const produced = join(distDir, info.filename)
  if (info.filename !== tgzName) fail(`插件 ${name} 的 tarball 文件名与预期不符：期望 ${tgzName}，实际 ${info.filename}`)
  if (!existsSync(produced)) fail(`插件 ${name} 的 npm pack 声称成功，但找不到 ${produced}`)

  const files = Array.isArray(info.files)
    ? info.files
        .filter((entry) => entry && typeof entry.path === 'string')
        .map((entry) => entry.path)
        .sort()
    : []
  if (files.length === 0) fail(`插件 ${name} 的 tarball 文件清单为空`)

  const packedPaths = new Set(files)
  const missingRequired = required.filter((path) => !packedPaths.has(path))
  if (missingRequired.length > 0) {
    fail(`插件 ${name} 的 tarball 缺少必需文件（检查 package.json 的 files）：\n  - ${missingRequired.join('\n  - ')}`)
  }
  checkFilesField(plugin.pkg.files, packedPaths, plugin)

  const forbidden = files.filter((path) => FORBIDDEN_PATTERNS.some(({ pattern }) => pattern.test(path)))
  if (forbidden.length > 0) {
    fail(`插件 ${name} 的 tarball 包含不应发布的文件：\n  - ${forbidden.join('\n  - ')}`)
  }

  const bytes = readFileSync(produced)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const size = statSync(produced).size
  return {
    record: {
      name,
      version,
      tarball: relative(repoRoot, produced),
      bytes: size,
      sha256,
      files: files.length,
    },
    elapsed: elapsed(start),
  }
}

function writeManifest(records, { merge = false } = {}) {
  const path = join(distDir, 'manifest.json')
  let merged = records
  if (merge && existsSync(path)) {
    try {
      const existing = JSON.parse(readFileSync(path, 'utf8'))
      if (Array.isArray(existing?.plugins)) {
        const byName = new Map(existing.plugins.map((entry) => [entry.name, entry]))
        for (const rec of records) byName.set(rec.name, rec)
        merged = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
      }
    } catch {
      // ignore corrupted existing manifest and overwrite cleanly
    }
  }
  const manifest = {
    schemaVersion: 1,
    generatedBy: 'scripts/build.mjs',
    builtAt: new Date().toISOString(),
    plugins: merged.map(({ name, version, tarball, bytes, sha256, files }) => ({ name, version, tarball, bytes, sha256, files })),
  }
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
  return path
}

function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    console.log(HELP)
    return
  }
  quiet = options.quiet

  const all = discoverPlugins()
  const plugins = selectPlugins(all, options.plugins)

  log(c.bold(`\ndsh-xplugin 构建 — ${plugins.length} 个插件：${plugins.map((item) => item.pkg.name).join(', ')}`))
  note(`  仓库：${repoRoot}`)

  if (options.clean) {
    const removed = []
    for (const plugin of all) removed.push(...cleanPluginArtifacts(plugin))
    if (cleanDist()) removed.push('dist/')
    log(`  ${c.yellow('清理')}  ${removed.length > 0 ? removed.join(', ') : '无生成物'}`)
    if (options.cleanOnly) {
      log('')
      return
    }
  }

  if (options.pack && options.plugins.length === 0 && existsSync(distDir)) {
    rmSync(distDir, { recursive: true, force: true })
  }

  const records = []
  const startedAt = Date.now()
  plugins.forEach((plugin, index) => {
    const { name, version } = plugin.pkg
    log(`\n${c.bold(`[${index + 1}/${plugins.length}] ${name}@${version}`)} ${c.dim(`(${relative(repoRoot, plugin.dir)})`)}`)

    log(`  ${c.cyan('构建')}`)
    const buildMs = buildPlugin(plugin)
    note(`        完成 ${buildMs}`)

    if (options.test) {
      if (hasScript(plugin, 'test')) {
        ensureHostModules(plugin)
        log(`  ${c.cyan('测试')}  npm test`)
        runNpmScript(plugin, 'test')
      } else {
        log(`  ${c.cyan('测试')}  ${c.yellow('跳过（未定义 scripts.test）')}`)
      }
    }

    if (options.e2e) {
      if (hasScript(plugin, 'test:e2e')) {
        log(`  ${c.cyan('E2E')}   npm run test:e2e`)
        runNpmScript(plugin, 'test:e2e')
      } else {
        note('        E2E 跳过（未定义 scripts.test:e2e）')
      }
    }

    if (options.pack) {
      log(`  ${c.cyan('打包')}`)
      const { record, elapsed: packMs } = packPlugin(plugin)
      records.push(record)
      log(`        ${c.green('✓')} ${record.tarball}  ${formatBytes(record.bytes)}  ${record.files} 个文件`)
      note(`        sha256 ${record.sha256}`)
      note(`        完成 ${packMs}`)
    }
  })

  if (options.pack && records.length === 0 && options.plugins.length === 0) {
    fail('没有生成任何 tarball')
  }
  if (options.pack && records.length > 0) {
    const manifestPath = writeManifest(records, { merge: options.plugins.length > 0 })
    log(`\n${c.green('✓')} 打包清单：${relative(repoRoot, manifestPath)}`)
  }

  log(`\n${c.green('✓')} 完成：${plugins.length} 个插件，用时 ${elapsed(startedAt)}`)
  if (records.length > 0) {
    log(`  tarball 目录：${relative(repoRoot, distDir)}/`)
    for (const record of records) log(`    - ${record.tarball}`)
  }
  log('')
}

main()
