import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
	GT_BINARY,
	GT_VERSION_INFO,
	SKILL_DIR,
	SKILL_NAME,
	SKILL_PATH,
	apply,
	inject,
	loadGtVersion,
	parseSkillDocument,
	renderSkill,
	shellQuote,
} from '../lib/index.js'

function capture() {
	const skills = []
	const effects = []
	const ctx = {
		skills: {
			register(skill) {
				skills.push(skill)
				return () => {}
			},
		},
		effect(callback, label) {
			const dispose = callback()
			effects.push({ label, dispose })
			return () => {}
		},
	}
	apply(ctx)
	return { skills, effects, skill: skills[0] }
}

function sha256(path) {
	return createHash('sha256').update(readFileSync(path)).digest('hex')
}

assert.deepEqual(inject, ['skills'], '插件只需要 skills 服务')
assert.equal(SKILL_NAME, 'gt', '官方 gitea-cli skill 的名称是 gt')

const run = capture()
const info = JSON.parse(readFileSync(GT_VERSION_INFO, 'utf8'))
assert.equal(run.effects.length, 1, '应通过一个 ctx.effect 注册 skill')
assert.equal(run.skills.length, 1, '启用插件应注册且仅注册一个 skill')

const skill = run.skill
assert.equal(skill.name, 'gt', '注入的应是官方 gt skill')
assert.equal(skill.source, 'runtime', 'skill 应作为 runtime skill 注册')
assert.equal(skill.provider, undefined, 'skill 使用注册表默认 provider')
assert.equal(skill.path, SKILL_PATH, 'skill 应指向包内 SKILL.md')
assert.deepEqual(skill.resourceBase, { kind: 'directory', path: SKILL_DIR }, '相对引用应以包内 skill 目录为基准')
assert.equal(typeof skill.description, 'string', 'skill 必须有 description 供模型路由')
assert.ok(skill.description.startsWith('Drives Gitea'), 'description 应使用官方 frontmatter 内容')
assert.ok(skill.description.includes('gt api'), 'description 应覆盖 gt api')
assert.ok(skill.description.includes('older tea CLI'), 'description 应覆盖 tea 迁移场景')
assert.ok(!skill.description.includes('\n'), '折叠的 description 应为单行')

const officialSource = readFileSync(SKILL_PATH, 'utf8')
const parsed = parseSkillDocument(officialSource)
assert.equal(parsed.meta.name, 'gt', '官方 frontmatter 的 name 应为 gt')
assert.equal(parsed.meta.license, 'MIT', '官方 frontmatter 的 license 应为 MIT')
assert.equal(parsed.meta.description, skill.description, '注册的 description 应等于官方 frontmatter 的 description')
assert.ok(parsed.body.trimStart().startsWith('# gt: the Gitea CLI for agents'), '应剥离 frontmatter 并保留官方正文')
assert.ok(!parsed.body.includes('license: MIT'), '正文不应包含 frontmatter 字段')

assert.equal(typeof skill.content, 'string', 'skill 必须有 content')
assert.ok(skill.content.startsWith('> **插件内置二进制**'), '插件前言应位于官方正文之前')
assert.ok(!skill.content.startsWith('---'), '注入内容不应保留 YAML frontmatter')
assert.ok(skill.content.includes('# gt: the Gitea CLI for agents'), '注入内容应包含官方正文')
assert.ok(!skill.content.includes('{{'), 'skill 不应残留 {{占位符}}')
assert.ok(!/\bundefined\b/.test(skill.content), 'skill 不应出现 undefined')

const preambleTemplate = readFileSync(join(import.meta.dirname, '../skills/PLUGIN.md'), 'utf8')
assert.ok(skill.content.includes(renderSkill(preambleTemplate).trim()), 'skill 应包含渲染后的插件前言')
assert.ok(skill.content.includes(`export PATH=${shellQuote(dirname(GT_BINARY))}:$PATH`), '前言应把内置二进制目录加入 PATH')
assert.ok(skill.content.includes(`gt ${loadGtVersion()}`), '前言应写明内置版本')
assert.ok(skill.content.includes('GITEA_CLI_NO_UPDATE_NOTIFIER=1'), '前言应关闭更新检查')
for (const needle of [
	'## Rules for agents',
	'Pass `--no-input` on every command',
	'## Quick start',
	'### Did CI pass, and why did it fail?',
	'[monitoring.md](references/monitoring.md)',
	'## Task reference',
	'## Authentication and targeting',
	'## Exit codes',
	'## When not to use',
	'GITEA_TOKEN',
	'GITEA_CLI_HOST',
	'gt pr checks 12 --no-input',
	'gt pr create --no-input --yes',
	'gt api',
]) {
	assert.ok(skill.content.includes(needle), `官方 gt skill 缺少：${needle}`)
}

const upstream = JSON.parse(readFileSync(join(import.meta.dirname, '../assets/UPSTREAM-gt-skill.json'), 'utf8'))
assert.equal(upstream.repository, 'https://gitea.com/gitea/cli')
assert.equal(upstream.tag, `v${info.version}`, '官方 skill 版本应与内置 gt 版本一致')
assert.equal(upstream.path, 'skills/gt')
for (const [relative, expected] of Object.entries(upstream.files)) {
	assert.equal(sha256(join(SKILL_DIR, relative)), expected, `官方 skill 文件应保持原样：${relative}`)
}
const listedReferenceFiles = Object.keys(upstream.files)
	.filter((file) => file.startsWith('references/'))
	.map((file) => file.slice('references/'.length))
	.sort()
const actualReferenceFiles = readdirSync(join(SKILL_DIR, 'references'))
	.filter((file) => file.endsWith('.md'))
	.sort()
assert.deepEqual(actualReferenceFiles, listedReferenceFiles, '官方 references 文件应齐全且与来源清单一致')
const linkedReferences = [...officialSource.matchAll(/\]\((references\/[^)#]+)\)/g)].map((match) => match[1])
assert.ok(linkedReferences.length > 0, '官方 SKILL.md 应引用 references 文件')
for (const relative of linkedReferences) {
	assert.ok(existsSync(join(SKILL_DIR, relative)), `官方 SKILL.md 引用的文件应存在：${relative}`)
}

const binaryPath = "/tmp/plugin dir/it's here/bin/gt"
assert.equal(
	renderSkill('bin={{GT_BIN}}', { binaryPath, version: '9.9.9' }),
	`bin=${shellQuote(binaryPath)}`,
	'路径中的空格和单引号应被安全转义',
)
assert.equal(
	renderSkill('dir={{GT_BIN_DIR}}', { binaryPath, version: '9.9.9' }),
	`dir=${shellQuote(dirname(binaryPath))}`,
	'二进制目录中的空格和单引号应被安全转义',
)
assert.equal(renderSkill('version={{GT_VERSION}}', { binaryPath, version: '9.9.9' }), 'version=9.9.9', '版本占位符应被替换')

assert.equal(info.name, 'gt', '版本元数据应描述 gt')
assert.equal(info.version, '2.1.0', '内置 gt 版本应为 2.1.0')
assert.equal(info.platform, 'linux-amd64', '内置二进制平台应为 linux-amd64')
assert.equal(loadGtVersion(), info.version, 'loadGtVersion 应返回实际内置版本')

accessSync(GT_BINARY, constants.X_OK)
assert.ok(statSync(GT_BINARY).size > 1024 * 1024, '内置 gt 应是非空的可执行文件')
const actualHash = sha256(GT_BINARY)
assert.equal(actualHash, info.sha256, '内置 gt 的 SHA-256 应与版本元数据一致')

const versionOutput = execFileSync(GT_BINARY, ['--version'], {
	encoding: 'utf8',
	env: { ...process.env, GITEA_CLI_NO_UPDATE_NOTIFIER: '1' },
})
assert.ok(versionOutput.includes(`gt version ${info.version}`), '内置 gt 应能执行并输出版本')

const schemaOutput = execFileSync(GT_BINARY, ['schema', 'issue', 'list'], {
	encoding: 'utf8',
	env: { ...process.env, GITEA_CLI_NO_UPDATE_NOTIFIER: '1' },
})
const schema = JSON.parse(schemaOutput)
assert.ok(Array.isArray(schema.commands), 'gt schema issue list 应输出 commands 数组')
assert.ok(
	schema.commands.some((entry) => entry.command === 'gt issue list'),
	'gt schema 应包含 gt issue list',
)

const brokenCtx = {
	skills: { register: () => () => {} },
	effect(callback) {
		callback()
		return () => {}
	},
}
assert.doesNotThrow(() => apply(brokenCtx), 'apply 不应同步抛错')

console.log(
	`PASS  skill=%s  source=official:%s  gt=%s  platform=%s  sha256=%s  versionSmoke=ok  schemaSmoke=ok`,
	skill.name,
	upstream.tag,
	info.version,
	info.platform,
	actualHash.slice(0, 12),
)
