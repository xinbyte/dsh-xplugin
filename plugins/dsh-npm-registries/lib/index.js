/**
 * dsh-npm-registries
 *
 * 让 DSH 的插件管理器能安装 / 更新来自第三方 npm 注册表（默认 Gitea npm）
 * 的包，同时不改动 profile 的默认文件：
 *
 * 1. 在 127.0.0.1 上起一个极小的 npm registry 元数据代理，按包名把请求路由到
 *    对应注册表（第三方包 → Gitea npm，其余 → npm 官方源，并在 404 时回退）。
 * 2. 随包的 `cordis.patch.yml` 把这个代理地址追加到 `plugin-manager` 行的
 *    `fallbackRegistries`，于是插件管理器的安装 / 更新检查会走到代理。
 *
 * 这样 pnpm 始终只看到「一个注册表」，不会因为切换 `--registry` 而把 profile 里
 * 已有的 npm 官方源依赖全部重新解析（那会 404），第三方注册表的包也能以正常
 * 注册表 spec 安装，从而获得插件页的「可更新」检查与一键更新。
 */

import http from 'node:http'
import { Readable } from 'node:stream'

import z from '@deepseek-ai/schemastery'

export const name = 'npm-registries'

/** 代理默认监听端口；`cordis.patch.yml` 里的回退地址必须与它一致。 */
export const DEFAULT_PORT = 4781
export const DEFAULT_REGISTRY = 'https://registry.npmjs.org/'
export const GITEA_NPM_REGISTRY = 'https://git.xinb.cc/api/packages/xinb/npm/'

const REGISTRY_URL = /^https?:\/\/[^\s]+$/
const FETCH_TIMEOUT_MS = 20000

const DEFAULT_ROUTES = [
	{ match: '^@xinb\\/', registry: GITEA_NPM_REGISTRY },
	{
		match: '^dsh-(content-guard|ssh-key-guard|terminal-appearance|npm-registries)$',
		registry: GITEA_NPM_REGISTRY,
	},
]

export const Config = z.object({
	port: z.number().step(1).min(1).max(65535).default(DEFAULT_PORT),
	fallbackRegistry: z.string().pattern(REGISTRY_URL).default(DEFAULT_REGISTRY),
	routes: z
		.array(
			z.object({
				match: z.string(),
				registry: z.string().pattern(REGISTRY_URL),
			}),
		)
		.default(DEFAULT_ROUTES),
})

/** @typedef {{ port: number, fallbackRegistry: string, routes: { pattern: RegExp, registry: string }[] }} ProxySettings */

/**
 * 校验并规范化插件配置。
 * @param {Partial<ProxySettings> & { routes?: { match: string, registry: string }[] }} config
 * @returns {ProxySettings}
 */
export function normalizeConfig(config = {}) {
	const port = config.port ?? DEFAULT_PORT
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`dsh-npm-registries: port 必须是 1-65535 的整数（收到 ${String(port)}）`)
	}
	const fallbackRegistry = config.fallbackRegistry ?? DEFAULT_REGISTRY
	if (!REGISTRY_URL.test(fallbackRegistry)) {
		throw new Error(`dsh-npm-registries: fallbackRegistry 不是 http(s) URL：${fallbackRegistry}`)
	}
	const rawRoutes = config.routes ?? DEFAULT_ROUTES
	const routes = rawRoutes.map((route) => {
		if (!route || typeof route.match !== 'string' || typeof route.registry !== 'string') {
			throw new Error('dsh-npm-registries: routes 的每一项都需要 match 与 registry')
		}
		if (!REGISTRY_URL.test(route.registry)) {
			throw new Error(`dsh-npm-registries: routes 的 registry 不是 http(s) URL：${route.registry}`)
		}
		let pattern
		try {
			pattern = new RegExp(route.match)
		} catch (error) {
			throw new Error(`dsh-npm-registries: 无效的 match 正则 ${JSON.stringify(route.match)}：${error.message}`)
		}
		return { pattern, registry: route.registry }
	})
	return { port, fallbackRegistry, routes }
}

/**
 * 为包名计算要依次询问的注册表地址：命中的路由在前，默认注册表兜底，并去重。
 * @param {string} packageName
 * @param {ProxySettings} settings
 * @returns {string[]}
 */
export function routesFor(packageName, settings) {
	const registries = settings.routes
		.filter((route) => route.pattern.test(packageName))
		.map((route) => route.registry)
	registries.push(settings.fallbackRegistry)
	return [...new Set(registries)]
}

/**
 * @param {ProxySettings} settings
 * @param {{ log?: (message: string) => void }} [hooks]
 * @returns {import('node:http').Server}
 */
export function createRegistryProxyServer(settings, hooks = {}) {
	const log = hooks.log ?? (() => {})

	const server = http.createServer((request, response) => {
		handleRequest(request, response, settings, log).catch((error) => {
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
 */
async function handleRequest(request, response, settings, log) {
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
 * 启动代理。返回的 dispose 会关闭服务器；端口占用等异步错误只记录日志，不抛出。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Partial<ProxySettings>} config
 */
export function apply(ctx, config = {}) {
	const settings = normalizeConfig(config)
	const server = createRegistryProxyServer(settings, { log: (message) => ctx.logger?.warn?.(message) })

	ctx.effect(() => {
		server.listen(settings.port, '127.0.0.1', () => {
			ctx.logger?.info?.(`dsh-npm-registries: 注册表代理监听 http://127.0.0.1:${settings.port}/`)
		})
		return () => {
			server.close()
		}
	}, 'npm-registries.proxy()')
}
