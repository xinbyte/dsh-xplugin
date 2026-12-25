#!/usr/bin/env node

import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(PACKAGE_ROOT, 'skills')
const ALL_TARGETS = ['claude', 'cursor', 'agents', 'dsh', 'opencode']
const VALID_TARGETS = new Set([...ALL_TARGETS, 'cursor-skills'])
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const HELP = `ic-skills — zero-dependency Agent Skills installer

Usage: ic-skills [OPTIONS]

Options:
  --target TARGET    Target agent(s): dsh | opencode | agents | claude | cursor | cursor-skills | all
                     Also accepts comma-separated list, e.g. --target dsh,opencode,cursor-skills
                     (default: all = claude,cursor,agents,dsh,opencode)
  --skill NAME       Install/uninstall only the specified skill (repeatable)
  --copy             Copy skill files into target directories (default)
  --link, --symlink  Symlink skill directories to this package for live updates
  --mode MODE        Explicit copy or link mode (symlink is an alias for link)
  --dest-root DIR    Install into project-level DIR/.<target>/... instead of user home
  --list             List available skills, read/write mode, and file count
  --dry-run          Preview planned operations without modifying disk
  --uninstall        Remove installed skills (handles both copies and symlinks)
  -h, --help         Show this help message and exit

User-level default paths (respecting environment overrides):
  dsh            \${DSH_HOME:-\$HOME/.dsh}/skills/<name>
  opencode       \${XDG_CONFIG_HOME:-\$HOME/.config}/opencode/skills/<name>
  agents         \${DSH_AGENTS_HOME:-\$HOME/.agents}/skills/<name>
  claude         \$HOME/.claude/skills/<name>
  cursor         \$HOME/.cursor/rules/<name>.mdc
  cursor-skills  \$HOME/.cursor/skills/<name>

Project-level paths (when --dest-root DIR is set):
  dsh            DIR/.dsh/skills/<name>
  opencode       DIR/.opencode/skills/<name>
  agents         DIR/.agents/skills/<name>
  claude         DIR/.claude/skills/<name>
  cursor         DIR/.cursor/rules/<name>.mdc
  cursor-skills  DIR/.cursor/skills/<name>
`

function fail(message) {
  console.error(`ERROR: ${message}`)
  process.exit(1)
}

function unquote(value) {
  const trimmed = String(value ?? '').trim()
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseSkillDocument(raw, filePath) {
  const text = String(raw).replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) throw new Error(`${filePath}: missing YAML frontmatter delimited by ---`)

  const meta = {}
  let currentListKey = null
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (/^\s+-\s*/.test(line) || line.startsWith('- ')) {
      if (currentListKey !== null) {
        const item = unquote(line.replace(/^\s*-\s*/, ''))
        if (Array.isArray(meta[currentListKey])) meta[currentListKey].push(item)
      }
      continue
    }
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key === '') continue
    if (value === '') {
      meta[key] = []
      currentListKey = key
    } else if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value
        .slice(1, -1)
        .split(',')
        .map((item) => unquote(item))
        .filter((item) => item !== '')
      currentListKey = null
    } else {
      meta[key] = unquote(value)
      currentListKey = null
    }
  }

  return { meta, body: text.slice(match[0].length).trim() }
}

function isCachePath(filePath) {
  const base = basename(filePath)
  return base === '__pycache__' || ['.pyc', '.pyo'].includes(extname(filePath))
}

function countFiles(dir) {
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (isCachePath(full)) continue
    if (entry.isDirectory()) count += countFiles(full)
    else if (entry.isFile()) count += 1
  }
  return count
}

function discoverSkills() {
  if (!existsSync(SKILLS_DIR)) {
    fail(`Skill source directory missing: ${SKILLS_DIR}`)
  }
  const skills = []
  for (const entry of readdirSync(SKILLS_DIR, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const dir = join(SKILLS_DIR, entry.name)
    const skillPath = join(dir, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    const parsed = parseSkillDocument(readFileSync(skillPath, 'utf8'), skillPath)
    const name = String(parsed.meta.name ?? entry.name).trim()
    if (!SKILL_NAME_RE.test(name)) fail(`Invalid skill name '${name}' in ${skillPath}`)
    skills.push({
      name,
      description: String(parsed.meta.description ?? '').trim(),
      mode: String(parsed.meta.mode ?? 'unknown').trim() || 'unknown',
      version: String(parsed.meta.version ?? '1.0.0').trim() || '1.0.0',
      dir,
      path: skillPath,
      body: parsed.body,
      fileCount: countFiles(dir),
    })
  }
  return skills
}

function resolveTargets(raw) {
  const value = String(raw ?? '').trim()
  if (value === '') fail('--target cannot be empty')
  if (value === 'all') return [...ALL_TARGETS]
  const resolved = []
  for (const part of value.split(',')) {
    const target = part.trim()
    if (target === '') continue
    if (target === 'all') {
      for (const item of ALL_TARGETS) {
        if (!resolved.includes(item)) resolved.push(item)
      }
      continue
    }
    if (!VALID_TARGETS.has(target)) {
      fail(
        `Unsupported target '${target}'. Choose: dsh|opencode|agents|claude|cursor|cursor-skills|all`,
      )
    }
    if (!resolved.includes(target)) resolved.push(target)
  }
  if (resolved.length === 0) fail('No valid target specified')
  return resolved
}

function stripTrailingSlash(value) {
  let result = String(value)
  while (result.length > 1 && result.endsWith('/')) result = result.slice(0, -1)
  return result
}

function homeDir() {
  return stripTrailingSlash(process.env.HOME || homedir())
}

function resolveDestRoot(raw) {
  if (!raw) return undefined
  return resolve(stripTrailingSlash(raw))
}

function destinationRoot(target, destRoot) {
  if (destRoot) {
    const base = stripTrailingSlash(destRoot)
    if (target === 'cursor') return join(base, '.cursor', 'rules')
    if (target === 'cursor-skills') return join(base, '.cursor', 'skills')
    return join(base, `.${target}`, 'skills')
  }
  const home = homeDir()
  if (home === '') fail('HOME is not set; pass --dest-root DIR explicitly')
  if (target === 'dsh') {
    const dshHome = stripTrailingSlash(process.env.DSH_HOME || join(home, '.dsh'))
    return join(dshHome, 'skills')
  }
  if (target === 'opencode') {
    const configHome = stripTrailingSlash(process.env.XDG_CONFIG_HOME || join(home, '.config'))
    return join(configHome, 'opencode', 'skills')
  }
  if (target === 'agents') {
    const agentsHome = stripTrailingSlash(process.env.DSH_AGENTS_HOME || join(home, '.agents'))
    return join(agentsHome, 'skills')
  }
  if (target === 'claude') return join(home, '.claude', 'skills')
  if (target === 'cursor') return join(home, '.cursor', 'rules')
  if (target === 'cursor-skills') return join(home, '.cursor', 'skills')
  fail(`Unsupported target '${target}'`)
}

function renderCursorMdc(skill) {
  const description = String(skill.description).replaceAll('"', "'")
  return [
    '---',
    `description: "${description}"`,
    'globs: "**/*.{sv,v,svh,rdl,sdc,upf,f}"',
    'alwaysApply: false',
    '---',
    '',
    `<!-- GENERATED BY ic-skills from skills/${skill.name}/ — DO NOT EDIT DIRECTLY -->`,
    '',
    '# Authority Notice',
    `- Source of truth: \`skills/${skill.name}/SKILL.md\` and \`skills/${skill.name}/RULES.md\` (highest authority).`,
    `- Mode: \`${skill.mode}\` | Version: \`${skill.version}\``,
    '',
    skill.body,
    '',
  ].join('\n')
}

function pathExists(path) {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function removePath(path) {
  if (!pathExists(path)) return
  const stat = lstatSync(path)
  if (stat.isDirectory() && !stat.isSymbolicLink()) {
    rmSync(path, { recursive: true, force: true })
  } else {
    unlinkSync(path)
  }
}

function formatList(skills) {
  const lines = [`Available skills (${skills.length}):`]
  for (const skill of skills) {
    lines.push(
      `  - ${skill.name.padEnd(22)} ${skill.mode.padEnd(11)} ${skill.fileCount} file(s)`,
    )
  }
  return lines.join('\n')
}

function main(argv) {
  let targetArg = 'all'
  let installMode = 'copy'
  let dryRun = false
  let uninstall = false
  let listOnly = false
  let destRootArg
  const skillFilters = []

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const nextValue = (name) => {
      const value = argv[index + 1]
      if (value === undefined) fail(`${name} requires a value`)
      index += 1
      return value
    }
    if (arg === '--target') targetArg = nextValue('--target')
    else if (arg.startsWith('--target=')) targetArg = arg.slice('--target='.length)
    else if (arg === '--skill') skillFilters.push(nextValue('--skill'))
    else if (arg.startsWith('--skill=')) skillFilters.push(arg.slice('--skill='.length))
    else if (arg === '--dest-root') destRootArg = nextValue('--dest-root')
    else if (arg.startsWith('--dest-root=')) destRootArg = arg.slice('--dest-root='.length)
    else if (arg === '--copy') installMode = 'copy'
    else if (arg === '--link' || arg === '--symlink') installMode = 'link'
    else if (arg === '--mode') {
      const value = nextValue('--mode')
      if (value === 'copy' || value === 'link') installMode = value
      else if (value === 'symlink') installMode = 'link'
      else fail(`Invalid --mode '${value}' (expected copy|link)`)
    } else if (arg.startsWith('--mode=')) {
      const value = arg.slice('--mode='.length)
      if (value === 'copy' || value === 'link') installMode = value
      else if (value === 'symlink') installMode = 'link'
      else fail(`Invalid --mode '${value}' (expected copy|link)`)
    } else if (arg === '--dry-run') dryRun = true
    else if (arg === '--uninstall') uninstall = true
    else if (arg === '--list') listOnly = true
    else if (arg === '-h' || arg === '--help') {
      console.log(HELP)
      return 0
    } else {
      fail(`Unknown option: ${arg} (use --help for usage)`)
    }
  }

  const skills = discoverSkills()
  if (listOnly) {
    console.log(formatList(skills))
    return 0
  }

  const targets = resolveTargets(targetArg)
  const destRoot = resolveDestRoot(destRootArg)
  const availableNames = new Set(skills.map((skill) => skill.name))
  const filters = new Set()
  for (const rawName of skillFilters) {
    if (!SKILL_NAME_RE.test(rawName)) fail(`Invalid skill name '${rawName}'`)
    if (!availableNames.has(rawName)) {
      fail(
        `Unknown skill(s): ${rawName}. Available: ${[...availableNames].sort().join(', ')}`,
      )
    }
    filters.add(rawName)
  }
  const selected = skills.filter((skill) => filters.size === 0 || filters.has(skill.name))
  const prefix = dryRun ? '[DRY-RUN] ' : ''
  let count = 0

  for (const target of targets) {
    const destRootForTarget = destinationRoot(target, destRoot)
    for (const skill of selected) {
      const dest = target === 'cursor'
        ? join(destRootForTarget, `${skill.name}.mdc`)
        : join(destRootForTarget, skill.name)
      const label = target === 'cursor'
        ? `skills/${skill.name}/SKILL.md`
        : `skills/${skill.name}`

      if (uninstall) {
        const state = pathExists(dest) ? 'PRESENT' : 'ABSENT'
        console.log(`${prefix}REMOVE   ${dest} (${state})`)
        if (!dryRun && state === 'PRESENT') removePath(dest)
        count += 1
        continue
      }

      if (target === 'cursor') {
        console.log(`${prefix}INSTALL  ${label} -> ${dest}`)
        if (!dryRun) {
          mkdirSync(dirname(dest), { recursive: true })
          removePath(dest)
          writeFileSync(dest, renderCursorMdc(skill), 'utf8')
        }
        count += 1
        continue
      }

      if (installMode === 'link') {
        console.log(`${prefix}LINK     ${label} -> ${dest}`)
        if (!dryRun) {
          mkdirSync(dirname(dest), { recursive: true })
          removePath(dest)
          symlinkSync(skill.dir, dest, 'dir')
        }
      } else {
        console.log(`${prefix}INSTALL  ${label} -> ${dest}`)
        if (!dryRun) {
          mkdirSync(dirname(dest), { recursive: true })
          removePath(dest)
          cpSync(skill.dir, dest, {
            recursive: true,
            filter: (source) => !isCachePath(source),
          })
        }
      }
      count += 1
    }
  }

  let verb
  if (uninstall) verb = 'uninstalled'
  else if (installMode === 'link') verb = 'linked'
  else verb = 'installed'
  const modeDescription = dryRun
    ? `planned (dry-run, mode=${installMode})`
    : verb
  console.log(
    `DONE: ${count} item(s) ${modeDescription} for target(s): ${targets.join(', ')}.`,
  )
  return 0
}

process.exitCode = main(process.argv.slice(2))
