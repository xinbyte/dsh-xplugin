import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const PLUGIN_ID = 'ic-skills'
export const SKILLS_DIR = join(PACKAGE_ROOT, 'skills')

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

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

export function buildRuntimePreamble(skillDir, packageRoot = PACKAGE_ROOT) {
  return [
    '<!-- Runtime package paths injected by ic-skills OpenCode adapter -->',
    `> **IC Skills Package Root (\`IC_SKILLS_ROOT\`)**: \`${packageRoot}\``,
    `> **Skill Directory**: \`${skillDir}\``,
    '> Resolve `engine/`, `tools/`, `shared/`, `primitives/`, and `mcp/` paths against `IC_SKILLS_ROOT` (for example `python3 "${IC_SKILLS_ROOT}/engine/env_probe.py" --json` with `IC_SKILLS_ROOT` set to the path above), and resolve `RULES.md`, `references/`, `templates/`, and `scripts/` against the Skill Directory.',
  ].join('\n')
}

function normalizeSkillFilter(rawFilter) {
  if (rawFilter === undefined || rawFilter === null) return null
  if (!Array.isArray(rawFilter)) {
    throw new TypeError('ic-skills OpenCode plugin options.skills must be an array of skill names')
  }
  const set = new Set()
  for (const item of rawFilter) {
    const skillName = String(item ?? '').trim()
    if (!SKILL_NAME_RE.test(skillName)) {
      throw new Error(`ic-skills options.skills contains invalid skill name "${skillName}"`)
    }
    set.add(skillName)
  }
  return set
}

export function discoverSkills(skillsDir = SKILLS_DIR, options = {}) {
  if (!existsSync(skillsDir)) {
    throw new Error(`skill directory not found: ${skillsDir}`)
  }
  const packageRoot = options.packageRoot ?? resolve(skillsDir, '..')
  const filter = normalizeSkillFilter(options.skills)
  const skills = []
  for (const entry of readdirSync(skillsDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const skillDir = join(skillsDir, entry.name)
    const skillPath = join(skillDir, 'SKILL.md')
    if (!existsSync(skillPath)) continue
    const parsed = parseSkillDocument(readFileSync(skillPath, 'utf8'), skillPath)
    const name = String(parsed.meta.name ?? entry.name).trim()
    const description = String(parsed.meta.description ?? '').trim()
    if (name === '' || description === '') {
      throw new Error(`${skillPath}: frontmatter requires non-empty name and description`)
    }
    if (!SKILL_NAME_RE.test(name)) {
      throw new Error(`${skillPath}: frontmatter name "${name}" must be kebab-case`)
    }
    if (name !== entry.name) {
      throw new Error(`${skillPath}: frontmatter name "${name}" must match directory "${entry.name}"`)
    }
    if (parsed.body === '') {
      throw new Error(`${skillPath}: SKILL.md body is empty`)
    }
    skills.push({
      id: name,
      name,
      description,
      autoinvoke: true,
      version: String(parsed.meta.version ?? '1.0.0').trim() || '1.0.0',
      mode: String(parsed.meta.mode ?? 'unknown').trim(),
      dir: skillDir,
      path: skillPath,
      content: `${buildRuntimePreamble(skillDir, packageRoot)}\n\n${parsed.body}`,
    })
  }
  if (filter !== null) {
    const known = new Set(skills.map((skill) => skill.name))
    const unknown = [...filter].filter((item) => !known.has(item)).sort()
    if (unknown.length > 0) {
      throw new Error(`ic-skills options.skills contains unknown skill(s): ${unknown.join(', ')}`)
    }
    return skills.filter((skill) => filter.has(skill.name))
  }
  return skills
}

function registerSkills(ctx) {
  if (!ctx?.skill || typeof ctx.skill.transform !== 'function') {
    throw new Error('OpenCode plugin context does not expose ctx.skill.transform()')
  }
  // OpenCode v2 spec: load external data BEFORE registering the synchronous replayable transform.
  const preloadedSkills = discoverSkills(SKILLS_DIR, {
    skills: ctx.options?.skills,
  })
  return ctx.skill.transform((editor) => {
    if (!editor || typeof editor.add !== 'function') {
      throw new Error('OpenCode skill editor does not expose editor.add()')
    }
    const hasGet = typeof editor.get === 'function'
    for (const skill of preloadedSkills) {
      // Preserve project/user-level skill overrides registered earlier.
      if (hasGet && editor.get(skill.id) !== undefined) continue
      editor.add({
        id: skill.id,
        name: skill.name,
        description: skill.description,
        autoinvoke: skill.autoinvoke,
        path: skill.path,
        content: skill.content,
      })
    }
  })
}

export function createPlugin() {
  return {
    id: PLUGIN_ID,
    async setup(ctx) {
      const registration = await registerSkills(ctx)
      return async () => {
        if (registration && typeof registration.dispose === 'function') {
          await registration.dispose()
        }
      }
    },
  }
}

export default createPlugin()
