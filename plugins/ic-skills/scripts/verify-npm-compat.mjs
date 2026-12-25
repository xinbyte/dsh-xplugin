#!/usr/bin/env node

import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  lstatSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(ROOT, 'skills')
const AGENT_PLUGIN_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
const CLAUDE_PLUGIN_SCHEMA = 'https://www.schemastore.org/claude-code-plugin-manifest.json'
const EXPECTED_SKILL_NAMES = [
  'fe-bus-protocol',
  'fe-cdc-rdc-review',
  'fe-csr-rdl',
  'fe-diagram-wave',
  'fe-lint-gate',
  'fe-lowpower-upf',
  'fe-review-handoff',
  'fe-rtl-design',
  'fe-sdc-intent',
  'fe-soc-integrate',
  'fe-spec-arch',
  'fe-synth-readiness',
  'fe-unit-smoke-tb',
]
const REQUIRED_PACKAGE_FILES = [
  'skills/',
  'shared/',
  'primitives/',
  'engine/',
  'tools/',
  'mcp/',
  'adapters/',
  'bin/',
  'install.sh',
  'INSTALL.md',
  'plugin.json',
  '.claude-plugin/',
  'cordis.patch.yml',
  'LICENSE',
  'README.md',
]
const AGENT_PLUGIN_ALLOWED_KEYS = new Set([
  '$schema',
  'name',
  'displayName',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'privacyPolicyUrl',
  'termsOfServiceUrl',
  'keywords',
  'extensions',
])
const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const PLUGIN_NAME_RE = /^(?!.*(?:--|\.\.))[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/
const failures = []
const passes = []

function check(condition, message) {
  if (condition) {
    passes.push(message)
    return true
  }
  failures.push(message)
  return false
}

function readJson(file, label) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    check(false, `${label}: invalid JSON (${error.message})`)
    return undefined
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isInsideRoot(file, root = ROOT) {
  const resolved = resolve(file)
  const resolvedRoot = resolve(root)
  return resolved === resolvedRoot || resolved.startsWith(`${resolvedRoot}/`)
}

function validateAgentPluginManifest(manifest, packageJson) {
  check(isPlainObject(manifest), 'plugin.json: top-level value must be an object')
  if (!isPlainObject(manifest)) return

  for (const key of Object.keys(manifest)) {
    check(AGENT_PLUGIN_ALLOWED_KEYS.has(key), `plugin.json: unknown top-level field "${key}" is not allowed`)
  }
  check(
    manifest.$schema === AGENT_PLUGIN_SCHEMA,
    `plugin.json: $schema must be ${AGENT_PLUGIN_SCHEMA}`,
  )
  check(typeof manifest.name === 'string', 'plugin.json: name must be a string')
  if (typeof manifest.name === 'string') {
    check(
      manifest.name.length >= 1 && manifest.name.length <= 64,
      'plugin.json: name length must be 1..64',
    )
    check(PLUGIN_NAME_RE.test(manifest.name), 'plugin.json: name violates Agent Plugins naming rules')
  }
  for (const key of [
    'displayName',
    'version',
    'description',
    'homepage',
    'repository',
    'license',
    'privacyPolicyUrl',
    'termsOfServiceUrl',
  ]) {
    if (manifest[key] !== undefined) {
      check(typeof manifest[key] === 'string', `plugin.json: ${key} must be a string`)
    }
  }
  if (manifest.author !== undefined) {
    check(isPlainObject(manifest.author), 'plugin.json: author must be an object')
    if (isPlainObject(manifest.author)) {
      for (const key of Object.keys(manifest.author)) {
        check(
          ['name', 'email', 'url'].includes(key),
          `plugin.json: author.${key} is not an allowed field`,
        )
      }
      for (const key of ['name', 'email', 'url']) {
        if (manifest.author[key] !== undefined) {
          check(typeof manifest.author[key] === 'string', `plugin.json: author.${key} must be a string`)
        }
      }
    }
  }
  if (manifest.keywords !== undefined) {
    check(Array.isArray(manifest.keywords), 'plugin.json: keywords must be an array')
    if (Array.isArray(manifest.keywords)) {
      check(
        manifest.keywords.every((item) => typeof item === 'string'),
        'plugin.json: keywords must contain only strings',
      )
    }
  }
  if (manifest.extensions !== undefined) {
    check(isPlainObject(manifest.extensions), 'plugin.json: extensions must be an object')
    if (isPlainObject(manifest.extensions)) {
      check(
        Object.values(manifest.extensions).every((value) => isPlainObject(value)),
        'plugin.json: every extension namespace value must be an object',
      )
    }
  }
  check(
    manifest.name === packageJson.name,
    `plugin.json: name must match package.json name "${packageJson.name}"`,
  )
  check(
    manifest.version === packageJson.version,
    `plugin.json: version must match package.json version "${packageJson.version}"`,
  )
  check(!existsSync(join(ROOT, 'mcp.json')), 'plugin.json: pure-skills package must not contain root mcp.json')
  check(
    !manifest.skills && !manifest.mcpServers,
    'plugin.json: portable Agent Plugins manifest must not use client-specific skills/mcpServers fields',
  )
}

function validateClaudeManifest(manifest, packageJson) {
  check(isPlainObject(manifest), '.claude-plugin/plugin.json: top-level value must be an object')
  if (!isPlainObject(manifest)) return
  check(manifest.$schema === CLAUDE_PLUGIN_SCHEMA, `.claude-plugin/plugin.json: $schema must be ${CLAUDE_PLUGIN_SCHEMA}`)
  check(manifest.name === packageJson.name, '.claude-plugin/plugin.json: name must match package.json')
  check(manifest.version === packageJson.version, '.claude-plugin/plugin.json: version must match package.json')
  check(typeof manifest.description === 'string' && manifest.description.length > 0, '.claude-plugin/plugin.json: description is required')
  const skillPaths = Array.isArray(manifest.skills) ? manifest.skills : [manifest.skills]
  check(skillPaths.length > 0 && skillPaths.every((value) => typeof value === 'string'), '.claude-plugin/plugin.json: skills must declare at least one path')
  for (const value of skillPaths) {
    if (typeof value !== 'string') continue
    check(value.startsWith('./'), `.claude-plugin/plugin.json: skills path "${value}" must start with ./`)
    const resolved = resolve(ROOT, value)
    check(isInsideRoot(resolved), `.claude-plugin/plugin.json: skills path "${value}" escapes plugin root`)
    check(existsSync(resolved) && statSync(resolved).isDirectory(), `.claude-plugin/plugin.json: skills path "${value}" must be an existing directory`)
    if (existsSync(resolved) && resolved !== SKILLS_DIR) {
      check(
        readdirSync(resolved, { withFileTypes: true }).some(
          (entry) => entry.isDirectory() && existsSync(join(resolved, entry.name, 'SKILL.md')),
        ),
        `.claude-plugin/plugin.json: skills path "${value}" contains skill folders`,
      )
    }
  }
  check(
    !existsSync(join(ROOT, '.mcp.json')) && !existsSync(join(ROOT, 'hooks', 'hooks.json')),
    'Claude manifest: pure-skills package must not contain MCP or hook components',
  )
}

function validateCordisPatch(packageJson) {
  const patchPath = join(ROOT, 'cordis.patch.yml')
  check(existsSync(patchPath), 'cordis.patch.yml: file exists')
  if (!existsSync(patchPath)) return
  const text = readFileSync(patchPath, 'utf8')
  check(/- insert\s*:/.test(text), 'cordis.patch.yml: uses the Cordis insert patch form')
  check(/-\s*id:\s*ic-skills\b/.test(text), 'cordis.patch.yml: inserts plugin row id ic-skills')
  check(
    new RegExp(
      `(?:-\\s*)?name:\\s*${packageJson.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/dsh\\b`,
    ).test(text),
    'cordis.patch.yml: row name points at <pkg-name>/dsh',
  )
  check(
    packageJson.dsh?.bundle?.patch === './cordis.patch.yml',
    'package.json: dsh.bundle.patch must point to ./cordis.patch.yml',
  )
  check(
    typeof packageJson.engines?.dsh === 'string' && packageJson.engines.dsh.length > 0,
    'package.json: engines.dsh must declare the supported DSH range',
  )
  check(
    packageJson.exports?.['./dsh'] === './adapters/dsh.mjs',
    'package.json: exports["./dsh"] must map to ./adapters/dsh.mjs',
  )
  check(
    packageJson.exports?.['./cordis.patch.yml'] === './cordis.patch.yml',
    'package.json: exports["./cordis.patch.yml"] must map to ./cordis.patch.yml',
  )
}

function validatePackageJson(packageJson) {
  check(isPlainObject(packageJson), 'package.json: top-level value must be an object')
  if (!isPlainObject(packageJson)) return
  check(packageJson.type === 'module', 'package.json: type must be module')
  check(packageJson.name === 'ic-skills', 'package.json: name must be ic-skills')
  check(packageJson.version === '1.2.0', 'package.json: version must be 1.2.0')
  check(
    isPlainObject(packageJson.dependencies) && Object.keys(packageJson.dependencies).length === 0,
    'package.json: dependencies must be exactly {}',
  )
  check(
    packageJson.peerDependencies?.['@opencode/plugin'] === '^2.6.7',
    'package.json: peerDependencies must declare @opencode/plugin ^2.6.7',
  )
  check(
    packageJson.peerDependencies?.['@deepseek-ai/cordis'] === '^4.2.1',
    'package.json: peerDependencies must declare @deepseek-ai/cordis ^4.2.1',
  )
  for (const peer of ['@opencode/plugin', '@deepseek-ai/cordis']) {
    check(
      packageJson.peerDependenciesMeta?.[peer]?.optional === true,
      `package.json: peerDependenciesMeta["${peer}"].optional must be true`,
    )
  }
  check(
    packageJson.exports?.['.'] === './adapters/opencode.mjs',
    'package.json: exports["."] must map to ./adapters/opencode.mjs',
  )
  check(
    packageJson.bin?.['ic-skills'] === './bin/ic-skills.mjs',
    'package.json: bin.ic-skills must map to ./bin/ic-skills.mjs',
  )
  check(
    Array.isArray(packageJson.files) &&
      REQUIRED_PACKAGE_FILES.every((entry) => packageJson.files.includes(entry)),
    'package.json: files must explicitly include every required package asset',
  )
  check(packageJson.files?.includes('CHANGELOG.md'), 'package.json: files must include CHANGELOG.md')
  const binPath = join(ROOT, 'bin', 'ic-skills.mjs')
  if (existsSync(binPath)) {
    const source = readFileSync(binPath, 'utf8')
    check(source.startsWith('#!/usr/bin/env node\n'), 'bin/ic-skills.mjs: first line must be #!/usr/bin/env node')
    check((statSync(binPath).mode & 0o111) !== 0, 'bin/ic-skills.mjs: must be executable')
  } else {
    check(false, 'bin/ic-skills.mjs: file exists')
  }
}

function validateSkills() {
  const manifest = readJson(join(ROOT, 'skills-manifest.json'), 'skills-manifest.json')
  if (isPlainObject(manifest)) {
    check(manifest.skill_count === 13, 'skills-manifest.json: skill_count must be 13')
    check(Array.isArray(manifest.skills) && manifest.skills.length === 13, 'skills-manifest.json: must list 13 skills')
    const names = Array.isArray(manifest.skills) ? manifest.skills.map((item) => item.name).sort() : []
    check(
      JSON.stringify(names) === JSON.stringify(EXPECTED_SKILL_NAMES),
      'skills-manifest.json: skill names must match the 13 expected front-end skills',
    )
  }
  const dirs = existsSync(SKILLS_DIR)
    ? readdirSync(SKILLS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    : []
  check(JSON.stringify(dirs) === JSON.stringify(EXPECTED_SKILL_NAMES), `skills/: must contain exactly the 13 expected skills (found ${dirs.length})`)
  for (const name of EXPECTED_SKILL_NAMES) {
    const dir = join(SKILLS_DIR, name)
    check(existsSync(join(dir, 'SKILL.md')), `skills/${name}/SKILL.md: exists`)
    check(existsSync(join(dir, 'RULES.md')), `skills/${name}/RULES.md: exists`)
    check(existsSync(join(dir, 'references')) && existsSync(join(dir, 'templates')), `skills/${name}/references and templates: exist`)
    const source = existsSync(join(dir, 'SKILL.md')) ? readFileSync(join(dir, 'SKILL.md'), 'utf8') : ''
    check(source.startsWith('---\n'), `skills/${name}/SKILL.md: starts with YAML frontmatter`)
    check(source.includes(`\nname: ${name}\n`), `skills/${name}/SKILL.md: frontmatter name matches directory`)
    check(SKILL_NAME_RE.test(name), `skills/${name}: kebab-case directory name`)
  }
}

function validateAdapterIsolation(relativeFile, forbiddenSpecifier) {
  const file = join(ROOT, relativeFile)
  check(existsSync(file), `${relativeFile}: file exists`)
  if (!existsSync(file)) return ''
  const source = readFileSync(file, 'utf8')
  const importSpecifiers = [...source.matchAll(/^\s*import\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]/gm)].map(
    (match) => match[1],
  )
  check(
    importSpecifiers.every((specifier) => specifier.startsWith('node:') || specifier.startsWith('.')),
    `${relativeFile}: imports only Node built-ins or local modules`,
  )
  check(
    !source.includes(forbiddenSpecifier),
    `${relativeFile}: must not import or reference ${forbiddenSpecifier}`,
  )
  return source
}

async function validateAdapters() {
  validateAdapterIsolation('adapters/opencode.mjs', '@deepseek-ai/cordis')
  validateAdapterIsolation('adapters/dsh.mjs', '@opencode/plugin')

  const stamp = Date.now()
  const opencode = await import(`${pathToFileURL(join(ROOT, 'adapters', 'opencode.mjs')).href}?v=${stamp}`)
  const dsh = await import(`${pathToFileURL(join(ROOT, 'adapters', 'dsh.mjs')).href}?v=${stamp}`)

  check(opencode.default?.id === 'ic-skills', 'adapters/opencode.mjs: default export has id ic-skills')
  check(typeof opencode.default?.setup === 'function', 'adapters/opencode.mjs: default export exposes setup(ctx)')

  const added = []
  let disposed = false
  const opencodeContext = {
    skill: {
      async transform(callback) {
        const entries = new Map()
        const editor = {
          list: () => [...entries.values()],
          get: (id) => entries.get(id),
          add: (skill) => {
            if (entries.has(skill.id)) throw new Error(`duplicate skill ${skill.id}`)
            entries.set(skill.id, skill)
          },
          update: (id, updater) => {
            const current = entries.get(id)
            if (!current) throw new Error(`unknown skill ${id}`)
            const draft = structuredClone(current)
            updater(draft)
            entries.set(id, draft)
          },
          remove: (id) => entries.delete(id),
        }
        callback(editor)
        added.splice(0, added.length, ...entries.values())
        return {
          async dispose() {
            disposed = true
            added.length = 0
          },
        }
      },
    },
  }
  const opencodeCleanup = await opencode.default.setup(opencodeContext)
  check(added.length === 13, `adapters/opencode.mjs: registers all 13 skills (registered ${added.length})`)
  check(
    JSON.stringify(added.map((skill) => skill.id).sort()) === JSON.stringify(EXPECTED_SKILL_NAMES),
    'adapters/opencode.mjs: registered skill ids match the 13 expected skills',
  )
  check(
    added.every(
      (skill) =>
        typeof skill.name === 'string' &&
        typeof skill.description === 'string' &&
        skill.description.length > 0 &&
        typeof skill.content === 'string' &&
        skill.content.length > 0 &&
        isAbsolute(skill.path) &&
        existsSync(skill.path) &&
        !skill.content.startsWith('---'),
    ),
    'adapters/opencode.mjs: every skill has description, absolute existing path, and body-only content',
  )
  await opencodeCleanup?.()
  check(disposed, 'adapters/opencode.mjs: cleanup disposes the skill transform registration')

  check(dsh.name === 'ic-skills', 'adapters/dsh.mjs: exports plugin name ic-skills')
  check(Array.isArray(dsh.inject) && dsh.inject.includes('skills'), 'adapters/dsh.mjs: inject includes skills')
  check(typeof dsh.apply === 'function', 'adapters/dsh.mjs: exports apply(ctx)')

  const registrations = []
  const dshContext = {
    effect(callback) {
      return callback()
    },
    skills: {
      register(skill) {
        registrations.push(skill)
        return () => {
          const index = registrations.indexOf(skill)
          if (index >= 0) registrations.splice(index, 1)
        }
      },
    },
    logger: { warn() {} },
  }
  const dshCleanup = dsh.apply(dshContext)
  check(registrations.length === 13, `adapters/dsh.mjs: registers all 13 skills (registered ${registrations.length})`)
  check(
    JSON.stringify(registrations.map((skill) => skill.name).sort()) ===
      JSON.stringify(EXPECTED_SKILL_NAMES),
    'adapters/dsh.mjs: registered skill names match the 13 expected skills',
  )
  check(
    registrations.every(
      (skill) =>
        typeof skill.description === 'string' &&
        skill.description.length > 0 &&
        typeof skill.content === 'string' &&
        skill.content.length > 0 &&
        isAbsolute(skill.path) &&
        existsSync(skill.path) &&
        skill.resourceBase?.kind === 'directory' &&
        existsSync(skill.resourceBase.path),
    ),
    'adapters/dsh.mjs: every skill has description, content, absolute path, and resourceBase directory',
  )
  if (typeof dshCleanup === 'function') dshCleanup()
  check(registrations.length === 0, 'adapters/dsh.mjs: cleanup disposes all registered skills')
}

function validateCli() {
  const cli = join(ROOT, 'bin', 'ic-skills.mjs')
  const listOutput = execFileSync(process.execPath, [cli, '--list'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  check(listOutput.includes('Available skills (13):'), 'CLI --list: reports 13 skills')
  for (const name of EXPECTED_SKILL_NAMES) {
    check(listOutput.includes(name), `CLI --list: includes ${name}`)
  }

  const dryRunOutput = execFileSync(process.execPath, [cli, '--target', 'all', '--dry-run'], {
    cwd: ROOT,
    encoding: 'utf8',
  })
  check(dryRunOutput.includes('DONE: 65 item(s) planned (dry-run, mode=copy)'), 'CLI --target all --dry-run: plans 65 installs')
  for (const target of ['claude', 'cursor', 'agents', 'dsh', 'opencode']) {
    check(dryRunOutput.includes(`target(s): ${['claude', 'cursor', 'agents', 'dsh', 'opencode'].join(', ')}`) || dryRunOutput.includes(target), `CLI --target all --dry-run: includes ${target}`)
  }

  const tempRoot = mkdtempSync(join(tmpdir(), 'ic-skills-cli-'))
  try {
    const installOutput = execFileSync(
      process.execPath,
      [cli, '--target', 'dsh', '--dest-root', tempRoot, '--copy'],
      { cwd: ROOT, encoding: 'utf8' },
    )
    check(installOutput.includes('DONE: 13 item(s) installed'), 'CLI --copy --dest-root: installs 13 skills')
    for (const name of EXPECTED_SKILL_NAMES) {
      check(existsSync(join(tempRoot, '.dsh', 'skills', name, 'SKILL.md')), `CLI --copy: installed skills/${name}/SKILL.md`)
    }
    const uninstallOutput = execFileSync(
      process.execPath,
      [cli, '--target', 'dsh', '--dest-root', tempRoot, '--uninstall'],
      { cwd: ROOT, encoding: 'utf8' },
    )
    check(uninstallOutput.includes('DONE: 13 item(s) uninstalled'), 'CLI --uninstall: removes 13 skills')
    for (const name of EXPECTED_SKILL_NAMES) {
      check(!existsSync(join(tempRoot, '.dsh', 'skills', name)), `CLI --uninstall: removed skills/${name}`)
    }
  } finally {
    rmSync(tempRoot, { recursive: true, force: true })
  }

  const linkRoot = mkdtempSync(join(tmpdir(), 'ic-skills-cli-link-'))
  try {
    execFileSync(
      process.execPath,
      [cli, '--target', 'agents', '--dest-root', linkRoot, '--link'],
      { cwd: ROOT, encoding: 'utf8' },
    )
    const linked = join(linkRoot, '.agents', 'skills', 'fe-spec-arch')
    check(
      linked.startsWith(linkRoot) && lstatSync(linked).isSymbolicLink(),
      'CLI --link: creates symlinks',
    )
  } finally {
    rmSync(linkRoot, { recursive: true, force: true })
  }
}

function npmPackDryRun() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
  const cache = join(tmpdir(), `ic-skills-npm-cache-${process.getuid?.() ?? 'user'}`)
  mkdirSync(cache, { recursive: true })
  let stdout
  try {
    stdout = execFileSync(npm, ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        npm_config_cache: process.env.npm_config_cache || cache,
        npm_config_update_notifier: 'false',
        npm_config_fund: 'false',
        npm_config_audit: 'false',
      },
    })
  } catch (error) {
    check(false, `npm pack --dry-run: command failed (${error.message})`)
    return
  }
  let parsed
  try {
    parsed = JSON.parse(stdout.trim())
  } catch (error) {
    check(false, `npm pack --dry-run: output is not JSON (${error.message})`)
    return
  }
  const record = Array.isArray(parsed) ? parsed[0] : parsed
  const files = Array.isArray(record?.files)
    ? record.files.map((entry) => (typeof entry === 'string' ? entry : entry.path)).filter(Boolean)
    : []
  check(files.length > 0, 'npm pack --dry-run: returned a non-empty file list')
  const packed = new Set(files)
  const requiredPacked = [
    'package.json',
    'plugin.json',
    '.claude-plugin/plugin.json',
    'cordis.patch.yml',
    'adapters/opencode.mjs',
    'adapters/dsh.mjs',
    'bin/ic-skills.mjs',
    'install.sh',
    'INSTALL.md',
    'LICENSE',
    'README.md',
    'CHANGELOG.md',
    'skills-manifest.json',
    'mcp/mcp-presets.json',
    'shared/glossary.md',
    'engine/static_audit.py',
    'tools/validate_repo.py',
    'primitives/prim_icg.sv',
  ]
  for (const file of requiredPacked) {
    check(packed.has(file), `npm pack --dry-run: includes required ${file}`)
  }
  for (const name of EXPECTED_SKILL_NAMES) {
    check(packed.has(`skills/${name}/SKILL.md`), `npm pack --dry-run: includes skills/${name}/SKILL.md`)
  }
  const forbidden = files.filter(
    (file) =>
      /^(tests|scripts|evals|examples|defensive|\.git|node_modules|\.agents|\.claude|\.cursor|\.dsh|\.opencode|\.github)\//.test(file) ||
      file.endsWith('.tgz') ||
      file.endsWith('.pyc') ||
      file.endsWith('.pyo') ||
      file.includes('__pycache__'),
  )
  check(forbidden.length === 0, `npm pack --dry-run: excludes tests/scripts/cache/defensive/mirror junk (found ${forbidden.slice(0, 5).join(', ') || 'none'})`)
  check(!packed.has('mcp.json'), 'npm pack --dry-run: excludes root mcp.json')
}

async function main() {
  const packageJson = readJson(join(ROOT, 'package.json'), 'package.json')
  if (packageJson) validatePackageJson(packageJson)
  const agentManifest = readJson(join(ROOT, 'plugin.json'), 'plugin.json')
  if (agentManifest) validateAgentPluginManifest(agentManifest, packageJson ?? {})
  const claudeManifest = readJson(join(ROOT, '.claude-plugin', 'plugin.json'), '.claude-plugin/plugin.json')
  if (claudeManifest) validateClaudeManifest(claudeManifest, packageJson ?? {})
  validateCordisPatch(packageJson ?? {})
  validateSkills()
  await validateAdapters()
  validateCli()
  npmPackDryRun()

  if (failures.length > 0) {
    console.error(`[verify-npm-compat] FAIL (${failures.length} failure(s), ${passes.length} passed)`)
    for (const failure of failures) console.error(`  - ${failure}`)
    process.exitCode = 1
    return
  }
  console.log(`[verify-npm-compat] PASS (${passes.length} checks)`)
  for (const line of [
    '  - Agent Plugins 1.0 plugin.json: valid closed manifest, 13 skills, no root mcp.json',
    '  - Claude Code .claude-plugin/plugin.json: valid skills path',
    '  - DSH cordis.patch.yml + engines.dsh + exports["./dsh"]: valid',
    '  - OpenCode adapter: independently imported and registered 13 skills',
    '  - DSH adapter: independently imported and registered 13 skills',
    '  - CLI --list / --target all --dry-run / --copy / --link / --uninstall: valid',
    '  - npm pack --dry-run: required assets present, no tests/scripts/cache/junk',
  ]) {
    console.log(line)
  }
}

await main()
