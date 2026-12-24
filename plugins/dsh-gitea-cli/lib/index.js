import { createHash } from 'node:crypto'
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'gitea-cli'

export const inject = ['skills']

const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

export const SKILL_NAME = 'gt'

export const GT_BINARY = join(PACKAGE_DIR, 'bin', 'gt')

export const GT_VERSION_INFO = join(PACKAGE_DIR, 'bin', 'gt-version.json')

export const SKILL_DIR = join(PACKAGE_DIR, 'skills', SKILL_NAME)

export const SKILL_PATH = join(SKILL_DIR, 'SKILL.md')

const PREAMBLE_PATH = join(PACKAGE_DIR, 'skills', 'PLUGIN.md')

const FRONTMATTER_OPEN = /^---[ \t]*\r?\n/
const FRONTMATTER_CLOSE = /^---[ \t]*(?:\r?\n|$)/m
const BLOCK_HEADER = /^([>|])(?:([1-9])([+-])?|([+-])([1-9])?)?(?:[ \t]+#.*)?$/
const STRICT_SKILL_KEYS = new Set(['name', 'description', 'license'])
const RAPID_EDIT_WINDOW_MS = 2000
const sha256Cache = new Map()
const SHA256_CACHE_LIMIT = 16

function normalizeRuntimePlatform(runtime) {
	const platform = runtime?.platform ?? process.platform
	const rawArch = runtime?.arch ?? process.arch
	const archMap = { x64: 'amd64', ia32: '386', arm64: 'arm64' }
	const arch = archMap[rawArch] ?? rawArch
	return `${platform}-${arch}`
}

function normalizeDeclaredPlatform(value) {
	if (typeof value !== 'string' || value.trim() === '') return null
	const parts = value.trim().toLowerCase().split(/[-/]+/)
	if (parts.length < 2) return value.trim().toLowerCase()
	const archMap = { x86_64: 'amd64', x64: 'amd64', aarch64: 'arm64' }
	const os = parts[0]
	const arch = archMap[parts[1]] ?? parts[1]
	return `${os}-${arch}`
}

function statSignature(stats) {
	return `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}:${stats.ino}`
}

export function shellQuote(value) {
	return `'${String(value).replaceAll("'", "'\\''")}'`
}

function errorMessage(error) {
	return error instanceof Error ? error.message : String(error)
}

export function readGtVersionInfo(path = GT_VERSION_INFO) {
	let info
	try {
		info = JSON.parse(readFileSync(path, 'utf8'))
	} catch (error) {
		throw new Error(`无法读取版本元数据（${path}）：${errorMessage(error)}`)
	}
	if (info === null || typeof info !== 'object' || Array.isArray(info)) {
		throw new Error(`版本元数据格式非法（${path}）：应为 JSON 对象`)
	}
	if (typeof info.version !== 'string' || info.version.trim() === '') {
		throw new Error(`版本元数据缺少非空 version（${path}）`)
	}
	if (typeof info.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(info.sha256.trim())) {
		throw new Error(`版本元数据缺少合法 SHA-256（${path}）`)
	}
	return { ...info, version: info.version.trim(), sha256: info.sha256.trim().toLowerCase() }
}

export function loadGtVersion(path = GT_VERSION_INFO) {
	try {
		const info = JSON.parse(readFileSync(path, 'utf8'))
		return typeof info.version === 'string' && info.version.trim() !== '' ? info.version.trim() : 'unknown'
	} catch {
		return 'unknown'
	}
}

function sha256FileCached(path, stats) {
	const signature = statSignature(stats)
	const cached = sha256Cache.get(path)
	const recentlyModified = Date.now() - stats.mtimeMs < RAPID_EDIT_WINDOW_MS
	if (cached !== undefined && cached.signature === signature && !recentlyModified) {
		sha256Cache.delete(path)
		sha256Cache.set(path, cached)
		return { sha256: cached.sha256, cached: true }
	}
	const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex')
	if (sha256Cache.has(path)) sha256Cache.delete(path)
	sha256Cache.set(path, { signature, sha256 })
	while (sha256Cache.size > SHA256_CACHE_LIMIT) {
		const oldest = sha256Cache.keys().next()
		if (oldest.done) break
		sha256Cache.delete(oldest.value)
	}
	return { sha256, cached: false }
}

export function validateGtBinary({ binaryPath = GT_BINARY, versionInfoPath = GT_VERSION_INFO, runtime } = {}) {
	let stats
	try {
		stats = statSync(binaryPath)
	} catch (error) {
		return {
			ok: false,
			reason: 'binary-missing',
			binaryPath,
			versionInfoPath,
			message: `内置 gt 二进制不存在或不可访问（${binaryPath}）：${errorMessage(error)}`,
		}
	}
	if (!stats.isFile()) {
		return {
			ok: false,
			reason: 'binary-not-file',
			binaryPath,
			versionInfoPath,
			message: `内置 gt 路径不是普通文件（${binaryPath}）`,
		}
	}
	try {
		accessSync(binaryPath, constants.X_OK)
	} catch (error) {
		return {
			ok: false,
			reason: 'binary-not-executable',
			binaryPath,
			versionInfoPath,
			message: `内置 gt 二进制不可执行（${binaryPath}）：${errorMessage(error)}`,
		}
	}
	let info
	try {
		info = readGtVersionInfo(versionInfoPath)
	} catch (error) {
		return {
			ok: false,
			reason: 'version-info',
			binaryPath,
			versionInfoPath,
			message: errorMessage(error),
		}
	}
	const declaredPlatform = normalizeDeclaredPlatform(info.platform)
	const actualPlatform = normalizeRuntimePlatform(runtime)
	if (declaredPlatform !== null && declaredPlatform !== actualPlatform) {
		return {
			ok: false,
			reason: 'platform-mismatch',
			binaryPath,
			versionInfoPath,
			info,
			expectedPlatform: declaredPlatform,
			actualPlatform,
			message: `内置 gt 二进制平台不匹配：需要 ${declaredPlatform}，当前运行时为 ${actualPlatform}`,
		}
	}
	let hashed
	try {
		hashed = sha256FileCached(binaryPath, stats)
	} catch (error) {
		return {
			ok: false,
			reason: 'binary-unreadable',
			binaryPath,
			versionInfoPath,
			message: `无法读取内置 gt 二进制以校验 SHA-256（${binaryPath}）：${errorMessage(error)}`,
		}
	}
	if (hashed.sha256 !== info.sha256) {
		sha256Cache.delete(binaryPath)
		return {
			ok: false,
			reason: 'sha256-mismatch',
			binaryPath,
			versionInfoPath,
			info,
			expectedSha256: info.sha256,
			actualSha256: hashed.sha256,
			message: `内置 gt 二进制 SHA-256 与版本元数据不一致（${binaryPath}）：期望 ${info.sha256}，实际 ${hashed.sha256}`,
		}
	}
	return { ok: true, binaryPath, versionInfoPath, info, sha256: hashed.sha256, hashCached: hashed.cached }
}

function isBlank(line) {
	return /^[ \t]*$/.test(line)
}

function isComment(line) {
	return /^[ \t]*#/.test(line)
}

function hasTabIndent(line) {
	return /^[ \t]*\t/.test(line)
}

function stripPlainComment(value) {
	const match = /(?:^|[ \t])#/.exec(value)
	if (!match) return value.trim()
	return match.index === 0 ? '' : value.slice(0, match.index).trimEnd()
}

function parseDoubleQuoted(raw) {
	let end = -1
	for (let i = 1; i < raw.length; i += 1) {
		if (raw[i] === '\\') {
			i += 1
			continue
		}
		if (raw[i] === '"') {
			end = i
			break
		}
	}
	if (end === -1) throw new Error('双引号字符串未闭合')
	const remainder = raw.slice(end + 1).trim()
	if (remainder !== '' && !remainder.startsWith('#')) throw new Error('双引号字符串后存在多余内容')
	try {
		return JSON.parse(raw.slice(0, end + 1))
	} catch (error) {
		throw new Error(`双引号字符串转义非法：${errorMessage(error)}`)
	}
}

function parseSingleQuoted(raw) {
	let value = ''
	let i = 1
	let closed = false
	while (i < raw.length) {
		if (raw[i] === "'") {
			if (raw[i + 1] === "'") {
				value += "'"
				i += 2
				continue
			}
			closed = true
			i += 1
			break
		}
		value += raw[i]
		i += 1
	}
	if (!closed) throw new Error('单引号字符串未闭合')
	const remainder = raw.slice(i).trim()
	if (remainder !== '' && !remainder.startsWith('#')) throw new Error('单引号字符串后存在多余内容')
	return value
}

function foldBlockLines(lines) {
	let out = ''
	let pendingBreaks = 0
	let previousMoreIndented = false
	for (const line of lines) {
		if (line === '') {
			pendingBreaks += 1
			continue
		}
		const moreIndented = /^[ \t]/.test(line)
		if (out === '') {
			if (pendingBreaks > 0) out += '\n'.repeat(pendingBreaks)
			out += line
		} else {
			if (pendingBreaks > 0) out += '\n'.repeat(pendingBreaks)
			else if (moreIndented || previousMoreIndented) out += '\n'
			else out += ' '
			out += line
		}
		pendingBreaks = 0
		previousMoreIndented = moreIndented
	}
	return out
}

function formatBlockScalar(style, chomp, rawLines) {
	let end = rawLines.length
	while (end > 0 && rawLines[end - 1] === '') end -= 1
	const trailingBlanks = rawLines.length - end
	const content = rawLines.slice(0, end)
	const text = style === '|' ? content.join('\n') : foldBlockLines(content)
	if (chomp === '-') return text
	if (chomp === '+') {
		if (content.length === 0) return '\n'.repeat(trailingBlanks)
		return `${text}${'\n'.repeat(trailingBlanks + 1)}`
	}
	return content.length === 0 ? '' : `${text}\n`
}

function parseBlockScalar(style, chomp, explicitIndent, lines, startIndex) {
	let i = startIndex
	let blockIndent = explicitIndent
	const collected = []
	while (i < lines.length) {
		const line = lines[i]
		if (isBlank(line)) {
			collected.push('')
			i += 1
			continue
		}
		if (hasTabIndent(line)) throw new Error(`第 ${i + 2} 行缩进包含 Tab`)
		const lead = line.match(/^ */)[0].length
		if (lead === 0) break
		if (blockIndent === null) blockIndent = lead
		if (lead < blockIndent) {
			throw new Error(`第 ${i + 2} 行缩进不一致（块标量至少需要 ${blockIndent} 个空格）`)
		}
		collected.push(line.slice(blockIndent))
		i += 1
	}
	return { value: formatBlockScalar(style, chomp, collected), next: i }
}

function isNestedStructure(line) {
	return /^-(?:[ \t]|$)/.test(line) || /^[A-Za-z0-9_.-]+:(?:[ \t]|$)/.test(line)
}

function foldPlainLines(lines) {
	let out = ''
	let pendingBreaks = 0
	for (const line of lines) {
		if (line === '') {
			pendingBreaks += 1
			continue
		}
		if (out === '') {
			out += line
		} else {
			out += pendingBreaks > 0 ? '\n'.repeat(pendingBreaks) : ' '
			out += line
		}
		pendingBreaks = 0
	}
	return out
}

function collectPlainContinuation(lines, startIndex, raw) {
	let i = startIndex
	const collected = []
	let sawIndented = false
	while (i < lines.length) {
		const line = lines[i]
		if (isBlank(line)) {
			collected.push('')
			i += 1
			continue
		}
		if (isComment(line)) break
		if (/^[ \t]/.test(line)) {
			if (hasTabIndent(line)) throw new Error(`第 ${i + 2} 行缩进包含 Tab`)
			collected.push(line.trim())
			sawIndented = true
			i += 1
			continue
		}
		break
	}
	if (!sawIndented) return { lines: [], next: startIndex }
	while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
	if (raw !== '' && stripPlainComment(raw) === '') {
		throw new Error(`第 ${startIndex + 1} 行：注释后存在意外的缩进内容`)
	}
	return { lines: collected, next: i }
}

function parsePlainScalar(raw, continuation, lineNo) {
	if (raw.startsWith('[') || raw.startsWith('{')) {
		throw new Error(`第 ${lineNo} 行使用了不支持的 YAML flow 集合`)
	}
	const cleanRaw = stripPlainComment(raw)
	if (continuation.length === 0) {
		if (cleanRaw === '') return ''
		if (/^(?:~|null|Null|NULL)$/.test(cleanRaw)) return null
		return cleanRaw
	}
	const parts = []
	if (cleanRaw !== '') parts.push(cleanRaw)
	for (const line of continuation) {
		if (line === '') {
			parts.push('')
			continue
		}
		if (isNestedStructure(line)) {
			throw new Error(`第 ${lineNo} 行字段不支持嵌套结构：${line}`)
		}
		const clean = stripPlainComment(line)
		if (clean !== '') parts.push(clean)
	}
	while (parts.length > 0 && parts[0] === '') parts.shift()
	while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
	return parts.length === 0 ? '' : foldPlainLines(parts)
}

function assertNoIndentedContinuation(lines, startIndex) {
	let i = startIndex
	while (i < lines.length && isBlank(lines[i])) i += 1
	if (i < lines.length && !isComment(lines[i]) && /^[ \t]/.test(lines[i])) {
		throw new Error(`第 ${i + 2} 行：引号标量后存在意外的缩进内容`)
	}
}

export function parseSkillDocument(text) {
	const source = String(text).replace(/^\uFEFF/, '')
	const open = FRONTMATTER_OPEN.exec(source)
	if (!open) {
		return { ok: false, meta: {}, body: source, error: '缺少 YAML frontmatter 起始分隔符 ---' }
	}
	const rest = source.slice(open[0].length)
	const close = FRONTMATTER_CLOSE.exec(rest)
	if (!close) {
		return { ok: false, meta: {}, body: source, error: 'YAML frontmatter 缺少结束分隔符 ---' }
	}
	const frontmatterSource = rest.slice(0, close.index).replace(/\r?\n$/, '')
	const body = rest.slice(close.index + close[0].length)
	const lines = frontmatterSource === '' ? [] : frontmatterSource.split(/\r?\n/)
	const meta = {}
	try {
		let i = 0
		while (i < lines.length) {
			const line = lines[i]
			const lineNo = i + 2
			if (isBlank(line) || isComment(line)) {
				i += 1
				continue
			}
			if (hasTabIndent(line)) throw new Error(`第 ${lineNo} 行缩进包含 Tab`)
			if (/^[ \t]/.test(line)) throw new Error(`第 ${lineNo} 行缩进不合法：应为顶层 key: value`)
			const match = /^([A-Za-z0-9_.-]+):(?:[ \t]*(.*))?$/.exec(line)
			if (!match) throw new Error(`第 ${lineNo} 行无法解析为 key: value`)
			const key = match[1]
			const raw = (match[2] ?? '').trimEnd()
			if (Object.hasOwn(meta, key)) throw new Error(`第 ${lineNo} 行字段重复：${key}`)
			i += 1
			if (/^[>|]/.test(raw)) {
				const header = BLOCK_HEADER.exec(raw)
				if (!header) throw new Error(`第 ${lineNo} 行块标量头非法：${raw}`)
				const style = header[1]
				const explicitIndent = header[2] ?? header[5] ?? null
				const chomp = header[3] ?? header[4] ?? ''
				const block = parseBlockScalar(style, chomp, explicitIndent === null ? null : Number(explicitIndent), lines, i)
				meta[key] = block.value
				i = block.next
				continue
			}
			if (raw.startsWith('"')) {
				meta[key] = parseDoubleQuoted(raw)
				assertNoIndentedContinuation(lines, i)
				continue
			}
			if (raw.startsWith("'")) {
				meta[key] = parseSingleQuoted(raw)
				assertNoIndentedContinuation(lines, i)
				continue
			}
			const continuation = collectPlainContinuation(lines, i, raw)
			i = continuation.next
			if (!STRICT_SKILL_KEYS.has(key)) {
				const isFlow = raw.startsWith('[') || raw.startsWith('{')
				const hasNested = continuation.lines.some((line) => line !== '' && isNestedStructure(line))
				if (isFlow || hasNested) {
					continue
				}
			}
			meta[key] = parsePlainScalar(raw, continuation.lines, lineNo)
		}
	} catch (error) {
		return { ok: false, meta, body, error: errorMessage(error) }
	}
	return { ok: true, meta, body, error: null }
}

export function renderSkill(template, { binaryPath = GT_BINARY, version = loadGtVersion() } = {}) {
	return template
		.replaceAll('{{GT_BIN}}', () => shellQuote(binaryPath))
		.replaceAll('{{GT_BIN_DIR}}', () => shellQuote(dirname(binaryPath)))
		.replaceAll('{{GT_VERSION}}', () => version)
}

export function apply(ctx) {
	ctx.effect(() => registerAgentSkill(ctx), 'gitea-cli: official gt skill')
}

export function registerAgentSkill(ctx, options = {}) {
	const {
		binaryPath = GT_BINARY,
		versionInfoPath = GT_VERSION_INFO,
		skillPath = SKILL_PATH,
		skillDir = dirname(skillPath),
		preamblePath = PREAMBLE_PATH,
	} = options ?? {}
	const validation = validateGtBinary({ binaryPath, versionInfoPath })
	if (!validation.ok) {
		warn(ctx, `gitea-cli: 内置 gt 校验失败，跳过注册官方 ${SKILL_NAME} skill：${validation.message}`)
		return () => {}
	}
	let raw
	try {
		raw = readFileSync(skillPath, 'utf8')
	} catch (error) {
		warn(ctx, `gitea-cli: 无法读取官方 gt skill（${skillPath}）`, error)
		return () => {}
	}
	const parsed = parseSkillDocument(raw)
	if (!parsed.ok) {
		warn(ctx, `gitea-cli: 官方 gt skill（${skillPath}）frontmatter 解析失败，跳过注册`, parsed.error)
		return () => {}
	}
	const description = typeof parsed.meta.description === 'string' ? parsed.meta.description.trim() : ''
	if (description === '') {
		warn(ctx, `gitea-cli: 官方 gt skill（${skillPath}）缺少有效的 frontmatter description，跳过注册`)
		return () => {}
	}
	let preamble = ''
	try {
		preamble = readFileSync(preamblePath, 'utf8')
	} catch (error) {
		warn(ctx, `gitea-cli: 无法读取 skill 前言（${preamblePath}）`, error)
	}
	const instruction =
		preamble.trim() === ''
			? parsed.body.trimStart()
			: `${renderSkill(preamble, { binaryPath, version: validation.info.version }).trimEnd()}\n\n${parsed.body.trimStart()}`
	return ctx.skills.register({
		name: SKILL_NAME,
		description,
		content: instruction,
		source: 'runtime',
		path: skillPath,
		resourceBase: { kind: 'directory', path: skillDir },
	})
}

function warn(ctx, message, error) {
	const detail = error === undefined ? '' : error instanceof Error ? error.message : String(error)
	const line = detail === '' ? message : `${message}：${detail}`
	if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(line)
	else console.warn(line)
}
