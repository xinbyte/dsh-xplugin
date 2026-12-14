/**
 * dsh-npm-registries
 *
 * 让 DSH 的插件管理器能安装 / 更新来自第三方 npm 注册表（默认 Gitea npm）
 * 的包，同时不改动 profile 的默认文件：
 *
 * 1. 在 127.0.0.1 上起一个极小的 npm registry 元数据代理，按包名与优先级把请求
 *    路由到自定义源或 npm 官方源（先问的源 404 时回退到另一个）。
 * 2. 随包的 `cordis.patch.yml` 把这个代理设为 `plugin-manager` 行的
 *    `registry`，于是插件管理器的安装 / 更新检查会走到代理。
 * 3. 浏览器端（`./client`）在插件页提供配置页，可改源地址与优先级。
 *
 * Gitea 的 npm 实现只按固定结构体重建 packument（见 modules/packages/npm），
 * 发布包里的 `dsh` 自定义字段不会出现在 `pnpm view` 的结果里。插件管理器据此
 * 判断“是否组合包”，因此注册表安装 / 更新会被拒绝。代理对命中的路由做一层
 * 补全：按版本的 `dist.tarball` 下载 tarball，读取其中的 package.json，把
 * `dsh` 合并回 packument 的 version 对象。
 *
 * 这样 pnpm 始终只看到「一个注册表」，不会因为切换 `--registry` 而把 profile 里
 * 已有的 npm 官方源依赖全部重新解析（那会 404），第三方注册表的包也能以正常
 * 注册表 spec 安装，从而获得插件页的「可更新」检查与一键更新。
 */

import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'

import z from '@deepseek-ai/schemastery'

export const name = 'npm-registries'

/** 代理默认监听端口；`cordis.patch.yml` 里的回退地址必须与它一致。 */
export const DEFAULT_PORT = 4781
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/'
export const GITEA_NPM_REGISTRY = 'https://git.xinb.cc/api/packages/xinb/npm/'

const REGISTRY_URL = /^https?:\/\/[^\s]+$/
const FETCH_TIMEOUT_MS = 20000
const TARBALL_TIMEOUT_MS = 15000

/** 单个 tarball 的下载上限（压缩后）与解压上限，防止异常包拖垮代理。 */
const MAX_TARBALL_BYTES = 8 * 1024 * 1024
const MAX_UNPACKED_BYTES = 32 * 1024 * 1024

/** 每个 packument 最多补全的版本数，以及并发下载 tarball 的数量。 */
const MAX_ENRICH_VERSIONS = 32
const ENRICH_CONCURRENCY = 4

/** tarball 元数据缓存条目上限（按 tarball + integrity 去重，进程内有效）。 */
const MAX_CACHE_ENTRIES = 512

const gunzipAsync = promisify(gunzip)

/** 默认优先级：自定义源优先（与旧行为一致，dsh-* 先问自定义源）。 */
export const DEFAULT_PRIORITY = 'custom'

/** 默认走自定义源的包名：@xinb/ 作用域与四个自研 dsh-* 插件。 */
export const DEFAULT_MATCH = '^(?:@xinb/|dsh-(?:content-guard|ssh-key-guard|terminal-appearance|npm-registries)$)'

/** UI 表单里可编辑的字段都标记为 volatile：保存后原地生效，不重启插件。 */
export const Config = z.object({
	port: z.number().step(1).min(1).max(65535).default(DEFAULT_PORT),
	priority: z.union(['custom', 'official']).default(DEFAULT_PRIORITY).volatile(),
	customRegistries: z.array(z.string().pattern(REGISTRY_URL)).default([GITEA_NPM_REGISTRY]).volatile(),
	officialRegistry: z.string().pattern(REGISTRY_URL).default(DEFAULT_REGISTRY).volatile(),
	match: z.string().default(DEFAULT_MATCH).volatile(),
	enrich: z.boolean().default(true).volatile(),
	authTokenEnv: z.string().default('GITEA_TOKEN'),
	authTokenFile: z.string().default(''),
})

/** @typedef {{ port: number, priority: 'custom' | 'official', customRegistries: string[], officialRegistry: string, match: RegExp, matchSource: string, enrich: boolean, authTokenEnv: string, authTokenFile: string }} ProxySettings */

/**
 * 读取配置字段的当前值。volatile 字段在 Config 解析后是带 get() 的引用，
 * 设置页保存后同一个引用会返回新值，因此每次请求都重新读取。
 * @template T
 * @param {T | { get(): T }} value
 * @returns {T}
 */
function readConfigValue(value) {
	return value !== null && typeof value === 'object' && typeof value.get === 'function' ? value.get() : value
}

/**
 * 校验并规范化插件配置。
 * @param {Partial<Record<keyof ProxySettings, any>>} config
 * @returns {ProxySettings}
 */
export function normalizeConfig(config = {}) {
	const port = readConfigValue(config.port) ?? DEFAULT_PORT
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`dsh-npm-registries: port 必须是 1-65535 的整数（收到 ${String(port)}）`)
	}

	const priority = readConfigValue(config.priority) ?? DEFAULT_PRIORITY
	if (priority !== 'custom' && priority !== 'official') {
		throw new Error(`dsh-npm-registries: priority 只能是 custom 或 official（收到 ${String(priority)}）`)
	}

	const normalizeRegistry = (url, field) => {
		if (typeof url !== 'string' || !REGISTRY_URL.test(url)) {
			throw new Error(`dsh-npm-registries: ${field} 不是 http(s) URL：${String(url)}`)
		}
		return url.endsWith('/') ? url : `${url}/`
	}

	const rawCustom = readConfigValue(config.customRegistries) ?? [GITEA_NPM_REGISTRY]
	if (!Array.isArray(rawCustom)) {
		throw new Error('dsh-npm-registries: customRegistries 必须是数组')
	}
	const customRegistries = rawCustom.map((url, index) => normalizeRegistry(url, `customRegistries[${index}]`))

	const officialRegistry = normalizeRegistry(
		readConfigValue(config.officialRegistry) ?? DEFAULT_REGISTRY,
		'officialRegistry',
	)

	const matchSource = readConfigValue(config.match) ?? DEFAULT_MATCH
	if (typeof matchSource !== 'string' || matchSource.length === 0) {
		throw new Error('dsh-npm-registries: match 必须是非空正则字符串')
	}
	let match
	try {
		match = new RegExp(matchSource)
	} catch (error) {
		throw new Error(`dsh-npm-registries: 无效的 match 正则 ${JSON.stringify(matchSource)}：${error.message}`)
	}

	const enrich = readConfigValue(config.enrich) ?? true
	if (typeof enrich !== 'boolean') {
		throw new Error('dsh-npm-registries: enrich 必须是布尔值')
	}

	const authTokenEnv = readConfigValue(config.authTokenEnv) ?? 'GITEA_TOKEN'
	if (typeof authTokenEnv !== 'string') {
		throw new Error('dsh-npm-registries: authTokenEnv 必须是字符串')
	}
	const authTokenFile = readConfigValue(config.authTokenFile) ?? ''
	if (typeof authTokenFile !== 'string') {
		throw new Error('dsh-npm-registries: authTokenFile 必须是字符串')
	}

	return {
		port,
		priority,
		customRegistries,
		officialRegistry,
		match,
		matchSource,
		enrich,
		authTokenEnv,
		authTokenFile,
	}
}

/**
 * 为包名计算要依次询问的注册表地址。
 *
 * - 包名不匹配 match：只问 npm 官方源（自定义源只服务显式声明的包）。
 * - priority = custom：自定义源按顺序在前，官方源兜底。
 * - priority = official：官方源在前，官方源 404 时再问自定义源。
 *
 * 返回结果已去重。
 * @param {string} packageName
 * @param {ProxySettings} settings
 * @returns {string[]}
 */
export function routesFor(packageName, settings) {
	const official = settings.officialRegistry
	const custom = settings.customRegistries.filter((registry) => registry !== official)
	const matched = settings.match.test(packageName)
	const ordered = !matched
		? [official]
		: settings.priority === 'official'
			? [official, ...custom]
			: [...custom, official]
	return [...new Set(ordered)]
}

/**
 * @param {ProxySettings} settings
 * @param {{ log?: (message: string) => void }} [hooks]
 * @returns {import('node:http').Server}
 */
export function createRegistryProxyServer(settings, hooks = {}) {
	const log = hooks.log ?? (() => {})
	const loadDsh = createBundleMetadataLoader(settings, log)

	const server = http.createServer((request, response) => {
		handleRequest(request, response, settings, log, loadDsh).catch((error) => {
			log(`dsh-npm-registries: 处理 ${request.url} 失败：${error.message}`)
			if (!response.headersSent) response.writeHead(502, { 'content-type': 'text/plain' })
			response.end(`registry proxy error: ${error.message}`)
		})
	})

	server.on('error', (error) => {
		log(`dsh-npm-registries: 代理监听失败（127.0.0.1:${settings.port}）：${error.message}`)
	})

	return server
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {ProxySettings} settings
 * @param {(message: string) => void} log
 * @param {(tarball: string, manifest: Record<string, any>, registry: string) => Promise<object | undefined>} loadDsh
 */
async function handleRequest(request, response, settings, log, loadDsh) {
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		response.writeHead(405, { allow: 'GET, HEAD' })
		response.end()
		return
	}

	let packageName
	try {
		const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
		packageName = decodeURIComponent(pathname.replace(/^\//, ''))
	} catch {
		response.writeHead(400, { 'content-type': 'text/plain' })
		response.end('bad request')
		return
	}
	if (packageName === '' || packageName.includes('/') && !packageName.startsWith('@')) {
		response.writeHead(404, { 'content-type': 'application/json' })
		response.end(JSON.stringify({ error: 'not found' }))
		return
	}

	const accept = typeof request.headers.accept === 'string' ? request.headers.accept : 'application/json'
	const method = request.method === 'HEAD' ? 'HEAD' : 'GET'

	for (const registry of routesFor(packageName, settings)) {
		const target = new URL(encodeURIComponent(packageName), registry).toString()
		let upstream
		try {
			upstream = await fetch(target, {
				method,
				headers: { accept },
				signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
			})
		} catch (error) {
			log(`dsh-npm-registries: ${registry} 不可达（${packageName}）：${error.message}`)
			continue
		}
		if (upstream.status === 404) {
			await upstream.body?.cancel()
			continue
		}
		if (!upstream.ok) {
			log(`dsh-npm-registries: ${registry} 返回 HTTP ${upstream.status}（${packageName}）`)
			await upstream.body?.cancel()
			continue
		}

		// 只有自定义源需要补全 dsh 元数据；npm 官方源的 packument 自带完整 manifest。
		const enrich = method === 'GET' && settings.enrich
			&& registry !== settings.officialRegistry
			&& settings.customRegistries.includes(registry)
		if (enrich && (upstream.headers.get('content-type') ?? '').includes('json')) {
			const text = await upstream.text()
			let enriched = text
			try {
				const packument = JSON.parse(text)
				// 用重定向后的最终地址判断同源：git.xinb.cc 会 302 到
				// git.ixinb.com，而 dist.tarball 写的是最终主机的地址。
				await enrichPackument(packument, (tarball, manifest) => loadDsh(tarball, manifest, upstream.url))
				enriched = JSON.stringify(packument)
			} catch {
				// 非 packument 或上游 JSON 异常时原样转发。
			}
			const body = Buffer.from(enriched)
			response.writeHead(upstream.status, {
				'content-type': 'application/json; charset=utf-8',
				'content-length': String(body.length),
			})
			response.end(body)
			return
		}

		response.writeHead(upstream.status, {
			'content-type': upstream.headers.get('content-type') ?? 'application/json',
		})
		if (method === 'HEAD' || upstream.body === null) {
			response.end()
			return
		}
		await new Promise((resolve, reject) => {
			const body = Readable.fromWeb(/** @type {any} */ (upstream.body))
			body.on('error', reject)
			body.pipe(response).on('finish', resolve).on('error', reject)
		})
		return
	}

	response.writeHead(404, { 'content-type': 'application/json' })
	response.end(JSON.stringify({ error: 'not found' }))
}

/**
 * 把 tarball 里 package.json 的 `dsh` 字段合并回 packument 的 version 对象。
 * 只处理还没有 `dsh`、且带 `dist.tarball` 的版本；latest 优先，最多处理固定数量。
 * @param {any} packument
 * @param {(tarball: string, manifest: Record<string, any>) => Promise<object | undefined>} loadDsh
 * @returns {Promise<any>}
 */
export async function enrichPackument(packument, loadDsh) {
	if (!isObject(packument) || !isObject(packument.versions)) return packument
	const latest = isObject(packument['dist-tags']) ? packument['dist-tags'].latest : undefined
	const pending = Object.entries(packument.versions).filter(([, manifest]) => {
		return isObject(manifest) && manifest.dsh === undefined && typeof manifest.dist?.tarball === 'string'
	})
	pending.sort(([left], [right]) => Number(right === latest) - Number(left === latest))
	await mapLimit(pending.slice(0, MAX_ENRICH_VERSIONS), ENRICH_CONCURRENCY, async ([, manifest]) => {
		try {
			const dsh = await loadDsh(manifest.dist.tarball, manifest)
			if (dsh !== undefined) manifest.dsh = dsh
		} catch {
			// 补全失败时保留原 packument，不阻断安装。
		}
	})
	return packument
}

/**
 * 读取一个 npm tarball 的 `dsh` 字段：解压 gzip、扫描 tar 头、解析 package/package.json。
 * @param {Buffer} buffer
 * @returns {Promise<object | undefined>}
 */
export async function readDshFromTarball(buffer) {
	let tar = buffer
	if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
		try {
			tar = await gunzipAsync(buffer, { maxOutputLength: MAX_UNPACKED_BYTES })
		} catch {
			return undefined
		}
	}
	const text = findPackageJson(tar)
	if (text === undefined) return undefined
	try {
		const manifest = JSON.parse(text)
		const dsh = manifest?.dsh
		return isObject(dsh) && isObject(dsh.bundle) ? dsh : undefined
	} catch {
		return undefined
	}
}

/**
 * 创建一个带进程内缓存的 tarball 元数据读取器。
 * 认证头只发给与注册表同源的 tarball，避免把 token 泄漏给外部 dist.tarball 主机。
 * @param {ProxySettings} settings
 * @param {(message: string) => void} log
 * @returns {(tarball: string, manifest: Record<string, any>, registry: string) => Promise<object | undefined>}
 */
function createBundleMetadataLoader(settings, log) {
	const cache = new Map()
	let tokenPromise

	const readToken = () => {
		if (tokenPromise === undefined) tokenPromise = resolveAuthToken(settings)
		return tokenPromise
	}

	return async (tarball, manifest, registry) => {
		const key = `${typeof manifest?.dist?.integrity === 'string' ? manifest.dist.integrity : ''}|${tarball}`
		const cached = cache.get(key)
		if (cached !== undefined) return cached

		const promise = fetchBundleMetadata(tarball, registry, {
			readToken,
			log,
		}).catch((error) => {
			cache.delete(key)
			log(`dsh-npm-registries: 读取 tarball 元数据失败（${tarball}）：${error.message}`)
			return undefined
		})
		cache.set(key, promise)
		if (cache.size > MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value)
		return promise
	}
}

/**
 * @param {ProxySettings} settings
 * @returns {Promise<string | undefined>}
 */
async function resolveAuthToken(settings) {
	if (settings.authTokenEnv) {
		const fromEnv = process.env[settings.authTokenEnv]
		if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
	}
	if (settings.authTokenFile) {
		try {
			const value = await readFile(settings.authTokenFile, 'utf8')
			if (value.trim() !== '') return value.trim()
		} catch {
			// 没有配置或不可读时按匿名请求处理。
		}
	}
	return undefined
}

/**
 * @param {string} tarball
 * @param {string} registry
 * @param {{ readToken: () => Promise<string | undefined>, log: (message: string) => void }} context
 * @returns {Promise<object | undefined>}
 */
async function fetchBundleMetadata(tarball, registry, context) {
	let url
	try {
		url = new URL(tarball)
	} catch {
		return undefined
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined

	const headers = { accept: 'application/octet-stream' }
	const token = await context.readToken()
	if (token !== undefined && url.origin === new URL(registry).origin) {
		headers.authorization = `token ${token}`
	}

	let response
	try {
		response = await fetch(url, {
			headers,
			signal: AbortSignal.timeout(TARBALL_TIMEOUT_MS),
		})
	} catch {
		return undefined
	}
	if (!response.ok) {
		await response.body?.cancel()
		return undefined
	}
	const declared = Number(response.headers.get('content-length'))
	if (Number.isFinite(declared) && declared > MAX_TARBALL_BYTES) {
		await response.body?.cancel()
		return undefined
	}
	const buffer = Buffer.from(await response.arrayBuffer())
	if (buffer.length > MAX_TARBALL_BYTES) return undefined
	return readDshFromTarball(buffer)
}

/**
 * 在 tar 字节流中找 package/package.json；找不到时接受任意一层目录下的 package.json。
 * @param {Buffer} tar
 * @returns {string | undefined}
 */
function findPackageJson(tar) {
	let fallback
	let offset = 0
	while (offset + 512 <= tar.length) {
		const header = tar.subarray(offset, offset + 512)
		if (header[0] === 0) break
		const name = readTarString(header, 0, 100)
		const prefix = readTarString(header, 345, 155)
		const fullName = prefix === '' ? name : `${prefix}/${name}`
		const size = Number.parseInt(readTarString(header, 124, 12).trim(), 8)
		if (!Number.isFinite(size) || size < 0) break
		const start = offset + 512
		const end = start + size
		if (end > tar.length) break
		if (fullName === 'package/package.json') return tar.subarray(start, end).toString('utf8')
		if (fallback === undefined && /^[^/]+\/package\.json$/.test(fullName)) {
			fallback = tar.subarray(start, end).toString('utf8')
		}
		offset = start + Math.ceil(size / 512) * 512
	}
	return fallback
}

/**
 * @param {Buffer} header
 * @param {number} start
 * @param {number} length
 * @returns {string}
 */
function readTarString(header, start, length) {
	let end = start
	const limit = start + length
	while (end < limit && header[end] !== 0) end += 1
	return header.subarray(start, end).toString('utf8')
}

/**
 * 以固定并发度执行 worker。
 * @template T
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<void>} worker
 * @returns {Promise<void>}
 */
async function mapLimit(items, limit, worker) {
	let index = 0
	const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (index < items.length) {
			const current = index
			index += 1
			await worker(items[current])
		}
	})
	await Promise.all(runners)
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, any>}
 */
function isObject(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 启动代理。返回的 dispose 会关闭服务器；端口占用等异步错误只记录日志，不抛出。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Partial<ProxySettings>} config
 */
export function apply(ctx, config = {}) {
	const settings = normalizeConfig(config)
	if (config.routes !== undefined) {
		ctx.logger?.warn?.('dsh-npm-registries: routes 已在 0.5.0 移除，请改用 customRegistries / match / priority')
	}
	// 自带配置页，关掉未来客户端可能生成的 schema 自动表单，避免同一个插件出现两套 UI。
	ctx.inject(['settings'], (child) => {
		child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
	})
	const server = createRegistryProxyServer(settings, { log: (message) => ctx.logger?.warn?.(message) })

	// 设置页保存的是 volatile 字段：不重启插件，原地刷新代理读取的路由设置。
	ctx.on('loader/volatile-update', () => {
		try {
			Object.assign(settings, normalizeConfig(config))
		} catch (error) {
			ctx.logger?.warn?.(`dsh-npm-registries: 配置更新未生效：${error.message}`)
		}
	})

	ctx.effect(() => {
		server.listen(settings.port, '127.0.0.1', () => {
			ctx.logger?.info?.(`dsh-npm-registries: 注册表代理监听 http://127.0.0.1:${settings.port}/`)
		})
		return () => {
			server.close()
		}
	}, 'npm-registries.proxy()')
}
