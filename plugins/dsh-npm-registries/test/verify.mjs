import assert from 'node:assert/strict'
import http from 'node:http'
import { gzipSync } from 'node:zlib'

import {
	DEFAULT_MATCH,
	DEFAULT_PORT,
	DEFAULT_PRIORITY,
	DEFAULT_REGISTRY,
	GITEA_NPM_REGISTRY,
	createRegistryProxyServer,
	enrichPackument,
	normalizeConfig,
	readDshFromTarball,
	routesFor,
} from '../lib/index.js'

// --- 配置与路由 ---------------------------------------------------------

const defaults = normalizeConfig()
assert.equal(defaults.port, DEFAULT_PORT)
assert.equal(defaults.priority, DEFAULT_PRIORITY)
assert.deepEqual(defaults.customRegistries, [GITEA_NPM_REGISTRY], '默认自定义源是 Gitea')
assert.equal(defaults.officialRegistry, DEFAULT_REGISTRY, '默认官方源是 registry.npmjs.org')
assert.equal(defaults.matchSource, DEFAULT_MATCH)
assert.equal(defaults.enrich, true, '默认补全 dsh 元数据')
assert.equal(defaults.authTokenEnv, 'GITEA_TOKEN', '默认从 GITEA_TOKEN 读取 token')
assert.equal(defaults.authTokenFile, '', '默认不读取 token 文件')

// 自定义优先：先问自定义源，官方源兜底。
assert.deepEqual(routesFor('dsh-content-guard', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
assert.deepEqual(routesFor('dsh-npm-registries', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
assert.deepEqual(routesFor('@xinb/anything', defaults), [GITEA_NPM_REGISTRY, DEFAULT_REGISTRY])
// 不匹配 match 的包只问官方源。
assert.deepEqual(routesFor('left-pad', defaults), [DEFAULT_REGISTRY])

// 官方优先：官方源在前，404 后再回退自定义源。
const officialFirst = normalizeConfig({ priority: 'official' })
assert.deepEqual(routesFor('dsh-content-guard', officialFirst), [DEFAULT_REGISTRY, GITEA_NPM_REGISTRY])
assert.deepEqual(routesFor('left-pad', officialFirst), [DEFAULT_REGISTRY])

// 多个自定义源保持配置顺序，并去掉与官方源重复的项。
const multi = normalizeConfig({
	customRegistries: ['https://a.example/npm', 'https://b.example/npm', 'https://registry.npmjs.org/'],
	officialRegistry: DEFAULT_REGISTRY,
	match: '^@corp/',
})
assert.deepEqual(routesFor('@corp/x', multi), ['https://a.example/npm/', 'https://b.example/npm/', DEFAULT_REGISTRY])
assert.deepEqual(routesFor('@corp/x', { ...multi, priority: 'official' }), [DEFAULT_REGISTRY, 'https://a.example/npm/', 'https://b.example/npm/'])

// 留空自定义源时只剩官方源。
const officialOnly = normalizeConfig({ customRegistries: [] })
assert.deepEqual(officialOnly.customRegistries, [])
assert.deepEqual(routesFor('dsh-content-guard', officialOnly), [DEFAULT_REGISTRY])

// 自定义源地址缺少结尾斜杠时自动补齐。
assert.deepEqual(normalizeConfig({ customRegistries: ['https://x.example/npm'] }).customRegistries, ['https://x.example/npm/'])

assert.throws(() => normalizeConfig({ port: 0 }), /port/)
assert.throws(() => normalizeConfig({ priority: 'newest' }), /priority/)
assert.throws(() => normalizeConfig({ customRegistries: 'https://x.example/' }), /customRegistries/)
assert.throws(() => normalizeConfig({ customRegistries: ['ftp://x'] }), /customRegistries/)
assert.throws(() => normalizeConfig({ customRegistries: [42] }), /customRegistries/)
assert.throws(() => normalizeConfig({ officialRegistry: 'not-a-url' }), /officialRegistry/)
assert.throws(() => normalizeConfig({ match: '(' }), /无效的 match/)
assert.throws(() => normalizeConfig({ match: '' }), /match/)
assert.throws(() => normalizeConfig({ enrich: 'yes' }), /enrich/)
assert.throws(() => normalizeConfig({ authTokenEnv: 1 }), /authTokenEnv/)
assert.throws(() => normalizeConfig({ authTokenFile: 1 }), /authTokenFile/)

// volatile 字段（设置页保存后的引用）按当前值读取。
const volatileValue = (value) => ({ get: () => value })
assert.deepEqual(
	normalizeConfig({ priority: volatileValue('official'), customRegistries: volatileValue([]) }).priority,
	'official',
)
assert.deepEqual(normalizeConfig({ customRegistries: volatileValue([]) }).customRegistries, [])

// --- tarball 解析 --------------------------------------------------------

/** 构造一个最小的 gzip tar，用于测试 package.json 提取。 */
function makeTarball(packageJson, entryName = 'package/package.json') {
	const content = Buffer.from(JSON.stringify(packageJson))
	const header = Buffer.alloc(512)
	header.write(entryName, 0, 'utf8')
	header.write(`${content.length.toString(8).padStart(11, '0')} `, 124, 'ascii')
	header.write('0', 156, 'ascii')
	const padding = Buffer.alloc((512 - (content.length % 512)) % 512)
	return gzipSync(Buffer.concat([header, content, padding, Buffer.alloc(1024)]))
}

const bundleDsh = { bundle: { patch: './cordis.patch.yml' }, compatibility: { dsh: '>=0.2.0' } }
assert.deepEqual(await readDshFromTarball(makeTarball({ name: 'x', version: '1.0.0', dsh: bundleDsh })), bundleDsh)
assert.equal(await readDshFromTarball(makeTarball({ name: 'x', version: '1.0.0' })), undefined, '没有 dsh 时返回 undefined')
assert.equal(
	await readDshFromTarball(makeTarball({ name: 'x', dsh: { compatibility: {} } })),
	undefined,
	'dsh 没有 bundle 时不注入',
)
assert.equal(await readDshFromTarball(Buffer.from('not a tarball')), undefined, '损坏的 tarball 不应抛错')
assert.deepEqual(
	await readDshFromTarball(makeTarball({ name: 'x', dsh: bundleDsh }, 'pkg/package.json')),
	bundleDsh,
	'非标准根目录也能找到 package.json',
)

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

function startTarballStub(files, authorization) {
	return new Promise((resolve) => {
		const server = http.createServer((request, response) => {
			if (authorization !== undefined && request.headers.authorization !== authorization) {
				response.writeHead(401)
				response.end()
				return
			}
			const name = decodeURIComponent(String(request.url ?? '/').replace(/^\//, ''))
			const body = files[name]
			if (body === undefined) {
				response.writeHead(404)
				response.end()
				return
			}
			response.writeHead(200, {
				'content-type': 'application/octet-stream',
				'content-length': String(body.length),
			})
			response.end(body)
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
	priority: 'custom',
	customRegistries: [`http://127.0.0.1:${portA}/`],
	officialRegistry: `http://127.0.0.1:${portB}/`,
	match: /^alpha$|^both$/,
	enrich: true,
	authTokenEnv: '',
	authTokenFile: '',
}
const proxy = createRegistryProxyServer(settings)
const proxyPort = await listen(proxy)
const base = `http://127.0.0.1:${proxyPort}/`

async function getFrom(origin, path) {
	const response = await fetch(origin + path)
	const text = await response.text()
	return { status: response.status, body: text ? JSON.parse(text) : null }
}

async function get(path) {
	return getFrom(base, path)
}

assert.deepEqual(await get('alpha'), { status: 200, body: { name: 'alpha', 'dist-tags': { latest: '1.0.0' } } })
assert.deepEqual(await get('beta'), { status: 200, body: { name: 'beta', 'dist-tags': { latest: '2.0.0' } } })
// 路由命中的注册表先问：both 在 A 与 B 都有，取 A。
assert.deepEqual(await get('both'), { status: 200, body: { name: 'both-from-a' } })
// 没有路由命中且兜底也没有：404。
assert.deepEqual(await get('gamma'), { status: 404, body: { error: 'not found' } })
// 不匹配 match 的包直接问官方源。
assert.deepEqual(await get('%40x%2Fy'), { status: 200, body: { name: '@x/y' } })

const head = await fetch(base + 'alpha', { method: 'HEAD' })
assert.equal(head.status, 200)
assert.equal(head.headers.get('content-type'), 'application/json')

const post = await fetch(base + 'alpha', { method: 'POST' })
assert.equal(post.status, 405)

// 官方优先：both 在 A 与 B 都有，应取 B。
const officialProxy = createRegistryProxyServer({ ...settings, priority: 'official' })
const officialBase = `http://127.0.0.1:${await listen(officialProxy)}/`
assert.deepEqual(await getFrom(officialBase, 'both'), { status: 200, body: { name: 'both-from-b' } })
assert.deepEqual(await getFrom(officialBase, 'alpha'), { status: 200, body: { name: 'alpha', 'dist-tags': { latest: '1.0.0' } } })

// 运行中刷新 settings（模拟设置页保存后 Host 原地更新）。
settings.priority = 'official'
assert.deepEqual(await get('both'), { status: 200, body: { name: 'both-from-b' } })
settings.priority = 'custom'

for (const server of [proxy, upstreamA, upstreamB]) {
	await new Promise((resolve) => server.close(resolve))
}
await new Promise((resolve) => officialProxy.close(resolve))

// --- packument 元数据补全 ------------------------------------------------

const tarballStub = await startTarballStub({
	'alpha-1.0.0.tgz': makeTarball({ name: 'alpha', version: '1.0.0' }),
	'alpha-1.1.0.tgz': makeTarball({ name: 'alpha', version: '1.1.0', dsh: bundleDsh }),
	'beta-2.0.0.tgz': makeTarball({ name: 'beta', version: '2.0.0', dsh: bundleDsh }),
})
const tarballPort = String(tarballStub.address().port)

const packumentA = await startStub({
	alpha: {
		name: 'alpha',
		'dist-tags': { latest: '1.1.0' },
		versions: {
			'1.0.0': {
				name: 'alpha',
				version: '1.0.0',
				dist: { tarball: `http://127.0.0.1:${tarballPort}/alpha-1.0.0.tgz`, integrity: 'sha512-a' },
			},
			'1.1.0': {
				name: 'alpha',
				version: '1.1.0',
				dist: { tarball: `http://127.0.0.1:${tarballPort}/alpha-1.1.0.tgz`, integrity: 'sha512-b' },
			},
		},
	},
	beta: {
		name: 'beta',
		'dist-tags': { latest: '2.0.0' },
		versions: {
			'2.0.0': {
				name: 'beta',
				version: '2.0.0',
				dist: { tarball: `http://127.0.0.1:${tarballPort}/beta-2.0.0.tgz`, integrity: 'sha512-c' },
			},
		},
	},
})
const packumentPort = String(packumentA.address().port)

// 官方源用另一个 stub：正式环境里官方源不需要补全。
const officialStub = await startStub({
	beta: {
		name: 'beta',
		'dist-tags': { latest: '2.0.0' },
		versions: {
			'2.0.0': {
				name: 'beta',
				version: '2.0.0',
				dist: { tarball: `http://127.0.0.1:${tarballPort}/beta-2.0.0.tgz`, integrity: 'sha512-c' },
			},
		},
	},
})
const officialPort = String(officialStub.address().port)

const enrichSettings = {
	port: 0,
	priority: 'custom',
	customRegistries: [`http://127.0.0.1:${packumentPort}/`],
	officialRegistry: `http://127.0.0.1:${officialPort}/`,
	match: /^alpha$/,
	enrich: true,
	authTokenEnv: '',
	authTokenFile: '',
}
const enrichProxy = createRegistryProxyServer(enrichSettings)
const enrichBase = `http://127.0.0.1:${await listen(enrichProxy)}/`

const enriched = await getFrom(enrichBase, 'alpha')
assert.equal(enriched.body.versions['1.1.0'].dsh.bundle.patch, './cordis.patch.yml', '应把 latest 版本的 dsh 合并回 packument')
assert.equal(enriched.body.versions['1.0.0'].dsh, undefined, '没有 dsh 的版本不应被注入')
assert.equal(enriched.body.versions['1.1.0'].name, 'alpha', '其它字段应保持原样')

// 不匹配 match 的包走官方源，不补全。
const officialBeta = await getFrom(enrichBase, 'beta')
assert.equal(officialBeta.body.versions['2.0.0'].dsh, undefined, '官方源不补全 dsh 元数据')

// enrich=false 时自定义源也不补全。
const noEnrichProxy = createRegistryProxyServer({ ...enrichSettings, enrich: false })
const noEnrichBase = `http://127.0.0.1:${await listen(noEnrichProxy)}/`
const notEnriched = await getFrom(noEnrichBase, 'alpha')
assert.equal(notEnriched.body.versions['1.1.0'].dsh, undefined, 'enrich=false 时不应补全')

// 认证：token 只发给与注册表同源的 tarball。
const authTarball = makeTarball({ name: 'alpha', version: '1.1.0', dsh: bundleDsh })
let authPort
const authUpstream = http.createServer((request, response) => {
	if (request.url === '/alpha') {
		const tarball = `http://127.0.0.1:${authPort}/alpha-1.1.0.tgz`
		response.writeHead(200, { 'content-type': 'application/json' })
		response.end(JSON.stringify({
			name: 'alpha',
			'dist-tags': { latest: '1.1.0' },
			versions: {
				'1.1.0': { name: 'alpha', version: '1.1.0', dist: { tarball, integrity: 'sha512-d' } },
			},
		}))
		return
	}
	if (request.headers.authorization !== 'token test-secret') {
		response.writeHead(401)
		response.end()
		return
	}
	response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(authTarball.length) })
	response.end(authTarball)
})
authPort = await listen(authUpstream)
process.env.TEST_REGISTRY_TOKEN = 'test-secret'
const authSettings = {
	port: 0,
	priority: 'custom',
	customRegistries: [`http://127.0.0.1:${authPort}/`],
	officialRegistry: 'http://127.0.0.1:1/',
	match: /^alpha$/,
	enrich: true,
	authTokenEnv: 'TEST_REGISTRY_TOKEN',
	authTokenFile: '',
}
const authProxy = createRegistryProxyServer(authSettings)
const authBase = `http://127.0.0.1:${await listen(authProxy)}/`
const authenticated = await getFrom(authBase, 'alpha')
assert.equal(
	authenticated.body.versions['1.1.0'].dsh?.bundle?.patch,
	'./cordis.patch.yml',
	'发送到同源 tarball 的 token 应可用',
)
delete process.env.TEST_REGISTRY_TOKEN

// 安全：token 不能发给与注册表不同源的 tarball。
let crossAuth = 'none'
const crossTarball = http.createServer((request, response) => {
	crossAuth = request.headers.authorization ?? ''
	const body = makeTarball({ name: 'alpha', version: '1.1.0', dsh: bundleDsh })
	response.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(body.length) })
	response.end(body)
})
const crossTarballPort = await listen(crossTarball)
const crossPackumentStub = await startStub({
	alpha: {
		name: 'alpha',
		'dist-tags': { latest: '1.1.0' },
		versions: {
			'1.1.0': {
				name: 'alpha',
				version: '1.1.0',
				dist: { tarball: `http://127.0.0.1:${crossTarballPort}/alpha-1.1.0.tgz`, integrity: 'sha512-e' },
			},
		},
	},
})
const crossPackumentPort = String(crossPackumentStub.address().port)
process.env.TEST_REGISTRY_TOKEN = 'test-secret'
const crossSettings = {
	port: 0,
	priority: 'custom',
	customRegistries: [`http://127.0.0.1:${crossPackumentPort}/`],
	officialRegistry: 'http://127.0.0.1:1/',
	match: /^alpha$/,
	enrich: true,
	authTokenEnv: 'TEST_REGISTRY_TOKEN',
	authTokenFile: '',
}
const crossProxy = createRegistryProxyServer(crossSettings)
const crossBase = `http://127.0.0.1:${await listen(crossProxy)}/`
const crossed = await getFrom(crossBase, 'alpha')
assert.equal(crossed.body.versions['1.1.0'].dsh?.bundle?.patch, './cordis.patch.yml', '不同源 tarball 仍可匿名读取')
assert.equal(crossAuth, '', '不同源 tarball 不应收到 Authorization')
delete process.env.TEST_REGISTRY_TOKEN

// 直接调用 enrichPackument 也应保持幂等：已有 dsh 的版本不再请求 tarball。
let calls = 0
const once = {
	'dist-tags': { latest: '1.0.0' },
	versions: { '1.0.0': { name: 'once', version: '1.0.0', dsh: bundleDsh, dist: { tarball: 'http://127.0.0.1:1/x.tgz' } } },
}
await enrichPackument(once, async () => {
	calls += 1
	return undefined
})
assert.equal(calls, 0, '已有 dsh 的版本不应触发 tarball 读取')

for (const server of [
	enrichProxy,
	noEnrichProxy,
	packumentA,
	officialStub,
	tarballStub,
	authProxy,
	authUpstream,
	crossProxy,
	crossPackumentStub,
	crossTarball,
]) {
	await new Promise((resolve) => server.close(resolve))
}

// --- 浏览器端字段解析 ----------------------------------------------------

let client
globalThis.window = {
	__ModuleLoader__: {
		load: ({ factory }) => {
			client = factory((id) => {
				if (id === 'react') return { createElement: () => null, useId: () => 'test-id' }
				return {
					SettingsForm: () => null,
					Switch: () => null,
					SettingsFormModel: class {
						constructor(scope, specs) { this.scope = scope; this.specs = specs }
						bind(project) { return { getSnapshot: project, subscribe: () => () => {} } }
						shell() { return { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false } }
						field() { return { text: '', overridden: false, invalid: false } }
						actions() { return { edit() {}, resetField() {}, save() {}, discard() {} } }
						dispose() {}
					},
				}
			})
		},
	},
}
await import('../lib/client.js')
assert.ok(client?.__test, '客户端应导出解析辅助函数')

const clientTests = client.__test
assert.deepEqual(clientTests.parseRegistryList('https://a.example/npm\nhttps://b.example/npm'), {
	kind: 'set',
	value: ['https://a.example/npm', 'https://b.example/npm'],
})
assert.deepEqual(clientTests.parseRegistryList('  \n '), { kind: 'set', value: [] })
assert.equal(clientTests.parseRegistryList('ftp://x'), undefined, '非 http(s) 地址应判为无效')
assert.equal(clientTests.parseRegistryList('https://a.example/\nnot-a-url'), undefined)
assert.deepEqual(clientTests.parseRegistryUrl('https://a.example/npm'), { kind: 'set', value: 'https://a.example/npm' })
assert.deepEqual(clientTests.parseRegistryUrl('  '), { kind: 'clear' })
assert.equal(clientTests.parseRegistryUrl('nope'), undefined)
assert.deepEqual(clientTests.parseMatch('^dsh-'), { kind: 'set', value: '^dsh-' })
assert.deepEqual(clientTests.parseMatch('  '), { kind: 'clear' })
assert.equal(clientTests.parseMatch('('), undefined, '无效正则应判为无效')

const specs = Object.fromEntries(clientTests.fieldSpecs().map((spec) => [spec.field, spec]))
assert.equal(specs.priority.format('official'), 'official')
assert.deepEqual(specs.priority.parse('custom'), { kind: 'set', value: 'custom' })
assert.equal(specs.priority.parse('latest'), undefined)
assert.equal(specs.customRegistries.format(['https://a.example/']), 'https://a.example/')
assert.deepEqual(specs.enrich.parse('false'), { kind: 'set', value: false })
assert.equal(specs.enrich.parse('yes'), undefined)

// --- 客户端注册的两个配置入口 -------------------------------------------

const registered = []
const fakeCtx = {
	effect: (fn) => fn(),
	locale: { register() {} },
	configForms: {
		get: (ns) => ({
			getSnapshot: () => ({ status: 'ready', writable: true, value: {} }),
			subscribe: () => () => {},
			mutate: async () => true,
		}),
	},
	slots: {
		inject: (_name, callback) => callback(),
		register: (options, component) => {
			assert.equal(typeof component, 'function')
			registered.push(options)
			return () => {}
		},
	},
}
client.apply(fakeCtx)
assert.deepEqual(
	registered.map((options) => options.name).sort(),
	['plugins.bundle.config', 'plugins.row.config'],
	'应同时注册包详情页与行详情页的配置入口',
)
assert.equal(registered.find((options) => options.name === 'plugins.bundle.config').key, 'dsh-npm-registries')
assert.equal(registered.find((options) => options.name === 'plugins.row.config').key, 'dsh-npm-registries#npm-registries')

console.log('dsh-npm-registries: ok')
