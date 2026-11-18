import assert from 'node:assert/strict'
import http from 'node:http'

import {
	DEFAULT_PORT,
	DEFAULT_REGISTRY,
	GITEA_NPM_REGISTRY,
	createRegistryProxyServer,
	normalizeConfig,
	routesFor,
} from '../lib/index.js'

// --- 配置与路由 ---------------------------------------------------------

const defaults = normalizeConfig()
assert.equal(defaults.port, DEFAULT_PORT)
assert.equal(defaults.fallbackRegistry, DEFAULT_REGISTRY)
assert.equal(defaults.routes.length, 2)

assert.deepEqual(routesFor('dsh-content-guard', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
assert.deepEqual(routesFor('dsh-npm-registries', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
assert.deepEqual(routesFor('@xinb/anything', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
assert.deepEqual(routesFor('left-pad', defaults), [DEFAULT_REGISTRY])

assert.throws(() => normalizeConfig({ port: 0 }), /port/)
assert.throws(() => normalizeConfig({ fallbackRegistry: 'ftp://x' }), /fallbackRegistry/)
assert.throws(
	() => normalizeConfig({ routes: [{ match: '(', registry: GITEA_NPM_REGISTRY }] }),
	/无效的 match/,
)
assert.throws(() => normalizeConfig({ routes: [{ match: '^x$', registry: 'not-a-url' }] }), /registry/)

// --- 代理行为（本地 stub 上游，不访问外网） ------------------------------

function startStub(records) {
	return new Promise((resolve) => {
		const server = http.createServer((request, response) => {
			const name = decodeURIComponent(String(request.url ?? '/').replace(/^\//, ''))
			const body = records[name]
			if (body === undefined) {
				response.writeHead(404, { 'content-type': 'application/json' })
				response.end('{"error":"not found"}')
				return
			}
			response.writeHead(200, { 'content-type': 'application/json' })
			response.end(JSON.stringify(body))
		})
		server.listen(0, '127.0.0.1', () => resolve(server))
	})
}

function listen(server) {
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

const upstreamA = await startStub({
	alpha: { name: 'alpha', 'dist-tags': { latest: '1.0.0' } },
	both: { name: 'both-from-a' },
})
const upstreamB = await startStub({
	beta: { name: 'beta', 'dist-tags': { latest: '2.0.0' } },
	both: { name: 'both-from-b' },
	'@x/y': { name: '@x/y' },
})

const portA = String(upstreamA.address().port)
const portB = String(upstreamB.address().port)
const settings = {
	port: 0,
	fallbackRegistry: `http://127.0.0.1:${portB}/`,
	routes: [
		{ pattern: /^alpha$/, registry: `http://127.0.0.1:${portA}/` },
		{ pattern: /^both$/, registry: `http://127.0.0.1:${portA}/` },
	],
}
const proxy = createRegistryProxyServer(settings)
const proxyPort = await listen(proxy)
const base = `http://127.0.0.1:${proxyPort}/`

async function get(path) {
	const response = await fetch(base + path)
	const text = await response.text()
	return { status: response.status, body: text ? JSON.parse(text) : null }
}

assert.deepEqual(await get('alpha'), { status: 200, body: { name: 'alpha', 'dist-tags': { latest: '1.0.0' } } })
assert.deepEqual(await get('beta'), { status: 200, body: { name: 'beta', 'dist-tags': { latest: '2.0.0' } } })
// 路由命中的注册表先问：both 在 A 与 B 都有，取 A。
assert.deepEqual(await get('both'), { status: 200, body: { name: 'both-from-a' } })
// 没有路由命中且兜底也没有：404。
assert.deepEqual(await get('gamma'), { status: 404, body: { error: 'not found' } })
// scoped 包名解码后也能路由到兜底注册表。
assert.deepEqual(await get('%40x%2Fy'), { status: 200, body: { name: '@x/y' } })

const head = await fetch(base + 'alpha', { method: 'HEAD' })
assert.equal(head.status, 200)
assert.equal(head.headers.get('content-type'), 'application/json')

const post = await fetch(base + 'alpha', { method: 'POST' })
assert.equal(post.status, 405)

for (const server of [proxy, upstreamA, upstreamB]) {
	await new Promise((resolve) => server.close(resolve))
}

console.log('dsh-npm-registries: ok')
