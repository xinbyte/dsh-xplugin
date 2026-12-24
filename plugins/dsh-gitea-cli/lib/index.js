import { createHash } from 'node:crypto'
import { accessSync, closeSync, constants, createReadStream, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillDocument } from './frontmatter.js'

export { parseSkillDocument }

export const name = 'gitea-cli'

export const inject = ['skills']

const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

export const SKILL_NAME = 'gt'

export const GT_BINARY = join(PACKAGE_DIR, 'bin', 'gt')

export const GT_SHIM_DIR = join(PACKAGE_DIR, 'shim')

export const GT_SHIM_BINARY = join(GT_SHIM_DIR, 'gt')

export const GT_VERSION_INFO = join(PACKAGE_DIR, 'bin', 'gt-version.json')

export const SKILL_DIR = join(PACKAGE_DIR, 'skills', SKILL_NAME)

export const SKILL_PATH = join(SKILL_DIR, 'SKILL.md')

const SKILL_META_PATH = join(PACKAGE_DIR, 'lib', 'skill-meta.json')

const PREAMBLE_PATH = join(PACKAGE_DIR, 'skills', 'PLUGIN.md')

const RAPID_EDIT_WINDOW_MS = 2000
const HASH_CHUNK_BYTES = 256 * 1024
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

function setCachedSha256(path, signature, sha256) {
	if (sha256Cache.has(path)) sha256Cache.delete(path)
	sha256Cache.set(path, { signature, sha256 })
	while (sha256Cache.size > SHA256_CACHE_LIMIT) {
		const oldest = sha256Cache.keys().next()
		if (oldest.done) break
		sha256Cache.delete(oldest.value)
	}
}

function getCachedSha256(path, stats) {
	const signature = statSignature(stats)
	const cached = sha256Cache.get(path)
	const recentlyModified = Date.now() - stats.mtimeMs < RAPID_EDIT_WINDOW_MS
	if (cached !== undefined && cached.signature === signature && !recentlyModified) {
		sha256Cache.delete(path)
		sha256Cache.set(path, cached)
		return cached.sha256
	}
	return null
}

// 256 KiB 分块流式计算 SHA-256，避免冷启动时一次性分配 36 MB Buffer 峰值内存。
function sha256FileChunked(path) {
	const hash = createHash('sha256')
	const buffer = Buffer.allocUnsafe(HASH_CHUNK_BYTES)
	const fd = openSync(path, 'r')
	try {
		for (;;) {
			const bytesRead = readSync(fd, buffer, 0, HASH_CHUNK_BYTES, null)
			if (bytesRead === 0) break
			hash.update(bytesRead === HASH_CHUNK_BYTES ? buffer : buffer.subarray(0, bytesRead))
		}
	} finally {
		closeSync(fd)
	}
	return hash.digest('hex')
}

function sha256FileCached(path, stats) {
	const hit = getCachedSha256(path, stats)
	if (hit !== null) return { sha256: hit, cached: true }
	const sha256 = sha256FileChunked(path)
	setCachedSha256(path, statSignature(stats), sha256)
	return { sha256, cached: false }
}

function sha256FileAsync(path) {
	return new Promise((resolve, reject) => {
		const hash = createHash('sha256')
		const stream = createReadStream(path, { highWaterMark: HASH_CHUNK_BYTES })
		stream.on('data', (chunk) => hash.update(chunk))
		stream.on('error', reject)
		stream.on('end', () => resolve(hash.digest('hex')))
	})
}

function preflightBinary({ binaryPath, versionInfoPath, runtime }) {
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
	return { ok: true, stats, info }
}

function verifyHashResult({ binaryPath, versionInfoPath, info, sha256, hashCached }) {
	if (sha256 !== info.sha256) {
		sha256Cache.delete(binaryPath)
		return {
			ok: false,
			reason: 'sha256-mismatch',
			binaryPath,
			versionInfoPath,
			info,
			expectedSha256: info.sha256,
			actualSha256: sha256,
			message: `内置 gt 二进制 SHA-256 与版本元数据不一致（${binaryPath}）：期望 ${info.sha256}，实际 ${sha256}`,
		}
	}
	return { ok: true, binaryPath, versionInfoPath, info, sha256, hashCached }
}

export function validateGtBinary({ binaryPath = GT_BINARY, versionInfoPath = GT_VERSION_INFO, runtime } = {}) {
	const pre = preflightBinary({ binaryPath, versionInfoPath, runtime })
	if (!pre.ok) return pre
	let hashed
	try {
		hashed = sha256FileCached(binaryPath, pre.stats)
	} catch (error) {
		return {
			ok: false,
			reason: 'binary-unreadable',
			binaryPath,
			versionInfoPath,
			message: `无法读取内置 gt 二进制以校验 SHA-256（${binaryPath}）：${errorMessage(error)}`,
		}
	}
	return verifyHashResult({ binaryPath, versionInfoPath, info: pre.info, sha256: hashed.sha256, hashCached: hashed.cached })
}

export async function validateGtBinaryAsync({ binaryPath = GT_BINARY, versionInfoPath = GT_VERSION_INFO, runtime } = {}) {
	const pre = preflightBinary({ binaryPath, versionInfoPath, runtime })
	if (!pre.ok) return pre
	const hit = getCachedSha256(binaryPath, pre.stats)
	if (hit !== null) {
		return verifyHashResult({ binaryPath, versionInfoPath, info: pre.info, sha256: hit, hashCached: true })
	}
	let sha256
	try {
		sha256 = await sha256FileAsync(binaryPath)
		setCachedSha256(binaryPath, statSignature(pre.stats), sha256)
	} catch (error) {
		return {
			ok: false,
			reason: 'binary-unreadable',
			binaryPath,
			versionInfoPath,
			message: `无法读取内置 gt 二进制以校验 SHA-256（${binaryPath}）：${errorMessage(error)}`,
		}
	}
	return verifyHashResult({ binaryPath, versionInfoPath, info: pre.info, sha256, hashCached: false })
}

function loadSkillParsed(raw, skillPath, metaPath = SKILL_META_PATH) {
	if (skillPath === SKILL_PATH) {
		try {
			const cachedMeta = JSON.parse(readFileSync(metaPath, 'utf8'))
			const rawHash = createHash('sha256').update(raw, 'utf8').digest('hex')
			if (
				cachedMeta &&
				cachedMeta.sha256 === rawHash &&
				cachedMeta.meta &&
				typeof cachedMeta.meta.description === 'string' &&
				Number.isInteger(cachedMeta.bodyOffset) &&
				cachedMeta.bodyOffset >= 0 &&
				cachedMeta.bodyOffset <= raw.length
			) {
				return {
					ok: true,
					meta: cachedMeta.meta,
					body: raw.slice(cachedMeta.bodyOffset),
					error: null,
					fromBuildMeta: true,
				}
			}
		} catch {
			// fallback to runtime parser
		}
	}
	return parseSkillDocument(raw)
}

export function renderSkill(template, { binaryPath = GT_BINARY, shimDir = GT_SHIM_DIR, version = loadGtVersion() } = {}) {
	return template
		.replaceAll('{{GT_BIN}}', () => shellQuote(binaryPath))
		.replaceAll('{{GT_BIN_DIR}}', () => shellQuote(dirname(binaryPath)))
		.replaceAll('{{GT_SHIM_DIR}}', () => shellQuote(shimDir))
		.replaceAll('{{GT_VERSION}}', () => version)
}

export function apply(ctx) {
	ctx.effect(() => registerAgentSkill(ctx, { asyncHash: true }), 'gitea-cli: official gt skill')
}

export function registerAgentSkill(ctx, options = {}) {
	const {
		binaryPath = GT_BINARY,
		shimDir = GT_SHIM_DIR,
		versionInfoPath = GT_VERSION_INFO,
		skillPath = SKILL_PATH,
		skillDir = dirname(skillPath),
		preamblePath = PREAMBLE_PATH,
		asyncHash = false,
	} = options ?? {}

	let version
	let needsAsyncHash = false
	if (asyncHash) {
		const pre = preflightBinary({ binaryPath, versionInfoPath })
		if (!pre.ok) {
			warn(ctx, `gitea-cli: 内置 gt 校验失败，跳过注册官方 ${SKILL_NAME} skill：${pre.message}`)
			return () => {}
		}
		version = pre.info.version
		const cachedHash = getCachedSha256(binaryPath, pre.stats)
		if (cachedHash !== null) {
			const checked = verifyHashResult({ binaryPath, versionInfoPath, info: pre.info, sha256: cachedHash, hashCached: true })
			if (!checked.ok) {
				warn(ctx, `gitea-cli: 内置 gt 校验失败，跳过注册官方 ${SKILL_NAME} skill：${checked.message}`)
				return () => {}
			}
		} else {
			needsAsyncHash = true
		}
	} else {
		const validation = validateGtBinary({ binaryPath, versionInfoPath })
		if (!validation.ok) {
			warn(ctx, `gitea-cli: 内置 gt 校验失败，跳过注册官方 ${SKILL_NAME} skill：${validation.message}`)
			return () => {}
		}
		version = validation.info.version
	}

	let raw
	try {
		raw = readFileSync(skillPath, 'utf8')
	} catch (error) {
		warn(ctx, `gitea-cli: 无法读取官方 gt skill（${skillPath}）`, error)
		return () => {}
	}
	const parsed = loadSkillParsed(raw, skillPath)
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
			: `${renderSkill(preamble, { binaryPath, shimDir, version }).trimEnd()}\n\n${parsed.body.trimStart()}`
	const disposeSkill = ctx.skills.register({
		name: SKILL_NAME,
		description,
		content: instruction,
		source: 'runtime',
		path: skillPath,
		resourceBase: { kind: 'directory', path: skillDir },
	})
	if (!needsAsyncHash) return disposeSkill

	let disposed = false
	const cleanup = () => {
		if (disposed) return
		disposed = true
		disposeSkill?.()
	}
	validateGtBinaryAsync({ binaryPath, versionInfoPath })
		.then((result) => {
			if (disposed || result.ok) return
			warn(ctx, `gitea-cli: 异步 SHA-256 校验失败，已自动卸载 ${SKILL_NAME} skill：${result.message}`)
			cleanup()
		})
		.catch((error) => {
			if (disposed) return
			warn(ctx, `gitea-cli: 异步 SHA-256 校验异常，已自动卸载 ${SKILL_NAME} skill`, error)
			cleanup()
		})
	return cleanup
}

function warn(ctx, message, error) {
	const detail = error === undefined ? '' : error instanceof Error ? error.message : String(error)
	const line = detail === '' ? message : `${message}：${detail}`
	if (typeof ctx?.logger?.warn === 'function') ctx.logger.warn(line)
	else console.warn(line)
}
