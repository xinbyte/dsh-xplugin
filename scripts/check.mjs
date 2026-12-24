#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pluginsRoot = join(repoRoot, 'plugins')

const errors = []

// 1) 版本一致性校验：plugins/*/package.json ↔ plugins/*/README.md ↔ README.md ↔ docs/npm-publish.md
const rootReadmePath = join(repoRoot, 'README.md')
const publishDocPath = join(repoRoot, 'docs', 'npm-publish.md')
const rootReadme = existsSync(rootReadmePath) ? readFileSync(rootReadmePath, 'utf8') : ''
const publishDoc = existsSync(publishDocPath) ? readFileSync(publishDocPath, 'utf8') : ''

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const pluginEntries = []

for (const entry of readdirSync(pluginsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
  if (!entry.isDirectory()) continue
  const pkgPath = join(pluginsRoot, entry.name, 'package.json')
  if (!existsSync(pkgPath)) continue
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
  const { name, version } = pkg
  pluginEntries.push({ dir: entry.name, name, version })
  const reName = escapeRe(name)

  const pluginReadmePath = join(pluginsRoot, entry.name, 'README.md')
  if (existsSync(pluginReadmePath)) {
    const readme = readFileSync(pluginReadmePath, 'utf8')
    const installMatch = new RegExp(`add\\s+${reName}@([0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?)`).exec(readme)
    if (!installMatch) {
      errors.push(`plugins/${entry.name}/README.md 缺少 "${name}@${version}" 安装示例`)
    } else if (installMatch[1] !== version) {
      errors.push(`plugins/${entry.name}/README.md 版本不一致：README 为 ${installMatch[1]}，package.json 为 ${version}`)
    }
    if (!readme.includes('CHANGELOG.md')) {
      errors.push(`plugins/${entry.name}/README.md 缺少 CHANGELOG.md 入口`)
    }
  }

  const changelogPath = join(pluginsRoot, entry.name, 'CHANGELOG.md')
  if (!existsSync(changelogPath)) {
    errors.push(`plugins/${entry.name}/CHANGELOG.md 缺失`)
  } else {
    const changelog = readFileSync(changelogPath, 'utf8')
    if (!new RegExp(`^##\\s+\\[?${escapeRe(version)}\\]?(?:\\s|$)`, 'm').test(changelog)) {
      errors.push(`plugins/${entry.name}/CHANGELOG.md 缺少当前版本 ${version} 的章节`)
    }
  }
  if (!Array.isArray(pkg.files) || !pkg.files.includes('CHANGELOG.md')) {
    errors.push(`plugins/${entry.name}/package.json 的 files 未包含 CHANGELOG.md`)
  }

  const rootMatch = new RegExp(`\\|\\s*(?:\\[${reName}\\]\\([^)]*\\)|${reName})\\s*\\|\\s*([0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?)\\s*\\|`).exec(rootReadme)
  if (!rootMatch) {
    errors.push(`README.md 版本表缺少 ${name}`)
  } else if (rootMatch[1] !== version) {
    errors.push(`README.md 版本表不一致：${name} 表中为 ${rootMatch[1]}，package.json 为 ${version}`)
  }

  const rootInstallMatch = new RegExp(`${reName}@([0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?)`).exec(rootReadme)
  if (rootInstallMatch && rootInstallMatch[1] !== version) {
    errors.push(`README.md 安装命令不一致：${name} 为 ${rootInstallMatch[1]}，package.json 为 ${version}`)
  }

  const publishMatch = new RegExp(`\\|\\s*\`${reName}\`\\s*\\|\\s*([0-9]+\\.[0-9]+\\.[0-9]+(?:[-+][A-Za-z0-9.-]+)?)\\s*\\|`).exec(publishDoc)
  if (!publishMatch) {
    errors.push(`docs/npm-publish.md 版本表缺少 ${name}`)
  } else if (publishMatch[1] !== version) {
    errors.push(`docs/npm-publish.md 版本表不一致：${name} 表中为 ${publishMatch[1]}，package.json 为 ${version}`)
  }
}

// 2) 敏感信息泄露扫描（运行时拼接字面量，避免检查脚本自身误报）
const FORBIDDEN_LITERALS = [
  { label: '内网 IP', value: ['192', '168', '2', '222'].join('.') },
  { label: '宿主私有路径', value: ['', 'data', 'dsh', 'home', ''].join('/') },
  { label: 'Gitea 令牌路径', value: ['', 'data', 'dsh', 'home', '.gitea-token'].join('/') },
]
const IGNORED_DIRS = new Set(['.git', 'dist', 'node_modules', '.tmp', 'tmp'])
const TEXT_EXT_RE = /\.(?:mjs|cjs|js|ts|json|md|yml|yaml|sh|svg|css|txt)$/i

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(full)
      continue
    }
    if (entry.name === 'AGENTS.local.md') continue
    if (!entry.isFile()) continue
    const rel = relative(repoRoot, full)
    if (rel.startsWith('plugins/dsh-gitea-cli/bin/')) continue
    if (rel.startsWith('plugins/dsh-terminal-appearance/vendor/')) continue
    if (!TEXT_EXT_RE.test(entry.name) && entry.name !== '.gitignore') continue
    let size
    try {
      size = statSync(full).size
    } catch {
      continue
    }
    if (size > 1024 * 1024) continue
    let content
    try {
      content = readFileSync(full, 'utf8')
    } catch {
      continue
    }
    for (const item of FORBIDDEN_LITERALS) {
      if (content.includes(item.value)) {
        errors.push(`发现疑似敏感硬编码（${item.label}）：${rel}`)
      }
    }
  }
}

walk(repoRoot)

if (errors.length > 0) {
  console.error('[check] 校验失败：')
  for (const err of errors) console.error(`  - ${err}`)
  process.exit(1)
}

console.log(
  `[check] PASS  plugins=${pluginEntries.map((p) => `${p.name}@${p.version}`).join(', ')}  leakScan=clean`,
)
