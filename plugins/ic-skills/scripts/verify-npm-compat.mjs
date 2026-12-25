#!/usr/bin/env node
/**
 * Zero-dependency conformance verification suite for ic-skills multi-agent npm package.
 *
 * Strictly checks compatibility against official published specifications:
 *   - Agent Plugins 1.1.0 (https://agent-plugins.org/specification)
 *   - Claude Code Plugin Manifest (https://code.claude.com/docs/en/plugins/manifest-reference)
 *   - DeepSeek Harness (DSH) Bundled Skill Provider & Cordis Patch
 *   - OpenCode v2 Server Plugin API (ctx.skill.transform replayability & override safety)
 *   - Cursor Native Agent Skills (.cursor/skills/) & Legacy Rules (.cursor/rules/*.mdc)
 *   - Standalone CLI (cli/ic-skills.mjs), zero-Python install.sh in packed npm tarball,
 *     and IC_SKILLS_ROOT script resolution for copied skills.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const EXPECTED_SKILL_COUNT = 13

const AGENT_PLUGINS_1_1_ALLOWED_KEYS = new Set([
  '$schema',
  'name',
  'displayName',
  'version',
  'description',
  'author',
  'homepage',
  'repository',
  'license',
  'keywords',
  'privacyPolicyUrl',
  'termsOfServiceUrl',
])

const AGENT_PLUGINS_AUTHOR_KEYS = new Set(['name', 'email', 'url'])
const CLAUDE_RESERVED_NAMES = new Set(['claude', 'anthropic', 'official', 'plugin', 'plugins'])
const KEBAB_CASE_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/

function readJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), 'utf8'))
}

function runCmd(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function testPackageAndDshMetadata() {
  const pkg = readJson('package.json')
  const manifest = readJson('skills-manifest.json')

  assert.equal(pkg.name, 'ic-skills')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.license, 'Apache-2.0')
  assert.equal(pkg.icon, './icon.svg')
  assert.equal(pkg.bin?.['ic-skills'], './cli/ic-skills.mjs')
  assert.deepEqual(pkg.dependencies ?? {}, {}, 'package must have zero runtime dependencies')
  assert.equal(manifest.version, pkg.version, 'skills-manifest.json version must match package.json')
  assert.equal(manifest.skill_count, EXPECTED_SKILL_COUNT)

  for (const [subpath, target] of [
    ['.', './adapters/opencode.mjs'],
    ['./server', './adapters/opencode.mjs'],
    ['./dsh', './adapters/dsh.mjs'],
    ['./cordis.patch.yml', './cordis.patch.yml'],
    ['./package.json', './package.json'],
    ['./locale/*.json', './locale/*.json'],
    ['./icon', './icon.svg'],
  ]) {
    assert.equal(pkg.exports?.[subpath], target, `exports["${subpath}"] mismatch`)
    if (!target.includes('*')) {
      assert.ok(existsSync(join(ROOT, target)), `export target missing: ${target}`)
    }
  }

  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.compatibility?.dshReleases?.['0.3.0-rc.4'], 'compatible')

  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /\bid:\s*ic-skills\b/)
  assert.match(patch, /\bname:\s*ic-skills\/dsh\b/)

  for (const lang of ['zh', 'en']) {
    const loc = readJson(`locale/${lang}.json`)
    assert.ok(typeof loc?.meta?.title === 'string' && loc.meta.title.length > 0, `locale/${lang}.json missing meta.title`)
    assert.ok(
      typeof loc?.meta?.description === 'string' && loc.meta.description.length > 0,
      `locale/${lang}.json missing meta.description`,
    )
  }

  const rootIcon = readFileSync(join(ROOT, 'icon.svg'), 'utf8')
  assert.match(rootIcon, /<svg\b/)

  return pkg
}

async function testAgentPlugins110(pkg) {
  const plugin = readJson('plugin.json')
  assert.equal(plugin.$schema, 'https://agent-plugins.org/schemas/1.1.0/plugin.schema.json')
  assert.equal(plugin.name, pkg.name)
  assert.ok(KEBAB_CASE_RE.test(plugin.name) && plugin.name.length <= 64)
  assert.equal(plugin.version, pkg.version)
  assert.ok(typeof plugin.displayName === 'string' && plugin.displayName.length > 0)
  assert.ok(typeof plugin.description === 'string' && plugin.description.length > 0)

  for (const key of Object.keys(plugin)) {
    assert.ok(
      AGENT_PLUGINS_1_1_ALLOWED_KEYS.has(key),
      `plugin.json contains unexpected key "${key}" rejected by Agent Plugins 1.1.0 closed schema`,
    )
  }

  assert.equal(typeof plugin.author, 'object')
  assert.ok(typeof plugin.author.name === 'string' && plugin.author.name.length > 0)
  for (const key of Object.keys(plugin.author)) {
    assert.ok(
      AGENT_PLUGINS_AUTHOR_KEYS.has(key),
      `plugin.json author contains unexpected key "${key}"`,
    )
  }

  // Agent Plugins 1.1.0 §4.3.1: assets/ MUST only contain icon assets.
  const assetsDir = join(ROOT, 'assets')
  const assetEntries = readdirSync(assetsDir).sort()
  assert.deepEqual(
    assetEntries,
    ['icon.png', 'icon.svg'],
    `assets/ must contain only icon.png and icon.svg, got: ${assetEntries.join(', ')}`,
  )

  const png = readFileSync(join(assetsDir, 'icon.png'))
  assert.deepEqual(
    [...png.subarray(0, 8)],
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    'assets/icon.png must have valid PNG signature',
  )
  assert.equal(png.subarray(12, 16).toString('ascii'), 'IHDR')
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  assert.equal(width, 512, `assets/icon.png width should be 512, got ${width}`)
  assert.equal(height, 512, `assets/icon.png height should be 512, got ${height}`)

  const svg = readFileSync(join(assetsDir, 'icon.svg'), 'utf8')
  assert.match(svg, /<svg\b/)
}

async function testClaudeCodePlugin(pkg) {
  // Claude Code spec: root bin/ directory causes claude.ai and Cowork to reject installation.
  assert.equal(
    existsSync(join(ROOT, 'bin')),
    false,
    'Repo root MUST NOT contain bin/ directory (blocks claude.ai / Cowork plugin install)',
  )

  const claudePlugin = readJson('.claude-plugin/plugin.json')
  assert.equal(claudePlugin.name, pkg.name)
  assert.ok(KEBAB_CASE_RE.test(claudePlugin.name))
  assert.equal(CLAUDE_RESERVED_NAMES.has(claudePlugin.name), false)
  assert.equal(claudePlugin.version, pkg.version)
  assert.equal(
    'skills' in claudePlugin,
    false,
    '.claude-plugin/plugin.json must not declare redundant "skills" override for default skills/',
  )
  assert.equal(
    'engines' in claudePlugin,
    false,
    '.claude-plugin/plugin.json must omit "engines" for Claude Code v2.0.15-v2.1.75 compatibility',
  )
  assert.ok(typeof claudePlugin.icon === 'string' && claudePlugin.icon.startsWith('./'))
  assert.ok(existsSync(join(ROOT, claudePlugin.icon)), `.claude-plugin icon missing: ${claudePlugin.icon}`)
}

async function testDshAdapter(moduleUrl, expectedRoot) {
  const dsh = await import(moduleUrl)
  assert.equal(dsh.name, 'ic-skills')
  assert.deepEqual(dsh.inject, ['skills'])
  assert.equal(dsh.BUNDLED_SKILL_RANK, 600)
  assert.equal(dsh.PACKAGE_ROOT, expectedRoot)

  // 1. Modern DSH registerProvider() path (lazy bundled skills, rank 600).
  let providerFactory = null
  let providerDisposed = false
  const disposeProvider = dsh.apply({
    skills: {
      registerProvider(factory) {
        providerFactory = factory
        return () => {
          providerDisposed = true
        }
      },
    },
  })
  assert.equal(typeof providerFactory, 'function')
  const provider = providerFactory()
  assert.equal(provider.name, 'ic-skills')
  const candidates = await provider.list()
  assert.equal(candidates.length, EXPECTED_SKILL_COUNT)
  for (const c of candidates) {
    assert.equal(c.rank, 600)
    assert.equal(c.source, 'bundled')
    assert.equal(c.provider, 'ic-skills')
    assert.equal(c.resourceBase?.kind, 'directory')
    assert.equal(c.metadata?.packageRoot, expectedRoot)
    assert.ok(existsSync(c.path))
  }
  const lintCandidate = candidates.find((c) => c.name === 'fe-lint-gate')
  assert.ok(lintCandidate)
  const loaded = await provider.get(lintCandidate)
  assert.equal(loaded.name, 'fe-lint-gate')
  assert.equal(loaded.source, 'bundled')
  assert.ok(loaded.content.includes(`\`${expectedRoot}\``), 'DSH skill body must inject IC_SKILLS_ROOT')
  assert.ok(loaded.content.includes(lintCandidate.resourceBase.path), 'DSH skill body must inject Skill Directory')
  assert.ok(loaded.content.includes('IC_SKILLS_ROOT'))
  disposeProvider()
  assert.equal(providerDisposed, true)

  // 2. config.skills filtering & validation.
  let filteredFactory = null
  dsh.apply(
    {
      skills: {
        registerProvider(factory) {
          filteredFactory = factory
          return () => {}
        },
      },
    },
    { skills: ['fe-lint-gate', 'fe-cdc-rdc-review'] },
  )
  const filteredCandidates = await filteredFactory().list()
  assert.deepEqual(
    filteredCandidates.map((c) => c.name),
    ['fe-cdc-rdc-review', 'fe-lint-gate'],
  )
  assert.throws(
    () =>
      dsh.apply(
        { skills: { registerProvider: () => () => {} } },
        { skills: ['non-existent-skill'] },
      ),
    /unknown skill/i,
  )

  // 3. Fallback ctx.skills.register() path with rollback & ctx.effect().
  const registered = new Map()
  let effectUsed = false
  const fallbackDispose = dsh.apply({
    effect(fn) {
      effectUsed = true
      return fn()
    },
    skills: {
      register(entry) {
        registered.set(entry.name, entry)
        return () => registered.delete(entry.name)
      },
    },
  })
  assert.equal(effectUsed, true)
  assert.equal(registered.size, EXPECTED_SKILL_COUNT)
  assert.ok(registered.get('fe-lint-gate').content.includes(expectedRoot))
  fallbackDispose()
  assert.equal(registered.size, 0)

  // Rollback on failure mid-registration.
  const partial = new Map()
  assert.throws(
    () =>
      dsh.apply({
        skills: {
          register(entry) {
            if (partial.size === 3) throw new Error('boom')
            partial.set(entry.name, entry)
            return () => partial.delete(entry.name)
          },
        },
      }),
    /boom/,
  )
  assert.equal(partial.size, 0, 'failed fallback registration must roll back prior entries')
}

async function testOpenCodeAdapter(moduleUrl, expectedRoot) {
  const mod = await import(moduleUrl)
  const plugin = mod.default
  assert.equal(plugin.id, 'ic-skills')
  assert.equal(typeof plugin.setup, 'function')
  assert.equal(mod.PACKAGE_ROOT, expectedRoot)

  // 1. Register synchronous replayable transform + preserve user/project overrides.
  let transformFn = null
  let disposed = false
  const cleanup = await plugin.setup({
    skill: {
      transform(fn) {
        transformFn = fn
        return {
          dispose() {
            disposed = true
          },
        }
      },
    },
  })
  assert.equal(typeof transformFn, 'function')

  // Replay twice to ensure determinism & override preservation.
  for (let pass = 0; pass < 2; pass += 1) {
    const store = new Map([
      [
        'fe-lint-gate',
        { id: 'fe-lint-gate', name: 'fe-lint-gate', content: 'USER_OVERRIDE' },
      ],
    ])
    const result = transformFn({
      get: (id) => store.get(id),
      add: (entry) => store.set(entry.id, entry),
    })
    assert.equal(result, undefined, 'OpenCode v2 transform callback must be synchronous (non-Promise)')
    assert.equal(store.size, EXPECTED_SKILL_COUNT)
    assert.equal(
      store.get('fe-lint-gate').content,
      'USER_OVERRIDE',
      'OpenCode adapter must preserve pre-existing user/project skill overrides',
    )
    const rtl = store.get('fe-rtl-design')
    assert.ok(rtl)
    assert.equal(rtl.autoinvoke, true)
    assert.ok(rtl.content.includes(`\`${expectedRoot}\``))
    assert.ok(rtl.content.includes('IC_SKILLS_ROOT'))
  }

  await cleanup()
  assert.equal(disposed, true)

  // 2. options.skills filter.
  let filteredTransform = null
  await plugin.setup({
    options: { skills: ['fe-rtl-design'] },
    skill: {
      transform(fn) {
        filteredTransform = fn
        return { dispose() {} }
      },
    },
  })
  const filteredStore = new Map()
  filteredTransform({
    get: (id) => filteredStore.get(id),
    add: (entry) => filteredStore.set(entry.id, entry),
  })
  assert.deepEqual([...filteredStore.keys()], ['fe-rtl-design'])
}

async function testCli(tmpBase) {
  const cliPath = join(ROOT, 'cli', 'ic-skills.mjs')
  const mode = statSync(cliPath).mode
  assert.notEqual(mode & 0o111, 0, 'cli/ic-skills.mjs must have executable bit set')

  const helpOut = runCmd(process.execPath, [cliPath, '--help'])
  assert.match(helpOut, /cursor-skills/)

  const listOut = runCmd(process.execPath, [cliPath, '--list'])
  assert.match(listOut, /Available skills \(13\):/)
  assert.match(listOut, /fe-lint-gate/)

  const copyDest = join(tmpBase, 'cli-copy')
  runCmd(process.execPath, [cliPath, '--target', 'all,cursor-skills', '--dest-root', copyDest])
  for (const rel of [
    '.dsh/skills/fe-lint-gate/SKILL.md',
    '.opencode/skills/fe-lint-gate/SKILL.md',
    '.agents/skills/fe-lint-gate/SKILL.md',
    '.claude/skills/fe-lint-gate/SKILL.md',
    '.cursor/skills/fe-lint-gate/SKILL.md',
    '.cursor/rules/fe-lint-gate.mdc',
  ]) {
    assert.ok(existsSync(join(copyDest, rel)), `CLI copy missing ${rel}`)
  }

  const mdcText = readFileSync(join(copyDest, '.cursor/rules/fe-lint-gate.mdc'), 'utf8')
  assert.match(mdcText, /^---\ndescription: "/)
  assert.match(mdcText, /alwaysApply: false/)

  runCmd(process.execPath, [
    cliPath,
    '--target',
    'all,cursor-skills',
    '--dest-root',
    copyDest,
    '--uninstall',
  ])
  assert.equal(existsSync(join(copyDest, '.cursor/skills/fe-lint-gate')), false)
  assert.equal(existsSync(join(copyDest, '.cursor/rules/fe-lint-gate.mdc')), false)

  const linkDest = join(tmpBase, 'cli-link')
  runCmd(process.execPath, [
    cliPath,
    '--target',
    'dsh,cursor-skills',
    '--skill',
    'fe-lint-gate',
    '--link',
    '--dest-root',
    linkDest,
  ])
  assert.ok(lstatSync(join(linkDest, '.dsh/skills/fe-lint-gate')).isSymbolicLink())
  assert.ok(lstatSync(join(linkDest, '.cursor/skills/fe-lint-gate')).isSymbolicLink())
}

async function testCopiedSkillScriptsResolution(tmpBase) {
  const isolated = join(tmpBase, 'isolated-scripts')
  mkdirSync(isolated, { recursive: true })
  const scripts = [
    ['skills/fe-lint-gate/scripts/lint_excerpts.py', 'lint_excerpts.py'],
    ['skills/fe-unit-smoke-tb/scripts/run_smoke_tb.py', 'run_smoke_tb.py'],
  ]
  for (const [srcRel, dstName] of scripts) {
    const copied = join(isolated, dstName)
    copyFileSync(join(ROOT, srcRel), copied)

    // Without IC_SKILLS_ROOT, fail cleanly with actionable guidance.
    let failedWithoutEnv = false
    try {
      const cleanEnv = { ...process.env }
      delete cleanEnv.IC_SKILLS_ROOT
      runCmd('python3', [copied, '--help'], { cwd: isolated, env: cleanEnv })
    } catch (error) {
      failedWithoutEnv = true
      const stderr = String(error.stderr ?? '')
      assert.match(stderr, /IC_SKILLS_ROOT/, `${dstName} error must instruct setting IC_SKILLS_ROOT`)
    }
    assert.equal(failedWithoutEnv, true, `${dstName} should fail outside repo when IC_SKILLS_ROOT is unset`)

    // With IC_SKILLS_ROOT pointing to package root, --help succeeds.
    const out = runCmd('python3', [copied, '--help'], {
      cwd: isolated,
      env: { ...process.env, IC_SKILLS_ROOT: ROOT },
    })
    assert.match(out, /usage:/i)
  }
}

async function testPackedTarballE2E(tmpBase) {
  const packDir = join(tmpBase, 'pack')
  mkdirSync(packDir, { recursive: true })
  const packStdout = runCmd('npm', ['pack', '--json', '--pack-destination', packDir])
  const parsedPack = JSON.parse(packStdout)
  const packInfo = Array.isArray(parsedPack)
    ? parsedPack[0]
    : parsedPack?.['ic-skills'] ?? Object.values(parsedPack ?? {})[0]
  assert.ok(packInfo && packInfo.filename, 'npm pack --json must return tarball info')

  const packedPaths = new Set(packInfo.files.map((f) => f.path))
  const forbiddenPrefixes = [
    'tests/',
    'scripts/',
    'evals/',
    'examples/',
    '.agents/',
    '.claude/',
    '.cursor/',
    '.dsh/',
    '.opencode/',
    '.github/',
    'bin/',
  ]
  for (const filePath of packedPaths) {
    for (const prefix of forbiddenPrefixes) {
      assert.equal(
        filePath.startsWith(prefix),
        false,
        `packed tarball must not include forbidden path: ${filePath}`,
      )
    }
    assert.equal(filePath.includes('__pycache__'), false, `packed tarball contains __pycache__: ${filePath}`)
    assert.equal(filePath.endsWith('.pyc'), false, `packed tarball contains .pyc: ${filePath}`)
  }

  for (const required of [
    'package.json',
    'plugin.json',
    '.claude-plugin/plugin.json',
    'cordis.patch.yml',
    'icon.svg',
    'assets/icon.png',
    'assets/icon.svg',
    'locale/zh.json',
    'locale/en.json',
    'adapters/dsh.mjs',
    'adapters/opencode.mjs',
    'cli/ic-skills.mjs',
    'install.sh',
    'INSTALL.md',
    'CHANGELOG.md',
    'skills-manifest.json',
    'skills/fe-lint-gate/SKILL.md',
    'engine/env_probe.py',
    'tools/fe_assist.py',
  ]) {
    assert.ok(packedPaths.has(required), `packed tarball missing required file: ${required}`)
  }

  const unpackDir = join(tmpBase, 'unpacked')
  mkdirSync(unpackDir, { recursive: true })
  runCmd('tar', ['-xzf', join(packDir, packInfo.filename), '-C', unpackDir])
  const pkgRoot = join(unpackDir, 'package')
  assert.equal(existsSync(join(pkgRoot, '.cursor')), false, 'unpacked npm tarball has no prebuilt .cursor/')

  // 1. Test zero-Python install.sh inside unpacked npm tarball across ALL targets (including dynamic Cursor .mdc).
  const shDest = join(tmpBase, 'tarball-sh-out')
  runCmd('sh', [
    join(pkgRoot, 'install.sh'),
    '--target',
    'all,cursor-skills',
    '--dest-root',
    shDest,
  ])
  for (const rel of [
    '.dsh/skills/fe-lint-gate/SKILL.md',
    '.opencode/skills/fe-lint-gate/SKILL.md',
    '.agents/skills/fe-lint-gate/SKILL.md',
    '.claude/skills/fe-lint-gate/SKILL.md',
    '.cursor/skills/fe-lint-gate/SKILL.md',
    '.cursor/rules/fe-lint-gate.mdc',
  ]) {
    assert.ok(existsSync(join(shDest, rel)), `tarball install.sh missing ${rel}`)
  }
  const generatedMdc = readFileSync(join(shDest, '.cursor/rules/fe-lint-gate.mdc'), 'utf8')
  assert.match(generatedMdc, /^---\ndescription: "[^"]+"\nglobs: "\*\*\/\*\.\{sv,v,svh,rdl,sdc,upf,f\}"\nalwaysApply: false\n---/)
  assert.match(generatedMdc, /Authority Notice/)
  assert.match(generatedMdc, /Use when|何时使用/)

  runCmd('sh', [
    join(pkgRoot, 'install.sh'),
    '--target',
    'all,cursor-skills',
    '--dest-root',
    shDest,
    '--uninstall',
  ])
  assert.equal(existsSync(join(shDest, '.cursor/rules/fe-lint-gate.mdc')), false)
  assert.equal(existsSync(join(shDest, '.cursor/skills/fe-lint-gate')), false)

  // 2. Test unpacked CLI.
  const cliDest = join(tmpBase, 'tarball-cli-out')
  runCmd(process.execPath, [
    join(pkgRoot, 'cli/ic-skills.mjs'),
    '--target',
    'dsh,opencode,cursor,cursor-skills',
    '--dest-root',
    cliDest,
  ])
  assert.ok(existsSync(join(cliDest, '.cursor/rules/fe-rtl-design.mdc')))
  assert.ok(existsSync(join(cliDest, '.cursor/skills/fe-rtl-design/SKILL.md')))

  // 3. Test unpacked DSH & OpenCode adapters directly from extracted npm package.
  await testDshAdapter(pathToFileURL(join(pkgRoot, 'adapters/dsh.mjs')).href, pkgRoot)
  await testOpenCodeAdapter(pathToFileURL(join(pkgRoot, 'adapters/opencode.mjs')).href, pkgRoot)

  return {
    sizeBytes: packInfo.size,
    unpackedSizeBytes: packInfo.unpackedSize,
    fileCount: packInfo.entryCount ?? packInfo.files.length,
  }
}

async function main() {
  const tmpBase = mkdtempSync(join(tmpdir(), 'ic-skills-verify-'))
  try {
    const pkg = await testPackageAndDshMetadata()
    await testAgentPlugins110(pkg)
    await testClaudeCodePlugin(pkg)
    await testDshAdapter(pathToFileURL(join(ROOT, 'adapters/dsh.mjs')).href, ROOT)
    await testOpenCodeAdapter(pathToFileURL(join(ROOT, 'adapters/opencode.mjs')).href, ROOT)
    await testCli(tmpBase)
    await testCopiedSkillScriptsResolution(tmpBase)
    const packStats = await testPackedTarballE2E(tmpBase)
    const sizeKiB = (packStats.sizeBytes / 1024).toFixed(1)
    console.log(
      `NPM COMPAT PASSED: ic-skills@${pkg.version} ` +
        `(${EXPECTED_SKILL_COUNT} skills, ${packStats.fileCount} packed files, ${sizeKiB} KiB tarball)`,
    )
  } finally {
    rmSync(tmpBase, { recursive: true, force: true })
  }
}

await main()
