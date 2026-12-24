import assert from 'node:assert/strict'
import test from 'node:test'

import { ContentGuardError, apply, normalizeSettings } from '../lib/index.js'

const silentLogger = { debug() {}, info() {}, warn() {} }

function makeCtx({ approval, agents, attachments, throwOn = {} } = {}) {
	const listeners = new Map()
	const ctx = {
		logger: silentLogger,
		on(event, callback) {
			if (!listeners.has(event)) listeners.set(event, [])
			listeners.get(event).push(callback)
			return () => {}
		},
		get(name) {
			if (throwOn[name] === true) throw new Error(`boom: ${name}`)
			if (name === 'approval') return approval
			if (name === 'agents') return agents
			if (name === 'attachments') return attachments
			return undefined
		},
		listeners,
	}
	return ctx
}

function llmListener(ctx) {
	const list = ctx.listeners.get('llm/stream')
	assert.ok(Array.isArray(list) && list.length === 1, 'one llm/stream listener registered')
	return list[0]
}

function streamOf(ctx, options, counter = { called: 0 }) {
	const listener = llmListener(ctx)
	const next = () =>
		(async function* () {
			counter.called += 1
			yield { type: 'finish', reason: { kind: 'stop' } }
		})()
	return { iterable: listener(options, next), counter }
}

async function collect(iterable) {
	const chunks = []
	for await (const chunk of iterable) chunks.push(chunk)
	return chunks
}

async function rejectionOf(iterable) {
	try {
		await collect(iterable)
	} catch (error) {
		return error
	}
	throw new Error('expected the guarded stream to reject')
}

function makeApproval(behavior = 'allowed-once') {
	const calls = []
	return {
		calls,
		request(req) {
			calls.push(req)
			if (typeof behavior === 'function') return behavior(req)
			return Promise.resolve(behavior)
		},
	}
}

const fakeAgent = { id: 'session-1', session: {} }
const agentsFor = () => ({ get: () => fakeAgent, currentInitiator: () => fakeAgent })

function makeAttachments(content) {
	return {
		async *readFileStream() {
			yield Buffer.from(content, 'utf8')
		},
	}
}

const PEM_MARKER = ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('')

const PEM_BODY =
	'MIIEowIBAAKCAQEA' + 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789+/aBcDeFgHiJkLmNoP'.repeat(4)
const PEM_KEY = `${PEM_MARKER}\n${PEM_BODY}\n${['-----END ', 'RSA PRIVATE KEY-----'].join('')}`
const TOKEN = ['sk-', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4p5Q6r7S8'].join('')
const SSH_CONFIG = ['Host', 'prod-db'].join(' ') + '\n  HostName 10.20.30.40\n  User deploy\n  IdentityFile ~/.ssh/prod_db_key'

const KEY_READ_COMMAND = 'cat ~/.ssh/id_rsa'

const SAFE_SSH_COMMAND = "ssh -F /home/user/.ssh/config prod-db 'systemctl status nginx'"

const CERT_TEXT = `${['-----BEGIN ', 'CERTIFICATE-----'].join('')}\nMIIBszCCAVmgAwIBAgIUQ2VydGlmaWNhdGVTYW1wbGUwCgYIKoZIhvcNAwIw\n${['-----END ', 'CERTIFICATE-----'].join('')}`

const SECRET_ASSIGNMENT = 'password: "S3cr3t-P@ssw0rd-2026"'

const ENV_ASSIGNMENT = 'password: process.env.DB_PASSWORD'

const OPENROUTER_KEY = ['sk-or-v1-', '1d965daf568ec9ad5f78058845a8549cfdbec6d473eef469eb10569c640219a8'].join('')

const FALSE_POSITIVE_CORPUS = [
	ENV_ASSIGNMENT,
	'token = getToken()',
	'secret: "${SECRET}"',
	'api_key: "changeme"',
	'cat ~/.ssh/config',
	'cat ~/.ssh/id_rsa.pub',
	"ssh prod 'uptime'",
	'cat README.md | grep id_rsa',
	'openssl x509 -in cert.pem -text -noout',
	'从文档复制：' + PEM_MARKER + '（示例，正文省略）',
	'AWS 文档示例 AKIAIOSFODNN7EXAMPLE',
	"const matchers = {\n  'uri-embedded-credentials': matchUriEmbeddedCredentials,\n  secret: getSecretValue,\n};",
	'token = process.env[options.tokenEnv]',
	'PWD=/home/user/workspace',
	"secret = request.headers['apikey']",
	'const secret = get_secret_key()',
	'token = $DB_TOKEN',
	'token = {{ vault_token }}',
	'password: "DB_PASSWORD_VALUE"',
	'token = config.apiToken',
	'token = os.environ["DB_TOKEN"]',
	'https://user:password@host/repo',
	'文档里的占位 URL 形如 https://user:password@host，把密码部分换掉即可',
	'deploy:password123@example.com（文档示例）',
	'Fixture value: AKIAABCDEFGHIJKLMNOP is sequential and not a real key',
	'password = "the quick brown fox"',
	'api_key: "abcd1234abcd1234"',
	'export TOKEN=abcdefghijklmnop',
	'sk-learn-pipeline-deployment-guide',
	'token_type: bearer',
	'secret_name: my-app-secret',
	'password_policy: strong',
	'Authorization: Bearer <token>',
	[
		'Fixture PEM with marker words (synthetic):',
		PEM_MARKER,
		'MIIEowIBAAKCAQEAe2eSyntheticFixtureNotARealKey0123456789ABCDEFAA',
		'ghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789012345AB',
		'AbCdEfGhIjKlMnOpQrStUvWxYzE2ESYNTHETICKEYBODY0123456789abcdefQrS',
		'ZzYyXxWwVvUuTtSsRrQqPpOoNnMmLlKkJjIiHhGgFfEeDdCcBbAa9876543210+/',
		['-----END ', 'RSA PRIVATE KEY-----'].join(''),
	].join('\n'),
]

function userMessage(text, id = 'm-1') {
	return { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] }
}

function fileMessage(name, id = 'm-file') {
	return {
		id,
		role: 'user',
		source: { kind: 'user' },
		content: [{ type: 'file', attachment: { attachmentId: `a-${name}`, name, bytes: 100 } }],
	}
}

function optionsOf(messages, extra = {}) {
	return { provider: 'fake', model: 'fake', messages, ...extra }
}

test('普通内容：不拦截，直接放行到下游', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage('帮我写一段排序代码')]))
	const chunks = await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(chunks.length, 1)
	assert.equal(approval.calls.length, 0)
})

test('enabled: false 时完全不介入', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { enabled: false })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(PEM_KEY)]))
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 0)
})

test('mode: block 直接拒绝：抛 CONTENT_GUARD_BLOCKED，下游未被调用', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { mode: 'block' })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(PEM_KEY)]))
	const error = await rejectionOf(iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /内容审查/)
	assert.match(error.message, /用户消息/)
	assert.equal(counter.called, 0)
	assert.equal(approval.calls.length, 0)
})

test('locale: en 时拒绝文案为英文（位置同样可读）', async () => {
	const ctx = makeCtx({ approval: makeApproval(), agents: agentsFor() })
	apply(ctx, { mode: 'block', locale: 'en' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /Content guard/)
	assert.match(error.message, /user message/)
	assert.match(error.message, /NOT sent to the model API/)
})

test('弹窗：reason 脱敏，displayReason 高亮命中原文（默认 popup）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const { iterable } = streamOf(ctx, optionsOf([userMessage(PEM_KEY)]))
	const error = await rejectionOf(iterable)
	const prompt = approval.calls[0]

	assert.equal(prompt.reason.includes(PEM_BODY), false)
	assert.equal(prompt.reason.includes('MIIEow'), false)

	assert.equal(typeof prompt.displayReason.zh, 'string')
	assert.equal(typeof prompt.displayReason.en, 'string')
	assert.match(prompt.displayReason.zh, /⟦/)
	assert.match(prompt.displayReason.zh, /MIIEow|BEGIN RSA PRIVATE KEY/)
	assert.match(prompt.displayReason.en, /⟦/)

	assert.equal(error.message.includes(PEM_BODY), false)
	assert.equal(error.message.includes('⟦'), false)
})

test('showMatchedContent: none 时弹窗也不展示命中原文', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { showMatchedContent: 'none' })
	await rejectionOf(streamOf(ctx, optionsOf([userMessage(PEM_KEY)])).iterable)
	const prompt = approval.calls[0]
	assert.equal(prompt.reason.includes(PEM_BODY), false)
	assert.equal(prompt.displayReason.zh.includes(PEM_BODY), false)
	assert.equal(prompt.displayReason.zh.includes('⟦'), false)
})

test('showMatchedContent: both 时错误文案附带高亮原文', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { showMatchedContent: 'both' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(PEM_KEY)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /⟦/)
	assert.match(error.message, /MIIEow|BEGIN RSA PRIVATE KEY/)
	assert.equal(approval.calls[0].reason.includes(PEM_BODY), false)
})

test('弹窗高亮文件名（附件名规则）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments('x') })
	apply(ctx, {})
	await rejectionOf(streamOf(ctx, optionsOf([fileMessage('id_rsa')])).iterable)
	const prompt = approval.calls[0]
	assert.match(prompt.displayReason.zh, /⟦id_rsa⟧/)
	assert.equal(prompt.reason.includes('⟦'), false)
})

test('mode: ask + 用户放行：下游继续，且同一内容只问一次（remember: session）', async () => {
	const approval = makeApproval('allowed-once')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const first = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
	await collect(first.iterable)
	assert.equal(first.counter.called, 1)
	assert.equal(approval.calls.length, 1)

	const second = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
	await collect(second.iterable)
	assert.equal(second.counter.called, 1)
	assert.equal(approval.calls.length, 1, 'second identical request uses cached grant')
})

test('remember: never 时每次请求都询问', async () => {
	const approval = makeApproval('allowed-once')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { remember: 'never' })
	await collect(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	await collect(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(approval.calls.length, 2)
})

test('remember: turn 时 turn/end 清空放行缓存', async () => {
	const approval = makeApproval('allowed-once')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { remember: 'turn' })
	await collect(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	const sessionEvent = ctx.listeners.get('session/event')[0]
	sessionEvent({ id: 'session-1' }, { type: 'turn/end' })
	await collect(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(approval.calls.length, 2)
})

test('用户拒绝：抛 CONTENT_GUARD_BLOCKED，下游未被调用', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
	const error = await rejectionOf(iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /拒绝/)
	assert.equal(counter.called, 0)
})

test('默认 timeoutMs=0：不创建超时定时器，一直等待人工确认', async () => {
	const realSetTimeout = globalThis.setTimeout
	let timerCalls = 0
	globalThis.setTimeout = (...args) => {
		timerCalls += 1
		return realSetTimeout(...args)
	}
	try {
		// 人工 30ms 后才点“允许一次”：默认无超时，应继续等待并放行。
		const approval = makeApproval(
			() => new Promise((resolve) => realSetTimeout(() => resolve('allowed-once'), 30)),
		)
		const ctx = makeCtx({ approval, agents: agentsFor() })
		apply(ctx, {})
		const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
		await collect(iterable)
		assert.equal(counter.called, 1)
		assert.equal(approval.calls.length, 1)
		assert.equal(timerCalls, 0, 'no approval timeout timer is scheduled by default')
	} finally {
		globalThis.setTimeout = realSetTimeout
	}
})

test('默认不超时：弹窗文案提示一直等待，不出现“自动拒绝”', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	const prompt = approval.calls[0]
	assert.match(prompt.reason, /一直等待/)
	assert.match(prompt.reason, /不会自动拒绝/)
	assert.equal(prompt.reason.includes('秒内不响应将自动拒绝'), false)
	assert.match(prompt.displayReason.zh, /一直等待/)
	assert.equal(prompt.displayReason.zh.includes('秒内不响应将自动拒绝'), false)
})

test('旧版显式 timeoutMs：超时自动拒绝（默认不启用）', async () => {
	const approval = makeApproval(
		(req) =>
			new Promise((resolve) => {
				req.signal.addEventListener('abort', () => resolve('cancelled'), { once: true })
			}),
	)
	const realSetTimeout = globalThis.setTimeout
	globalThis.setTimeout = (callback) => realSetTimeout(callback, 0)
	try {
		const ctx = makeCtx({ approval, agents: agentsFor() })
		apply(ctx, { timeoutMs: 5000 })
		const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
		const error = await rejectionOf(iterable)
		assert.equal(error.code, 'CONTENT_GUARD_TIMEOUT')
		assert.match(error.message, /自动拒绝/)
		assert.equal(counter.called, 0)
		assert.match(approval.calls[0].reason, /自动拒绝/)
	} finally {
		globalThis.setTimeout = realSetTimeout
	}
})

test('无 approval 服务：fail-closed 抛 CONTENT_GUARD_UNAVAILABLE', async () => {
	const ctx = makeCtx({ agents: agentsFor() })
	apply(ctx, {})
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
	const error = await rejectionOf(iterable)
	assert.equal(error.code, 'CONTENT_GUARD_UNAVAILABLE')
	assert.equal(counter.called, 0)
})

test('无 agent 可路由审批：fail-closed 抛 CONTENT_GUARD_UNAVAILABLE', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_UNAVAILABLE')
})

test('approval.request 自身抛错：按 unavailable fail-closed', async () => {
	const approval = {
		requests: 0,
		request() {
			this.requests += 1
			throw new Error('approval.request() outside an open turn')
		},
	}
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_UNAVAILABLE')
	assert.equal(approval.requests, 1)
})

test('附件文件名命中：id_rsa 即使无内容也可拦截', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments('x') })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([fileMessage('id_rsa')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(approval.calls[0].reason, /id_rsa/)
})

test('附件内容命中：普通文件名 + 内容含私钥也拦截；reason 脱敏、弹窗高亮', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments(PEM_KEY) })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([fileMessage('notes.txt')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.equal(error.message.includes(PEM_BODY), false)
	assert.equal(approval.calls[0].reason.includes(PEM_BODY), false)
	assert.match(approval.calls[0].displayReason.zh, /⟦/)
	assert.match(approval.calls[0].displayReason.zh, /notes\.txt/)
})

test('scanFileContents: false 时只按文件名规则', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments(PEM_KEY) })
	apply(ctx, { scanFileContents: false })
	const { iterable, counter } = streamOf(ctx, optionsOf([fileMessage('notes.txt')]))
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 0)
})

test('system 消息默认不扫描；scanSystem: true 时扫描', async () => {
	const approval = makeApproval('rejected')
	const systemMessage = { id: 'sys-1', role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: PEM_KEY }] }

	const ctxDefault = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(ctxDefault, {})
	const ok = streamOf(ctxDefault, optionsOf([systemMessage, userMessage('hi')]))
	await collect(ok.iterable)
	assert.equal(ok.counter.called, 1)

	const ctxScanSystem = makeCtx({ approval, agents: agentsFor() })
	apply(ctxScanSystem, { scanSystem: true })
	const error = await rejectionOf(streamOf(ctxScanSystem, optionsOf([systemMessage, userMessage('hi')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('scanRoles 之外的 role 不扫描（developer 默认不扫）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const developerMessage = { id: 'dev-1', role: 'developer', content: [{ type: 'text', text: TOKEN }] }
	await collect(streamOf(ctx, optionsOf([developerMessage])).iterable)
	assert.equal(approval.calls.length, 0)
})

test('skipAuxiliaryCalls: true 时跳过 compaction / session-title 调用', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { skipAuxiliaryCalls: true })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)], { purpose: 'compaction' }))
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 0)
})

test('默认扫描 compaction / session-title 并优先弹窗询问用户', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	for (const purpose of ['compaction', 'session-title']) {
		const error = await rejectionOf(
			streamOf(ctx, optionsOf([userMessage(TOKEN)], { purpose })).iterable,
		)
		assert.equal(error.code, 'CONTENT_GUARD_BLOCKED', `${purpose} 默认应询问用户并在拒绝时拦截`)
	}
	assert.equal(approval.calls.length, 2)
})

test('skipAuxiliaryCalls: false + ask：turn 之外无法弹窗时自动脱敏后放行，不泄露原文且不携带明文哈希', async () => {
	const approval = makeApproval(() => Promise.reject(new Error('approval.request() outside an open turn')))
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { skipAuxiliaryCalls: false })
	const origMessage = userMessage(TOKEN)
	const reqOptions = optionsOf([origMessage], { purpose: 'compaction' })
	const { iterable, counter } = streamOf(ctx, reqOptions)
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 1)
	assert.equal(origMessage.content[0].text, TOKEN, '原始消息对象不应被原地修改')
	assert.equal(reqOptions.messages[0].content[0].text.includes(TOKEN), false, '发往辅助调用的副本必须已脱敏')
	assert.match(reqOptions.messages[0].content[0].text, /\[REDACTED:api-token-formats:openai-key#1\]/)
})

test('skipAuxiliaryCalls: false + block：辅助调用仍被拦截', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { skipAuxiliaryCalls: false, mode: 'block' })
	const error = await rejectionOf(
		streamOf(ctx, optionsOf([userMessage(TOKEN)], { purpose: 'compaction' })).iterable,
	)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('非辅助调用在 turn 之外（approval 抛 out of turn）仍 fail-closed', async () => {
	const approval = makeApproval(() => Promise.reject(new Error('approval.request() outside an open turn')))
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_UNAVAILABLE')
})

test('skipAuxiliaryCalls 只跳过 compaction / session-title，其他 purpose 仍扫描', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { skipAuxiliaryCalls: true })
	const error = await rejectionOf(
		streamOf(ctx, optionsOf([userMessage(TOKEN)], { purpose: 'something-else' })).iterable,
	)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('blockedStrings 固定字符串命中', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { blockedStrings: ['PROJECT-INTERNAL-XYZ'] })
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage('这里包含 PROJECT-INTERNAL-XYZ 字样')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('allowedStrings 豁免命中的固定字符串', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { blockedStrings: ['PROJECT-INTERNAL-XYZ'], allowedStrings: ['PROJECT-INTERNAL-XYZ'] })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage('PROJECT-INTERNAL-XYZ')]))
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 0)
})

test('读取私钥的命令命中（critical：对密文的读取）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(KEY_READ_COMMAND)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('新增厂商检测器：OpenRouter/Groq token 命中', async () => {
	const groqKey = ['gsk_', 'vlgoga4F12UxqXlx3lXX3TnLKGR5f3t4U0r4mZx0aBDiqQg8Ga8l'].join('')
	const ctx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(ctx, { mode: 'block' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(OPENROUTER_KEY)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /OpenRouter/)

	const groqCtx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(groqCtx, { mode: 'block' })
	const groqError = await rejectionOf(streamOf(groqCtx, optionsOf([userMessage(groqKey)])).iterable)
	assert.equal(groqError.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(groqError.message, /Groq/)
})

test('不涉及密钥的 SSH 操作放行（ssh 命令 / -F 配置 / ssh config 片段）', async () => {
	for (const text of [SAFE_SSH_COMMAND, 'cat ~/.ssh/config', SSH_CONFIG, 'ssh -F /home/user/.ssh/config prod-db']) {
		const approval = makeApproval()
		const ctx = makeCtx({ approval, agents: agentsFor() })
		apply(ctx, {})
		const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(text)]))
		await collect(iterable)
		assert.equal(counter.called, 1, text)
		assert.equal(approval.calls.length, 0, text)
	}
})

test('误报语料（standard 档）全部放行', async () => {
	for (const text of FALSE_POSITIVE_CORPUS) {
		const approval = makeApproval()
		const ctx = makeCtx({ approval, agents: agentsFor() })
		apply(ctx, {})
		const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(text)]))
		await collect(iterable)
		assert.equal(counter.called, 1, `should pass: ${text}`)
		assert.equal(approval.calls.length, 0, `should not ask: ${text}`)
	}
})

test('disabledDetectors 只关闭指定厂商的 token 检测', async () => {
	const ghToken = ['ghp_', 'kB8nE9XAQGwcjnDJwIlbKj9WzpVJpI3lTa43'].join('')
	const disabled = makeApproval('rejected')
	const disabledCtx = makeCtx({ approval: disabled, agents: agentsFor() })
	apply(disabledCtx, { disabledDetectors: ['github-token'] })
	await collect(streamOf(disabledCtx, optionsOf([userMessage(ghToken)])).iterable)
	assert.equal(disabled.calls.length, 0)

	const enabled = makeApproval('rejected')
	const enabledCtx = makeCtx({ approval: enabled, agents: agentsFor() })
	apply(enabledCtx, {})
	const error = await rejectionOf(streamOf(enabledCtx, optionsOf([userMessage(ghToken)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /GitHub token/)
})

test('拒绝文案带具体 detector（API token 区分厂商）', async () => {
	const token = ['ghp_', 'kB8nE9XAQGwcjnDJwIlbKj9WzpVJpI3lTa43'].join('')
	const ctx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(ctx, { mode: 'block' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(token)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.match(error.message, /API token · GitHub token/)
})

test('standard 档：medium 规则仍会弹窗（secret-assignment）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(SECRET_ASSIGNMENT)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('sensitivity: relaxed 只保留 high 置信规则（medium 赋值放行）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor() })
	apply(ctx, { sensitivity: 'relaxed' })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(SECRET_ASSIGNMENT)]))
	await collect(iterable)
	assert.equal(counter.called, 1)
	assert.equal(approval.calls.length, 0)

	const highCtx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(highCtx, { sensitivity: 'relaxed' })
	const highError = await rejectionOf(streamOf(highCtx, optionsOf([userMessage(PEM_KEY)])).iterable)
	assert.equal(highError.code, 'CONTENT_GUARD_BLOCKED')
})

test('ruleOverrides: off 关闭单条规则；ask 可在 relaxed 下单独启用', async () => {
	const offCtx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(offCtx, { ruleOverrides: { 'secret-assignment': 'off' } })
	const offPass = streamOf(offCtx, optionsOf([userMessage(SECRET_ASSIGNMENT)]))
	await collect(offPass.iterable)
	assert.equal(offPass.counter.called, 1)

	const askCtx = makeCtx({ approval: makeApproval('rejected'), agents: agentsFor() })
	apply(askCtx, { sensitivity: 'relaxed', ruleOverrides: { 'secret-assignment': 'ask' } })
	const askError = await rejectionOf(streamOf(askCtx, optionsOf([userMessage(SECRET_ASSIGNMENT)])).iterable)
	assert.equal(askError.code, 'CONTENT_GUARD_BLOCKED')
})

test('弱文件名（*.pem）standard 档：公开证书内容不误拦；私钥内容才拦', async () => {
	const certCtx = makeCtx({
		approval: makeApproval(),
		agents: agentsFor(),
		attachments: makeAttachments(CERT_TEXT),
	})
	apply(certCtx, {})
	const certPass = streamOf(certCtx, optionsOf([fileMessage('server.pem')]))
	await collect(certPass.iterable)
	assert.equal(certPass.counter.called, 1, 'public certificate file name should not trigger')
	assert.equal(certCtx.listeners.get('llm/stream').length, 1)

	const keyCtx = makeCtx({
		approval: makeApproval('rejected'),
		agents: agentsFor(),
		attachments: makeAttachments(PEM_KEY),
	})
	apply(keyCtx, {})
	const keyError = await rejectionOf(streamOf(keyCtx, optionsOf([fileMessage('server.pem')])).iterable)
	assert.equal(keyError.code, 'CONTENT_GUARD_BLOCKED')
})

test('弱文件名 strict 档：文件名本身即可弹窗', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments(CERT_TEXT) })
	apply(ctx, { sensitivity: 'strict' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([fileMessage('server.pem')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('强文件名 id_rsa 在 relaxed 档也拦截（high）', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval, agents: agentsFor(), attachments: makeAttachments('x') })
	apply(ctx, { sensitivity: 'relaxed' })
	const error = await rejectionOf(streamOf(ctx, optionsOf([fileMessage('id_rsa')])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
})

test('配置校验：sensitivity / ruleOverrides / showMatchedContent / 摘录参数非法时抛错', () => {
	assert.throws(() => normalizeSettings({ sensitivity: 'off' }), /sensitivity/)
	assert.throws(() => normalizeSettings({ showMatchedContent: 'all' }), /showMatchedContent/)
	assert.throws(() => normalizeSettings({ ruleOverrides: { x: 'maybe' } }), /ruleOverrides/)
	assert.throws(() => normalizeSettings({ ruleOverrides: [] }), /ruleOverrides/)
	assert.throws(() => normalizeSettings({ excerptChars: 10 }), /excerptChars/)
	assert.throws(() => normalizeSettings({ maxHighlightChars: 10 }), /maxHighlightChars/)
	assert.throws(() => normalizeSettings({ maxPromptFindings: 0 }), /maxPromptFindings/)
})

test('failClosedOnError: true 时内部异常也拒绝（CONTENT_GUARD_SCAN_FAILED）', async () => {
	const ctx = makeCtx({ approval: makeApproval(), agents: agentsFor(), throwOn: { approval: true } })
	apply(ctx, {})
	const error = await rejectionOf(streamOf(ctx, optionsOf([userMessage(TOKEN)])).iterable)
	assert.equal(error.code, 'CONTENT_GUARD_SCAN_FAILED')
})

test('failClosedOnError: false 时内部异常放行', async () => {
	const ctx = makeCtx({ approval: makeApproval(), agents: agentsFor(), throwOn: { approval: true } })
	apply(ctx, { failClosedOnError: false })
	const { iterable, counter } = streamOf(ctx, optionsOf([userMessage(TOKEN)]))
	await collect(iterable)
	assert.equal(counter.called, 1)
})

test('配置校验：非法 timeoutMs / 未知键 / 非法正则 / 非法角色都会在激活时抛错', () => {
	assert.equal(normalizeSettings({}).timeoutMs, 0)
	assert.equal(normalizeSettings({ timeoutMs: 0 }).timeoutMs, 0)
	assert.equal(normalizeSettings({ timeoutMs: 5000 }).timeoutMs, 5000)
	assert.throws(() => normalizeSettings({ timeoutMs: 10 }), /timeoutMs/)
	assert.throws(() => normalizeSettings({ timeoutMs: -1 }), /timeoutMs/)
	assert.throws(() => normalizeSettings({ bogus: true }), /unknown config key/)
	assert.throws(() => normalizeSettings({ scanRoles: ['system'] }), /scanRoles/)
	const ctx = makeCtx({ approval: makeApproval(), agents: agentsFor() })
	assert.throws(() => apply(ctx, { blockedPatterns: ['[unclosed'] }), /regex|pattern/i)
})

test('直接抛出的错误带稳定 code 与 failure 字段', () => {
	const error = new ContentGuardError('demo', 'CONTENT_GUARD_BLOCKED')
	assert.equal(error.code, 'CONTENT_GUARD_BLOCKED')
	assert.deepEqual(error.failure, { message: 'demo', code: 'CONTENT_GUARD_BLOCKED' })
})

test('空 messages / 非数组 messages 不崩溃', async () => {
	const ctx = makeCtx({ approval: makeApproval(), agents: agentsFor() })
	apply(ctx, {})
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [] }).iterable)
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake' }).iterable)
})
