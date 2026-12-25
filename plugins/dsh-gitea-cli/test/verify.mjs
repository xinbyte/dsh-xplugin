import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
	accessSync,
	chmodSync,
	constants,
	existsSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
	GT_BINARY,
	GT_SHIM_BINARY,
	GT_SHIM_DIR,
	GT_VERSION_INFO,
	SKILL_DIR,
	SKILL_NAME,
	SKILL_PATH,
	apply,
	inject,
	loadGtVersion,
	parseSkillDocument,
	registerAgentSkill,
	renderSkill,
	shellQuote,
	validateGtBinary,
	validateGtBinaryAsync,
} from '../lib/index.js'

function capture(options) {
	const skills = []
	const effects = []
	const warnings = []
	const ctx = {
		logger: {
			warn(...args) {
				warnings.push(args.map(String).join(' '))
			},
		},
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
	if (options === undefined) {
		apply(ctx)
	} else {
		const dispose = registerAgentSkill(ctx, options)
		effects.push({ label: 'test: injected paths', dispose })
	}
	return { skills, effects, skill: skills[0], warnings }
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
assert.ok(
	skill.content.includes(`export PATH=${shellQuote(GT_SHIM_DIR)}:${shellQuote(dirname(GT_BINARY))}:$PATH`),
	'前言应把 shim 目录与内置二进制目录依次加入 PATH',
)
assert.ok(skill.content.includes(`gt ${loadGtVersion()}`), '前言应写明内置版本')
assert.ok(skill.content.includes('GITEA_CLI_NO_UPDATE_NOTIFIER=1'), '前言应关闭更新检查')
const firstBashBlock = /```bash\r?\n([\s\S]*?)```/.exec(preambleTemplate)?.[1] ?? ''
assert.ok(firstBashBlock.includes('export PATH={{GT_SHIM_DIR}}:{{GT_BIN_DIR}}:$PATH'), '前言首个 bash 块应设置 shim+bin PATH')
assert.ok(firstBashBlock.includes('GITEA_CLI_NO_UPDATE_NOTIFIER=1'), '前言首个 bash 块应设置 GITEA_CLI_NO_UPDATE_NOTIFIER')
assert.equal(firstBashBlock.includes('gt --version'), false, '前言首个 bash 块不应强制每次调用执行 gt --version')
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

// --- 加固回归：内置 gt 启动校验 ---
const defaultValidation = validateGtBinary()
assert.equal(defaultValidation.ok, true, '默认内置 gt 应通过启动校验')
assert.equal(defaultValidation.sha256, actualHash, '校验结果的 SHA-256 应与实际一致')
assert.equal(defaultValidation.info.version, info.version, '校验结果应携带版本元数据')

// 测试目录放在仓库所在的可执行文件系统上：/tmp 可能以 noexec 挂载，无法验证 X_OK。
const tempRoot = mkdtempSync(join(import.meta.dirname, '.tmp-'))
try {
	const fakeBinaryContent = '#!/bin/sh\necho "gt version 9.9.9"\n'
	const fakeSha256 = createHash('sha256').update(fakeBinaryContent).digest('hex')
	const writeTemp = (name, content, mode) => {
		const path = join(tempRoot, name)
		writeFileSync(path, content)
		if (mode !== undefined) chmodSync(path, mode)
		return path
	}
	const writeVersionInfo = (name, fields) => {
		const path = join(tempRoot, name)
		writeFileSync(path, JSON.stringify({ name: 'gt', version: '9.9.9', ...fields }))
		return path
	}
	const validBinary = writeTemp('gt-valid', fakeBinaryContent, 0o755)
	const validInfo = writeVersionInfo('gt-valid.json', { sha256: fakeSha256 })
	const preamblePath = writeTemp('PREAMBLE.md', 'BIN={{GT_BIN}}\nDIR={{GT_BIN_DIR}}\nVERSION={{GT_VERSION}}\n')
	const validSkillPath = writeTemp(
		'SKILL-valid.md',
		'\uFEFF---\r\nname: gt\r\ndescription: >-\r\n  Valid temp skill\r\n  description.\r\n---\r\n\r\n# Temp body\r\n',
	)

	const validValidation = validateGtBinary({ binaryPath: validBinary, versionInfoPath: validInfo })
	assert.equal(validValidation.ok, true, '合法的可执行二进制与匹配的元数据应通过校验')
	assert.equal(validValidation.sha256, fakeSha256)
	assert.equal(validValidation.info.version, '9.9.9')

	const validRun = capture({
		binaryPath: validBinary,
		versionInfoPath: validInfo,
		skillPath: validSkillPath,
		preamblePath,
	})
	assert.equal(validRun.skills.length, 1, '校验通过时应注册 skill')
	assert.equal(validRun.warnings.length, 0, '校验通过时不应产生告警')
	assert.equal(validRun.skill.description, 'Valid temp skill description.')
	assert.equal(validRun.skill.path, validSkillPath)
	assert.deepEqual(validRun.skill.resourceBase, { kind: 'directory', path: tempRoot })
	assert.ok(validRun.skill.content.includes(`BIN=${shellQuote(validBinary)}`), '前言应使用校验通过的可执行文件路径')
	assert.ok(validRun.skill.content.includes(`DIR=${shellQuote(tempRoot)}`), '前言应使用可执行文件所在目录')
	assert.ok(validRun.skill.content.includes('VERSION=9.9.9'), '前言应使用元数据中的版本')
	assert.ok(validRun.skill.content.includes('# Temp body'), '应保留通过校验的 skill 正文')

	const missingBinary = join(tempRoot, 'gt-missing')
	const missingValidation = validateGtBinary({ binaryPath: missingBinary, versionInfoPath: validInfo })
	assert.equal(missingValidation.ok, false, '缺失二进制应校验失败')
	assert.equal(missingValidation.reason, 'binary-missing')
	const missingRun = capture({
		binaryPath: missingBinary,
		versionInfoPath: validInfo,
		skillPath: validSkillPath,
		preamblePath,
	})
	assert.equal(missingRun.skills.length, 0, '缺失二进制时不应注册 skill')
	assert.equal(missingRun.warnings.length, 1, '缺失二进制应产生一条告警')
	assert.match(missingRun.warnings[0], /内置 gt 校验失败.*跳过注册.*不存在或不可访问/, '告警应明确说明缺失并跳过注册')
	assert.equal(typeof missingRun.effects[0].dispose, 'function', '失败路径仍应返回清理函数')

	const nonExecutable = writeTemp('gt-noexec', fakeBinaryContent, 0o644)
	const nonExecutableInfo = writeVersionInfo('gt-noexec.json', { sha256: fakeSha256 })
	const nonExecutableValidation = validateGtBinary({ binaryPath: nonExecutable, versionInfoPath: nonExecutableInfo })
	assert.equal(nonExecutableValidation.ok, false, '不可执行文件应校验失败')
	assert.equal(nonExecutableValidation.reason, 'binary-not-executable')
	const nonExecutableRun = capture({
		binaryPath: nonExecutable,
		versionInfoPath: nonExecutableInfo,
		skillPath: validSkillPath,
		preamblePath,
	})
	assert.equal(nonExecutableRun.skills.length, 0, '不可执行二进制时不应注册 skill')
	assert.equal(nonExecutableRun.warnings.length, 1, '不可执行二进制应产生一条告警')
	assert.match(nonExecutableRun.warnings[0], /内置 gt 校验失败.*跳过注册.*不可执行/, '告警应明确说明不可执行并跳过注册')

	const mismatchInfo = writeVersionInfo('gt-mismatch.json', { sha256: '0'.repeat(64) })
	const mismatchValidation = validateGtBinary({ binaryPath: validBinary, versionInfoPath: mismatchInfo })
	assert.equal(mismatchValidation.ok, false, '哈希不匹配应校验失败')
	assert.equal(mismatchValidation.reason, 'sha256-mismatch')
	assert.equal(mismatchValidation.expectedSha256, '0'.repeat(64))
	assert.equal(mismatchValidation.actualSha256, fakeSha256)
	const mismatchRun = capture({
		binaryPath: validBinary,
		versionInfoPath: mismatchInfo,
		skillPath: validSkillPath,
		preamblePath,
	})
	assert.equal(mismatchRun.skills.length, 0, '哈希不匹配时不应注册 skill')
	assert.equal(mismatchRun.warnings.length, 1, '哈希不匹配应产生一条告警')
	assert.match(mismatchRun.warnings[0], /内置 gt 校验失败.*跳过注册.*SHA-256.*不一致/, '告警应明确说明哈希不一致并跳过注册')

	const invalidInfo = writeTemp('gt-invalid.json', '{not-json')
	const invalidInfoValidation = validateGtBinary({ binaryPath: validBinary, versionInfoPath: invalidInfo })
	assert.equal(invalidInfoValidation.ok, false, '版本元数据损坏应校验失败')
	assert.equal(invalidInfoValidation.reason, 'version-info')
	const invalidInfoRun = capture({
		binaryPath: validBinary,
		versionInfoPath: invalidInfo,
		skillPath: validSkillPath,
		preamblePath,
	})
	assert.equal(invalidInfoRun.skills.length, 0, '版本元数据损坏时不应注册 skill')
	assert.equal(invalidInfoRun.warnings.length, 1, '版本元数据损坏应产生一条告警')
	assert.match(invalidInfoRun.warnings[0], /内置 gt 校验失败.*跳过注册.*无法读取版本元数据/, '告警应明确说明元数据不可读并跳过注册')
	assert.equal(loadGtVersion(invalidInfo), 'unknown', '元数据损坏时 loadGtVersion 仍保持 unknown 兼容行为')

	const noShaInfo = writeVersionInfo('gt-no-sha.json', {})
	const noShaValidation = validateGtBinary({ binaryPath: validBinary, versionInfoPath: noShaInfo })
	assert.equal(noShaValidation.ok, false, '缺少 sha256 的元数据应校验失败')
	assert.equal(noShaValidation.reason, 'version-info')
	assert.match(noShaValidation.message, /SHA-256/, '错误信息应指出缺少 SHA-256')

	const dirInfo = writeVersionInfo('gt-dir.json', { sha256: fakeSha256 })
	const dirValidation = validateGtBinary({ binaryPath: tempRoot, versionInfoPath: dirInfo })
	assert.equal(dirValidation.ok, false, '目录不是可执行二进制')
	assert.equal(dirValidation.reason, 'binary-not-file')

	// --- 加固回归：frontmatter 解析与注册 ---
	const doubleQuoted = parseSkillDocument(
		'\uFEFF---\r\nname: gt\r\ndescription: "Line: one \\"quoted\\" # keep" # trailing comment\r\nlicense: MIT\r\n---\r\n\r\n# Body\r\n',
	)
	assert.equal(doubleQuoted.ok, true, '带 BOM/CRLF 的引号 frontmatter 应可解析')
	assert.equal(doubleQuoted.meta.description, 'Line: one "quoted" # keep', '双引号应支持转义并保留 # 字符')
	assert.equal(doubleQuoted.meta.name, 'gt')
	assert.ok(doubleQuoted.body.trimStart().startsWith('# Body'), '应剥离带 BOM 的 frontmatter 并保留正文')

	const singleQuoted = parseSkillDocument("---\nname: gt\ndescription: 'It''s a # hash' # comment\n---\nbody")
	assert.equal(singleQuoted.ok, true)
	assert.equal(singleQuoted.meta.description, "It's a # hash", '单引号应支持连续单引号转义并保留 # 字符')

	const literalStrip = parseSkillDocument('---\ndescription: |-\n  line one\n  line two\n---\n')
	assert.equal(literalStrip.ok, true)
	assert.equal(literalStrip.meta.description, 'line one\nline two', '字面块 |- 应保留换行并去掉末尾换行')

	const literalClip = parseSkillDocument('---\ndescription: |\n  line one\n  line two\n---\n')
	assert.equal(literalClip.ok, true)
	assert.equal(literalClip.meta.description, 'line one\nline two\n', '字面块 | 应保留单个末尾换行')

	const literalKeep = parseSkillDocument('---\ndescription: |+\n  line one\n  line two\n\n---\n')
	assert.equal(literalKeep.ok, true)
	assert.equal(literalKeep.meta.description, 'line one\nline two\n\n', '字面块 |+ 应保留尾部空行')

	const foldedClip = parseSkillDocument('---\ndescription: >\n  first line\n  second line\n---\n')
	assert.equal(foldedClip.ok, true)
	assert.equal(foldedClip.meta.description, 'first line second line\n', '折叠块 > 应折叠换行并保留末尾换行')

	const foldedStrip = parseSkillDocument('---\ndescription: >-\n  first line\n  second line\n\n  second paragraph\n---\n')
	assert.equal(foldedStrip.ok, true)
	assert.equal(foldedStrip.meta.description, 'first line second line\nsecond paragraph', '折叠块 >- 应保留段落换行')

	const plainMultiline = parseSkillDocument(
		'---\n# comment\nname: gt # name comment\ndescription: first line\n  second line\n\n  second paragraph\n---\n',
	)
	assert.equal(plainMultiline.ok, true)
	assert.equal(plainMultiline.meta.name, 'gt', '行内注释不应进入字段值')
	assert.equal(plainMultiline.meta.description, 'first line second line\nsecond paragraph', '普通多行标量应折叠为空格与段落换行')

	const explicitIndent = parseSkillDocument('---\ndescription: |2-\n  a\n    b\n---\n')
	assert.equal(explicitIndent.ok, true)
	assert.equal(explicitIndent.meta.description, 'a\n  b', '显式缩进指示器应保留相对缩进')

	const malformedDocs = [
		['缺少 frontmatter', '# just a body\n', /缺少 YAML frontmatter/],
		['frontmatter 未闭合', '---\nname: gt\ndescription: hi\n', /缺少结束分隔符/],
		['字段行缺少冒号', '---\nname: gt\ndescription\n---\nbody', /无法解析为 key: value/],
		['双引号未闭合', '---\ndescription: "oops\n---\nbody', /双引号字符串未闭合/],
		['单引号未闭合', "---\ndescription: 'oops\n---\nbody", /单引号字符串未闭合/],
		['块标量头非法', '---\ndescription: >x\n---\nbody', /块标量头非法/],
		['字段重复', '---\ndescription: a\ndescription: b\n---\nbody', /字段重复/],
		['块缩进不一致', '---\ndescription: |\n    a\n  b\n---\nbody', /缩进不一致/],
		['嵌套结构', '---\ndescription: hi\n  nested: value\n---\nbody', /不支持嵌套结构/],
		['flow 集合', '---\ndescription: [a, b]\n---\nbody', /flow 集合/],
	]
	for (const [label, text, pattern] of malformedDocs) {
		const parsedMalformed = parseSkillDocument(text)
		assert.equal(parsedMalformed.ok, false, `${label} 应解析失败`)
		assert.match(parsedMalformed.error, pattern, `${label} 应给出明确错误`)
	}

	const badSkillCases = [
		['缺少 frontmatter', '# no frontmatter\n', /frontmatter 解析失败.*跳过注册/],
		['frontmatter 未闭合', '---\nname: gt\ndescription: hi\n', /frontmatter 解析失败.*跳过注册/],
		['缺少 description', '---\nname: gt\nlicense: MIT\n---\n\n# Body\n', /缺少有效的 frontmatter description.*跳过注册/],
		['空 description', '---\nname: gt\ndescription: ""\n---\n\n# Body\n', /缺少有效的 frontmatter description.*跳过注册/],
		['null description', '---\nname: gt\ndescription: null\n---\n\n# Body\n', /缺少有效的 frontmatter description.*跳过注册/],
		['非法 frontmatter 字段', '---\nname: gt\ndescription: "unclosed\n---\n\n# Body\n', /frontmatter 解析失败.*跳过注册/],
	]
	for (const [index, [label, text, pattern]] of badSkillCases.entries()) {
		const skillPath = writeTemp(`SKILL-bad-${index}.md`, text)
		const run = capture({
			binaryPath: validBinary,
			versionInfoPath: validInfo,
			skillPath,
			preamblePath,
		})
		assert.equal(run.skills.length, 0, `${label} 不应静默注册 skill`)
		assert.equal(run.warnings.length, 1, `${label} 应产生一条告警`)
		assert.match(run.warnings[0], pattern, `${label} 应给出明确告警`)
		assert.equal(typeof run.effects[0].dispose, 'function', `${label} 仍应返回清理函数`)
	}

	// Commit 4: 平台/架构运行时校验、stat 签名 SHA-256 缓存、块标量头行内注释、未知可选顶层字段容错
	const platformInfo = writeVersionInfo('gt-platform.json', { sha256: fakeSha256, platform: 'linux-amd64' })
	const mismatch = validateGtBinary({
		binaryPath: validBinary,
		versionInfoPath: platformInfo,
		runtime: { platform: 'darwin', arch: 'arm64' },
	})
	assert.equal(mismatch.ok, false, '不匹配的运行时平台应被拒绝')
	assert.equal(mismatch.reason, 'platform-mismatch')

	const { utimesSync } = await import('node:fs')
	const aged = new Date(Date.now() - 10_000)
	utimesSync(validBinary, aged, aged)
	const firstAged = validateGtBinary({ binaryPath: validBinary, versionInfoPath: validInfo })
	assert.equal(firstAged.ok, true)
	assert.equal(firstAged.hashCached, false)
	const secondAged = validateGtBinary({ binaryPath: validBinary, versionInfoPath: validInfo })
	assert.equal(secondAged.ok, true)
	assert.equal(secondAged.hashCached, true, '相同 stat 签名且非最近修改文件应命中 SHA-256 缓存')

	const headerComment = parseSkillDocument('---\nname: gt\ndescription: >- # inline comment\n  hello world\n---\nbody')
	assert.equal(headerComment.ok, true, '块标量头应允许行内注释')
	assert.equal(headerComment.meta.description, 'hello world')

	const unknownOptional = parseSkillDocument(
		'---\nname: gt\ndescription: valid desc\nallowed-tools: [Bash, Read]\nmetadata:\n  author: upstream\n  tags:\n    - git\n---\nbody',
	)
	assert.equal(unknownOptional.ok, true, '未知可选顶层字段（含 flow 数组与嵌套块）应容错跳过')
	assert.equal(unknownOptional.meta.description, 'valid desc')

	// --- v0.2.0: 异步流式 SHA-256 校验与构建期元数据 ---
	const asyncOk = await validateGtBinaryAsync({ binaryPath: validBinary, versionInfoPath: validInfo })
	assert.equal(asyncOk.ok, true, 'validateGtBinaryAsync 应校验通过')
	assert.equal(asyncOk.sha256, fakeSha256)
	const asyncMismatch = await validateGtBinaryAsync({ binaryPath: validBinary, versionInfoPath: mismatchInfo })
	assert.equal(asyncMismatch.ok, false)
	assert.equal(asyncMismatch.reason, 'sha256-mismatch')

	const metaPath = join(dirname(dirname(SKILL_PATH)), '..', 'lib', 'skill-meta.json')
	assert.ok(existsSync(metaPath), '构建期应生成 lib/skill-meta.json')
	const skillMeta = JSON.parse(readFileSync(metaPath, 'utf8'))
	assert.equal(skillMeta.sha256, createHash('sha256').update(officialSource, 'utf8').digest('hex'))
	assert.equal(skillMeta.meta.description, skill.description)
	assert.equal(officialSource.slice(skillMeta.bodyOffset), parsed.body)

	// --- v0.2.0: shim/gt 运行时护栏与大输出落盘 ---
	const cliMetaPath = join(dirname(dirname(SKILL_PATH)), '..', 'lib', 'gt-cli-meta.json')
	assert.ok(existsSync(cliMetaPath), '构建期应生成 lib/gt-cli-meta.json')
	const cliMeta = JSON.parse(readFileSync(cliMetaPath, 'utf8'))
	assert.equal(cliMeta.schemaVersion, 1, 'gt-cli-meta.json schemaVersion 应为 1')
	assert.equal(cliMeta.binarySha256, actualHash, 'gt-cli-meta.json 应绑定内置 gt 的 SHA-256')
	assert.ok(Object.keys(cliMeta.commands).length >= 370, 'gt-cli-meta.json 应完整覆盖 gt 2.1.0 命令树')
	assert.equal(cliMeta.aliases['repo rm'], 'repo delete', '应包含 repo rm 别名映射')
	assert.equal(cliMeta.aliases['pr new'], 'pr create', '应包含 pr new 别名映射')

	assert.deepEqual(readdirSync(GT_SHIM_DIR), ['gt'], 'shim 目录应仅暴露 gt 启动器，避免污染 PATH')
	assert.ok(existsSync(join(dirname(GT_SHIM_DIR), 'lib', 'gt-shim.mjs')), '应存在 lib/gt-shim.mjs')
	accessSync(GT_SHIM_BINARY, constants.X_OK)
	const { spawnSync } = await import('node:child_process')

	const runShim = (args, extraEnv = {}) =>
		spawnSync(GT_SHIM_BINARY, args, {
			encoding: 'utf8',
			env: { ...process.env, ...extraEnv },
		})

	// 1) 透明透传真实 gt --version 与 schema
	const shimVer = runShim(['--version'])
	assert.equal(shimVer.status, 0)
	assert.ok(shimVer.stdout.includes(`gt version ${info.version}`))

	// 2) 硬禁 gt auth token（含前置全局参数 -R / --user / --cwd / --sudo / --csv / -q）
	const blockedTok1 = runShim(['auth', 'token'])
	assert.equal(blockedTok1.status, 4, 'gt auth token 应被 shim 硬禁 (exit 4)')
	for (const bypassArgs of [
		['-R', 'owner/repo', 'auth', 'token'],
		['--user', 'deepseek', 'auth', 'token'],
		['--cwd', '/tmp', 'auth', 'token'],
		['--sudo', 'root', 'auth', 'token'],
		['--csv', 'id,title', 'auth', 'token'],
		['-q', '.', 'auth', 'token'],
		['-q.', 'auth', 'token'],
	]) {
		assert.equal(
			runShim(bypassArgs, { DSH_GT_REAL_BIN: '/bin/echo' }).status,
			4,
			`${bypassArgs.join(' ')} 必须被 shim 硬禁 (exit 4)`,
		)
	}

	// 3) 阻止 -e / --editor / -w / --web / --interactive / --select，但不得误判 `--body -w` 或带值短参数内联值
	const blockedInteractiveCases = [
		['issue', 'create', '-e', '--title', 'x'],
		['pr', 'review', '-e', '3'],
		['pr', 'review', '--comment', '--interactive', '3'],
		['pr', 'review', '-a', '--interactive', '3'],
		['pr', 'review', '-ae', '3'],
		['issue', 'create', '-we', '--title', 'x'],
		// Review #52: 跨命令布尔短选项 (-d/-f/-m)、三级子命令、别名、=value 组合与 --select
		['pr', 'create', '-d', '--web'],
		['pr', 'create', '-f', '--web'],
		['pr', 'create', '-f', '-e'],
		['pr', 'create', '-df', '--web'],
		['pr', 'create', '-dfw'],
		['pr', 'new', '-d', '--web'],
		['pr', 'merge', '-m', '--interactive'],
		['pr', 'merge', '-m', '-e'],
		['pr', 'merge', '-me'],
		['pr', 'review', 'create', '-e'],
		['pr', 'review', '-ea=false', '3'],
		['pr', 'diff', '3', '-we', '*.lock'],
		['issue', 'list', '--select'],
		['pr', 'ls', '--select'],
	]
	for (const blockedArgs of blockedInteractiveCases) {
		assert.equal(
			runShim(blockedArgs, { DSH_GT_REAL_BIN: '/bin/echo' }).status,
			2,
			`${blockedArgs.join(' ')} 必须被拦截为交互参数 (exit 2)`,
		)
	}
	assert.equal(runShim(['issue', 'create', '--editor']).status, 2)
	assert.equal(runShim(['pr', 'view', '--web']).status, 2)
	assert.equal(runShim(['pr', 'view', '-w']).status, 2)
	assert.equal(runShim(['issue', 'create', '--interactive']).status, 2)

	const bodyDashW = runShim(['issue', 'create', '--body', '-w'], { DSH_GT_REAL_BIN: '/bin/echo' })
	assert.equal(bodyDashW.status, 0, '`--body -w` 的值位不应被误判为交互参数 -w')
	assert.ok(bodyDashW.stdout.includes('--body -w'))
	const assigneeDashW = runShim(['issue', 'create', '-a', '-w', '--title', 'x'], { DSH_GT_REAL_BIN: '/bin/echo' })
	assert.equal(assigneeDashW.status, 0, '`issue create -a` 的值位不应被误判为交互参数 -w')

	// Review #51 & #52: 命令感知 -e/-w、未知/未收录带值短参数内联值、布尔 =false 与 help 子命令放行
	for (const allowedArgs of [
		['run', 'list', '-e', 'push'],
		['run', 'ls', '-w', 'ci.yml'],
		['run', 'list', '-e', '-w'],
		['pr', 'diff', '3', '-e', '*.lock'],
		['commit', 'diff', 'abc', '-e', '*.lock'],
		['browse', '-w'],
		['-R', 'owner/we', 'issue', 'list'],
		['-Rowner/we', 'issue', 'list'],
		['issue', 'create', '-pwe', '--title', 'x'],
		['issue', 'list', '-Awe'],
		['issue', 'list', '-Sweb'],
		['issue', 'ls', '-Sweb'],
		['pr', 'create', '-rwe'],
		['pr', 'create', '-pwe'],
		['pr', 'create', '-dpwe'],
		['pr', 'create', '-dp', '--web'],
		['pr', 'diff', '3', '-ew'],
		['repo', 'deploy-key', 'add', '-w'],
		['pr', 'view', '--web=false'],
		['pr', 'review', '-ae=false', '3'],
		['help', 'auth', 'token'],
	]) {
		assert.equal(
			runShim(allowedArgs, { DSH_GT_REAL_BIN: '/bin/echo' }).status,
			0,
			`${allowedArgs.join(' ')} 不应被误拦为交互参数`,
		)
	}

	// Review #53: POSIX `exec node --` 启动器必须阻止 Node 抢先解析 gt 的 `--env-file` / `--version` 等参数
	for (const [args, expected] of [
		[['secret', 'set', 'MY_SECRET', '--env-file', '-'], 'secret set MY_SECRET --env-file -'],
		[['secret', 'set', '--env-file', '/nonexistent/path/file.env'], 'secret set --env-file /nonexistent/path/file.env'],
		[['variable', 'set', '--env-file', '-'], 'variable set --env-file -'],
		[['secret', 'set', '--env-file', '--web'], 'secret set --env-file --web'],
		[['issue', 'create', '--title', '--version'], 'issue create --title --version'],
	]) {
		const res = runShim(args, { DSH_GT_REAL_BIN: '/bin/echo' })
		assert.equal(res.status, 0, `${args.join(' ')} 不应被 Node 截获 (stderr: ${res.stderr.trim()})`)
		assert.ok(res.stdout.includes(expected), `${args.join(' ')} 应完整透传参数，实际 stdout: ${res.stdout.trim()}`)
	}

	// 4) 仅拦截不可逆删除（含别名 repo rm / release rm 与前置 --cwd / --sudo），显式 DSH_GT_ALLOW_DELETE=1 可放行
	const mockGt = writeTemp(
		'mock-gt.sh',
		'#!/bin/sh\nif [ "$1" = "run" ] && [ "$2" = "logs" ]; then\n  i=1; while [ $i -le 200 ]; do echo "log line $i payload-0123456789abcdef"; i=$((i+1)); done\n  exit 7\nfi\nif [ "$1" = "api" ] || [ "$3" = "api" ]; then\n  printf \'{"items":[\'; i=1; while [ $i -le 120 ]; do [ $i -gt 1 ] && printf ","; printf \'"item-%s"\' "$i"; i=$((i+1)); done; printf \']}\'\n  exit 0\nfi\necho "mock-ok:$*"\n',
		0o755,
	)
	assert.equal(runShim(['repo', 'delete', 'a/b'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['release', 'delete', 'v1'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['repo', 'rm', 'a/b'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['release', 'rm', 'v1'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['--cwd', '/tmp', 'repo', 'delete', 'a/b'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['--cwd', '/tmp', 'repo', 'rm', 'a/b'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	assert.equal(runShim(['--sudo', 'root', 'repo', 'delete', 'a/b'], { DSH_GT_REAL_BIN: mockGt }).status, 2)
	const allowedDel = runShim(['repo', 'delete', 'a/b'], { DSH_GT_REAL_BIN: mockGt, DSH_GT_ALLOW_DELETE: '1' })
	assert.equal(allowedDel.status, 0)
	assert.ok(allowedDel.stdout.includes('mock-ok:repo delete a/b'))

	// 5) 非 JSON 大输出流式落盘至 0700 专用目录 + 0600 文件 + 首尾摘要 + 保留退出码
	const offloaded = runShim(['run', 'logs', '1'], { DSH_GT_REAL_BIN: mockGt, DSH_GT_MAX_OUTPUT_BYTES: '1024' })
	assert.equal(offloaded.status, 7, 'shim 必须保留上游退出码')
	assert.ok(offloaded.stdout.includes('log line 1 '))
	assert.ok(offloaded.stdout.includes('log line 200 '))
	assert.ok(offloaded.stdout.includes('已截断'))
	const savedMatch = /（0600）：([^\s（]+)/.exec(offloaded.stdout)
	assert.ok(savedMatch, '应输出完整日志落盘路径')
	const savedLogPath = savedMatch[1]
	try {
		assert.ok(savedLogPath.includes('dsh-gt-spool-'), '应落盘到专用 dsh-gt-spool-* 目录')
		assert.equal(statSync(dirname(savedLogPath)).mode & 0o777, 0o700, 'spool 目录权限应为 0700')
		assert.equal(statSync(savedLogPath).mode & 0o777, 0o600, '落盘日志权限应为 0600')
		assert.ok(readFileSync(savedLogPath, 'utf8').includes('log line 100 '))
	} finally {
		rmSync(savedLogPath, { force: true })
	}

	// 6) --json / -q 输出绝不从中间截断破坏 JSON 结构
	const rawJson = runShim(['api', 'repos/a/b', '--json', 'items'], {
		DSH_GT_REAL_BIN: mockGt,
		DSH_GT_MAX_JSON_BYTES: '1024',
	})
	assert.equal(rawJson.status, 0)
	assert.ok(rawJson.stdout.includes('为避免截断破坏 JSON 结构'))
	const jsonPath = rawJson.stdout.split('\n').find((line) => line.startsWith('/'))
	assert.ok(jsonPath)
	try {
		const parsedJson = JSON.parse(readFileSync(jsonPath, 'utf8'))
		assert.equal(parsedJson.items.length, 120)
	} finally {
		rmSync(jsonPath, { force: true })
	}

	const rawJqShort = runShim(['-q', '.', 'api', 'repos/a/b'], {
		DSH_GT_REAL_BIN: mockGt,
		DSH_GT_MAX_JSON_BYTES: '1024',
	})
	assert.equal(rawJqShort.status, 0)
	assert.ok(rawJqShort.stdout.includes('为避免截断破坏 JSON 结构'), '-q 短参数应按 JSON 模式保护')
	const jqPath = rawJqShort.stdout.split('\n').find((line) => line.startsWith('/'))
	assert.ok(jqPath)
	rmSync(jqPath, { force: true })

	// 6b) JSON 落盘失败时不得输出半截损坏 JSON
	const badTmpFile = writeTemp('not-a-dir', 'x', 0o600)
	const jsonSpoolFail = runShim(['api', 'repos/a/b', '--json', 'items'], {
		DSH_GT_REAL_BIN: mockGt,
		DSH_GT_MAX_JSON_BYTES: '1024',
		TMPDIR: badTmpFile,
	})
	assert.equal(jsonSpoolFail.status, 0)
	assert.ok(jsonSpoolFail.stdout.includes('为避免输出截断损坏的 JSON'))
	assert.equal(jsonSpoolFail.stdout.includes('{"items":'), false, '不得输出截断残缺的 JSON 内容')
	assert.ok(jsonSpoolFail.stderr.includes('落盘失败'))

	// 6c) 少量超长行（<= HEAD_LINES）不得重复打印，且单行长度必须有界
	const longLineMock = writeTemp(
		'mock-long.sh',
		'#!/bin/sh\nnode -e \'for (let i = 1; i <= 10; i++) console.log(`ROW-${i}-HEAD:` + "x".repeat(4000) + `:ROW-${i}-TAIL`)\'\n',
		0o755,
	)
	const longLineRes = runShim(['run', 'logs', '1'], { DSH_GT_REAL_BIN: longLineMock, DSH_GT_MAX_OUTPUT_BYTES: '1024' })
	assert.equal(longLineRes.status, 0)
	assert.equal(longLineRes.stdout.split('ROW-1-HEAD:').length - 1, 1, '少量超长行不得重复打印首尾两遍')
	assert.equal(longLineRes.stdout.split('ROW-10-TAIL').length - 1, 1, '每条超长行应保留行尾且仅出现一次')
	assert.ok(longLineRes.stdout.includes('单行过长，已省略'), '超长单行必须在预览中截断')
	assert.ok(longLineRes.stdout.length < 16 * 1024, `预览 stdout 必须严格有界（实际 ${longLineRes.stdout.length}）`)
	const longSaved = /（0600）：([^\s（]+)/.exec(longLineRes.stdout)
	assert.ok(longSaved)
	rmSync(longSaved[1], { force: true })

	// 6d) 40 < 总行数 <= 120 时 headLines 与 tailLines 不得重叠重复
	const midLineMock = writeTemp(
		'mock-mid.sh',
		'#!/bin/sh\nnode -e \'for (let i = 1; i <= 60; i++) console.log(`MID-LINE-${i} ` + "y".repeat(60))\'\n',
		0o755,
	)
	const midLineRes = runShim(['run', 'logs', '1'], { DSH_GT_REAL_BIN: midLineMock, DSH_GT_MAX_OUTPUT_BYTES: '1024' })
	assert.equal(midLineRes.status, 0)
	assert.equal(midLineRes.stdout.split('MID-LINE-1 ').length - 1, 1, '第 1 行不得重复输出')
	assert.equal(midLineRes.stdout.split('MID-LINE-40 ').length - 1, 1, '第 40 行不得重复输出')
	assert.equal(midLineRes.stdout.split('MID-LINE-60 ').length - 1, 1, '第 60 行应输出且仅输出一次')
	const midSaved = /（0600）：([^\s（]+)/.exec(midLineRes.stdout)
	assert.ok(midSaved)
	rmSync(midSaved[1], { force: true })

	// 6e) 中途落盘写入失败（如磁盘满/EFBIG）必须清理残缺文件并降级回退，绝不误报“完整输出已保存至”且保留尾部预览
	const midFailTmp = mkdtempSync(join(tempRoot, 'efbig-tmp-'))
	const midFailMock = writeTemp(
		'mock-midfail.sh',
		'#!/bin/sh\nnode -e \'for (let i = 1; i <= 160; i++) process.stdout.write(`STREAM-LINE-${i} ` + "z".repeat(40) + "\\n")\'\n',
		0o755,
	)
	const midFailRes = spawnSync(
		'sh',
		['-c', 'ulimit -f 1 && exec "$1" run logs 1', '_', GT_SHIM_BINARY],
		{
			encoding: 'utf8',
			env: {
				...process.env,
				DSH_GT_REAL_BIN: midFailMock,
				DSH_GT_MAX_OUTPUT_BYTES: '256',
				TMPDIR: midFailTmp,
			},
		},
	)
	assert.equal(midFailRes.status, 0)
	assert.equal(midFailRes.stdout.includes('完整输出已保存至'), false, '中途写入失败绝不得误报完整输出已保存')
	assert.ok(midFailRes.stdout.includes('落盘失败且输出超限'), '中途写入失败必须走有界预览降级文案')
	assert.ok(midFailRes.stdout.includes('STREAM-LINE-1 '), '降级预览应保留首部')
	assert.ok(midFailRes.stdout.includes('STREAM-LINE-160 '), '中途失败后的后续 chunk 仍须进入尾部预览')
	assert.ok(midFailRes.stderr.includes('落盘失败'))

	const midFailJsonRes = spawnSync(
		'sh',
		['-c', 'ulimit -f 1 && exec "$1" api repos/a/b --json items', '_', GT_SHIM_BINARY],
		{
			encoding: 'utf8',
			env: {
				...process.env,
				DSH_GT_REAL_BIN: mockGt,
				DSH_GT_MAX_JSON_BYTES: '256',
				TMPDIR: midFailTmp,
			},
		},
	)
	assert.equal(midFailJsonRes.status, 0)
	assert.equal(midFailJsonRes.stdout.includes('完整结果已保存至'), false, 'JSON 中途写入失败绝不得误报完整结果已保存')
	assert.ok(midFailJsonRes.stdout.includes('为避免输出截断损坏的 JSON'))
	assert.ok(midFailJsonRes.stderr.includes('落盘失败'))

	// 7) --raw-full 关闭落盘并被剥离不透传给真实 gt
	const fullOut = runShim(['run', 'logs', '1', '--raw-full'], { DSH_GT_REAL_BIN: mockGt, DSH_GT_MAX_OUTPUT_BYTES: '1024' })
	assert.equal(fullOut.status, 7)
	assert.ok(fullOut.stdout.includes('log line 100 '))

	// 8) asyncHash: 篡改二进制后异步校验自动卸载已注册 skill 并告警
	let asyncDisposed = 0
	const asyncWarnings = []
	const asyncCtx = {
		logger: { warn: (...args) => asyncWarnings.push(args.map(String).join(' ')) },
		skills: { register: () => () => { asyncDisposed += 1 } },
	}
	const asyncBadInfo = writeVersionInfo('gt-async-bad.json', { sha256: '0'.repeat(64) })
	registerAgentSkill(asyncCtx, {
		binaryPath: validBinary,
		versionInfoPath: asyncBadInfo,
		skillPath: validSkillPath,
		preamblePath,
		asyncHash: true,
	})
	await new Promise((resolve) => setTimeout(resolve, 60))
	assert.equal(asyncDisposed, 1, 'asyncHash 校验失败时应自动调用 disposer 卸载 skill')
	assert.ok(asyncWarnings.some((w) => w.includes('异步 SHA-256 校验失败')))
} finally {
	rmSync(tempRoot, { recursive: true, force: true })
}

console.log(
	`PASS  skill=%s  source=official:%s  gt=%s  platform=%s  sha256=%s  versionSmoke=ok  schemaSmoke=ok`,
	skill.name,
	upstream.tag,
	info.version,
	info.platform,
	actualHash.slice(0, 12),
)
