import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const SKILLS_DIR = join(PACKAGE_ROOT, 'skills')
export const PROVIDER_NAME = 'ic-skills'
/** Matches @deepseek-ai/dsh-skill BUNDLED_SKILL_RANK so project/user overrides win cleanly. */
export const BUNDLED_SKILL_RANK = 600

export const name = 'ic-skills'
export const inject = ['skills']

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
    '<!-- Runtime package paths injected by ic-skills adapter -->',
    `> **IC Skills Package Root (\`IC_SKILLS_ROOT\`)**: \`${packageRoot}\``,
    `> **Skill Directory**: \`${skillDir}\``,
    '> Resolve `engine/`, `tools/`, `shared/`, `primitives/`, and `mcp/` paths against `IC_SKILLS_ROOT` (for example `python3 "${IC_SKILLS_ROOT}/engine/env_probe.py" --json` with `IC_SKILLS_ROOT` set to the path above), and resolve `RULES.md`, `references/`, `templates/`, and `scripts/` against the Skill Directory.',
  ].join('\n')
}

export function renderPackagedBody(body, skillDir, packageRoot = PACKAGE_ROOT) {
  return `${buildRuntimePreamble(skillDir, packageRoot)}\n\n${body}`
}

function normalizeSkillFilter(rawFilter) {
  if (rawFilter === undefined || rawFilter === null) return null
  if (!Array.isArray(rawFilter)) {
    throw new TypeError('ic-skills config.skills must be an array of skill names')
  }
  const set = new Set()
  for (const item of rawFilter) {
    const skillName = String(item ?? '').trim()
    if (!SKILL_NAME_RE.test(skillName)) {
      throw new Error(`ic-skills config.skills contains invalid skill name "${skillName}"`)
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
    const skillName = String(parsed.meta.name ?? entry.name).trim()
    const description = String(parsed.meta.description ?? '').trim()
    if (skillName === '' || description === '') {
      throw new Error(`${skillPath}: frontmatter requires non-empty name and description`)
    }
    if (!SKILL_NAME_RE.test(skillName)) {
      throw new Error(`${skillPath}: frontmatter name "${skillName}" must be kebab-case`)
    }
    if (skillName !== entry.name) {
      throw new Error(`${skillPath}: frontmatter name "${skillName}" must match directory "${entry.name}"`)
    }
    if (parsed.body === '') {
      throw new Error(`${skillPath}: SKILL.md body is empty`)
    }
    const version = String(parsed.meta.version ?? '1.0.0').trim() || '1.0.0'
    const mode = String(parsed.meta.mode ?? 'unknown').trim()
    const metadata = {
      version,
      mode,
      packageRoot,
      ...(Array.isArray(parsed.meta.tools_required)
        ? { toolsRequired: parsed.meta.tools_required }
        : {}),
      ...(Array.isArray(parsed.meta.tools_optional)
        ? { toolsOptional: parsed.meta.tools_optional }
        : {}),
    }
    skills.push({
      name: skillName,
      description,
      version,
      mode,
      dir: skillDir,
      path: skillPath,
      rawBody: parsed.body,
      content: renderPackagedBody(parsed.body, skillDir, packageRoot),
      metadata,
      invocation: {
        modelInvocable: true,
        userInvocable: true,
      },
    })
  }
  if (filter !== null) {
    const known = new Set(skills.map((skill) => skill.name))
    const unknown = [...filter].filter((item) => !known.has(item)).sort()
    if (unknown.length > 0) {
      throw new Error(`ic-skills config.skills contains unknown skill(s): ${unknown.join(', ')}`)
    }
    return skills.filter((skill) => filter.has(skill.name))
  }
  return skills
}

export function createSkillProvider(options = {}) {
  const skillsDir = options.skillsDir ?? SKILLS_DIR
  const packageRoot = options.packageRoot ?? resolve(skillsDir, '..')
  const discovered = discoverSkills(skillsDir, {
    packageRoot,
    skills: options.skills,
  })

  const candidates = discovered.map((skill) => ({
    name: skill.name,
    description: skill.description,
    invocation: skill.invocation,
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: {
      kind: 'directory',
      path: skill.dir,
    },
    rank: BUNDLED_SKILL_RANK,
    path: skill.path,
    metadata: skill.metadata,
    locator: skill,
  }))

  return {
    name: PROVIDER_NAME,
    list: () => Promise.resolve(candidates),
    async get(candidate) {
      const skill = candidate.locator
      const raw = await readFile(skill.path, 'utf8')
      const parsed = parseSkillDocument(raw, skill.path)
      return {
        name: skill.name,
        description: skill.description,
        invocation: skill.invocation,
        provider: PROVIDER_NAME,
        source: 'bundled',
        resourceBase: {
          kind: 'directory',
          path: skill.dir,
        },
        path: skill.path,
        metadata: skill.metadata,
        content: renderPackagedBody(parsed.body, skill.dir, packageRoot),
      }
    },
  }
}

function registerRuntimeFallback(ctx, config) {
  const disposers = []
  try {
    for (const skill of discoverSkills(SKILLS_DIR, { skills: config?.skills })) {
      const dispose = ctx.skills.register({
        name: skill.name,
        description: skill.description,
        content: skill.content,
        source: 'runtime',
        path: skill.path,
        metadata: skill.metadata,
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
        // preserve the original registration error
      }
    }
    throw error
  }
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // best-effort cleanup while unloading
      }
    }
  }
}

export function apply(ctx, config = {}) {
  if (!ctx?.skills) {
    throw new Error('DSH plugin context does not expose ctx.skills')
  }
  if (typeof ctx.skills.registerProvider === 'function') {
    const provider = createSkillProvider({ skills: config?.skills })
    return ctx.skills.registerProvider(() => provider)
  }
  if (typeof ctx.skills.register === 'function') {
    if (typeof ctx.effect === 'function') {
      return ctx.effect(
        () => registerRuntimeFallback(ctx, config),
        'ic-skills: register packaged skills',
      )
    }
    return registerRuntimeFallback(ctx, config)
  }
  throw new Error('DSH plugin context exposes neither ctx.skills.registerProvider() nor ctx.skills.register()')
}
