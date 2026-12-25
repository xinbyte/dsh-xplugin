import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const name = 'ic-skills'
export const inject = ['skills']
export const SKILLS_DIR = join(PACKAGE_ROOT, 'skills')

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

export function parseSkillDocument(raw, filePath = '<skill>') {
  const text = String(raw).replace(/^\uFEFF/, '')
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) {
    throw new Error(`${filePath}: missing YAML frontmatter delimited by ---`)
  }

  const fields = {}
  let currentListKey = null
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    if (/^\s+-\s*/.test(line) || line.startsWith('- ')) {
      if (currentListKey === null) continue
      const item = unquote(line.replace(/^\s*-\s*/, ''))
      if (Array.isArray(fields[currentListKey])) fields[currentListKey].push(item)
      continue
    }
    const separator = line.indexOf(':')
    if (separator < 0) continue
    const key = line.slice(0, separator).trim()
    const value = line.slice(separator + 1).trim()
    if (key === '') continue
    if (value === '') {
      fields[key] = []
      currentListKey = key
    } else if (value.startsWith('[') && value.endsWith(']')) {
      fields[key] = value
        .slice(1, -1)
        .split(',')
        .map((item) => unquote(item))
        .filter((item) => item !== '')
      currentListKey = null
    } else {
      fields[key] = unquote(value)
      currentListKey = null
    }
  }

  const body = text.slice(match[0].length).trim()
  return { meta: fields, body }
}

export function discoverSkills(skillsDir = SKILLS_DIR) {
  if (!existsSync(skillsDir)) {
    throw new Error(`skill directory not found: ${skillsDir}`)
  }
  const skills = []
  for (const entry of readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const skillDir = join(skillsDir, entry.name)
    const skillPath = join(skillDir, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    const parsed = parseSkillDocument(readFileSync(skillPath, 'utf8'), skillPath)
    const skillName = String(parsed.meta.name ?? entry.name).trim()
    const description = String(parsed.meta.description ?? '').trim()
    if (skillName === '' || description === '') {
      throw new Error(`${skillPath}: frontmatter requires non-empty name and description`)
    }
    if (skillName !== entry.name) {
      throw new Error(`${skillPath}: frontmatter name "${skillName}" must match directory "${entry.name}"`)
    }
    if (parsed.body === '') {
      throw new Error(`${skillPath}: SKILL.md body is empty`)
    }
    const mode = String(parsed.meta.mode ?? 'unknown').trim()
    skills.push({
      name: skillName,
      description,
      mode,
      dir: skillDir,
      path: skillPath,
      content: parsed.body,
      invocation: {
        modelInvocable: true,
        userInvocable: true,
      },
    })
  }
  return skills
}

function registerPackagedSkills(ctx) {
  if (!ctx?.skills || typeof ctx.skills.register !== 'function') {
    throw new Error('DSH plugin context does not expose ctx.skills.register()')
  }
  const disposers = []
  try {
    for (const skill of discoverSkills()) {
      const dispose = ctx.skills.register({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        source: 'runtime',
        path: skill.path,
        resourceBase: {
          kind: 'directory',
          path: skill.dir,
        },
        invocation: skill.invocation,
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // keep the original registration error
      }
    }
    throw error
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // best-effort cleanup while the plugin unloads
      }
    }
  }
}

export function apply(ctx) {
  const dispose = ctx.effect(
    () => registerPackagedSkills(ctx),
    'ic-skills: register packaged skills',
  )
  return dispose
}
