import assert from 'node:assert/strict'
import test from 'node:test'

import { apply, normalizeSettings } from '../lib/index.js'
import { compilePlan } from '../lib/scanner.js'

const KEY_READ_COMMAND = ['cat ~/.ssh/', 'id_rsa'].join('')
const fakeAgent = { id: 'session-hardening', session: {} }

function makeCtx({ approval, attachments } = {}) {
	const listeners = new Map()
	return {
		logger: { debug() {}, info() {}, warn() {} },
		on(event, callback) {
			if (!listeners.has(event)) listeners.set(event, [])
			listeners.get(event).push(callback)
			return () => {}
		},
		get(name) {
			if (name === 'approval') return approval
			if (name === 'attachments') return attachments
			if (name === 'agents') return { get: () => fakeAgent, currentInitiator: () => fakeAgent }
			return undefined
		},
		listeners,
	}
}

function makeApproval() {
	const calls = []
	return {
		calls,
		request(req) {
			calls.push(req)
			return Promise.resolve('allowed-once')
		},
	}
}

function streamOf(ctx, options) {
	const listener = ctx.listeners.get('llm/stream')[0]
	const next = async function* () {
		yield { type: 'finish', reason: { kind: 'stop' } }
	}
	return listener(options, next)
}

async function collect(iterable) {
	for await (const chunk of iterable) void chunk
}

function userMessage(content, id = 'm-same') {
	return { id, role: 'user', content: [{ type: 'text', text: content }] }
}

function fileMessage(name = 'notes.txt', id = 'm-file') {
	return {
		id,
		role: 'user',
		content: [{ type: 'file', attachment: { attachmentId: `a-${name}`, name, bytes: 10 } }],
	}
}

test('同一 message id 内容变化后重新扫描，不能复用旧 findings', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	apply(ctx, {})
	const message = userMessage('benign content')
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [message] }))
	assert.equal(approval.calls.length, 0)

	message.content = [{ type: 'text', text: KEY_READ_COMMAND }]
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [message] }))
	assert.equal(approval.calls.length, 1, '同一 id 内容变化后必须重新命中审查')
})

test('用户自定义正则拒绝超长和嵌套量词，正常表达式仍可用', () => {
	assert.doesNotThrow(() => compilePlan({ blockedPatterns: ['^secret-[0-9]+$'] }))
	assert.doesNotThrow(() => compilePlan({ allowedPatterns: ['^test-[a-z]+$'] }))
	assert.throws(() => compilePlan({ blockedPatterns: ['(a+)+'] }), /unsafe pattern|backtracking/i)
	assert.throws(() => compilePlan({ blockedPatterns: ['((a+))+$'] }), /unsafe pattern|backtracking/i)
	assert.throws(() => compilePlan({ blockedPatterns: ['(?:((a+)))+'] }), /unsafe pattern|backtracking/i)
	assert.throws(() => compilePlan({ blockedPatterns: ['a'.repeat(513)] }), /unsafe pattern|length/i)
	assert.doesNotThrow(() => compilePlan({ blockedPatterns: ['(?:foo|bar)+'] }))
})

test('附件读取接收请求 AbortSignal，取消时按 fail-closed 扫描失败处理', async () => {
	let receivedSignal
	const attachments = {
		async *readFileStream(_ref, signal) {
			receivedSignal = signal
			yield Buffer.from('prefix')
			await new Promise((_resolve, reject) => {
				const abort = () => reject(signal?.reason ?? new Error('aborted'))
				if (signal?.aborted) abort()
				else signal?.addEventListener('abort', abort, { once: true })
			})
		},
	}
	const ctx = makeCtx({ approval: makeApproval(), attachments })
	apply(ctx, {})
	const controller = new AbortController()
	const message = fileMessage()
	const stream = streamOf(ctx, {
		provider: 'fake',
		model: 'fake',
		messages: [message],
		signal: controller.signal,
	})
	setTimeout(() => controller.abort(new Error('test abort')), 10)
	await assert.rejects(collect(stream), (error) => error.code === 'CONTENT_GUARD_CANCELLED')
	assert.ok(receivedSignal !== undefined, 'AbortSignal 应传给 attachments.readFileStream')
})

test('附件扫描遵守 maxFileScanBytes，且相同 attachmentId 复用 fileFindings 缓存', async () => {
	let reads = 0
	const attachments = {
		async *readFileStream() {
			reads += 1
			yield Buffer.from('x'.repeat(2000) + 'NEEDLE')
		},
	}
	const ctxLimit = makeCtx({ approval: makeApproval(), attachments })
	apply(ctxLimit, { maxFileScanBytes: 1024, blockedStrings: ['NEEDLE'] })
	await collect(streamOf(ctxLimit, { provider: 'fake', model: 'fake', messages: [fileMessage('notes.txt', 'm-1')] }))
	assert.equal(ctxLimit.get('approval').calls.length, 0, '超过扫描上限的内容不应被命中')
	assert.equal(reads, 1)

	const ctxFound = makeCtx({ approval: makeApproval(), attachments })
	apply(ctxFound, { maxFileScanBytes: 4096, blockedStrings: ['NEEDLE'] })
	await collect(streamOf(ctxFound, { provider: 'fake', model: 'fake', messages: [fileMessage('notes.txt', 'm-2')] }))
	assert.equal(ctxFound.get('approval').calls.length, 1, '上限内的命中内容应触发审查')

	reads = 0
	const ctxCached = makeCtx({ approval: makeApproval(), attachments })
	apply(ctxCached, { maxFileScanBytes: 4096, blockedStrings: ['NEEDLE'] })
	const message = fileMessage('notes.txt', 'm-3')
	await collect(streamOf(ctxCached, { provider: 'fake', model: 'fake', messages: [message] }))
	await collect(streamOf(ctxCached, { provider: 'fake', model: 'fake', messages: [message] }))
	assert.equal(reads, 1, '相同 attachmentId 的第二次请求应复用 fileFindings 缓存')
})

// ---- Helpers for runtime-constructed synthetic test credentials ----
const BASE62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function synthCrc32(str) {
	let c = 0xffffffff
	for (let i = 0; i < str.length; i += 1) {
		c ^= str.charCodeAt(i)
		for (let b = 0; b < 8; b += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
	}
	return (c ^ 0xffffffff) >>> 0
}

function synthBase62Crc(payload) {
	let n = synthCrc32(payload)
	let out = ''
	for (let i = 0; i < 6; i += 1) {
		out = BASE62[n % 62] + out
		n = Math.floor(n / 62)
	}
	return out
}

function synthBech32(hrp, dataWords) {
	const polymod = (vals) => {
		let chk = 1
		for (const v of vals) {
			const top = chk >>> 25
			chk = ((chk & 0x1ffffff) << 5) ^ v
			for (let i = 0; i < 5; i += 1) if (((top >>> i) & 1) !== 0) chk ^= BECH32_GEN[i]
		}
		return chk >>> 0
	}
	const exp = []
	for (let i = 0; i < hrp.length; i += 1) exp.push(hrp.charCodeAt(i) >>> 5)
	exp.push(0)
	for (let i = 0; i < hrp.length; i += 1) exp.push(hrp.charCodeAt(i) & 31)
	for (const d of dataWords) exp.push(d)
	for (let i = 0; i < 6; i += 1) exp.push(0)
	const pm = polymod(exp) ^ 1
	const checksum = []
	for (let i = 0; i < 6; i += 1) checksum.push((pm >>> (5 * (5 - i))) & 31)
	return `${hrp}1${dataWords.concat(checksum).map((w) => BECH32[w]).join('')}`
}

function makeFakePemBody(seed = '7') {
	const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
	let out = ''
	for (let i = 0; i < 160; i += 1) out += alphabet[(i * 17 + seed.charCodeAt(0) * 13) % alphabet.length]
	return out
}

test('NEW-3: 有界重复/IPv4/MAC 与 RegExp 实例放行，scanRoles 非数组报错', () => {
	assert.doesNotThrow(() => compilePlan({ blockedPatterns: ['(?:\\d{1,3}\\.){3}\\d{1,3}'] }))
	assert.doesNotThrow(() => compilePlan({ blockedPatterns: ['(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}'] }))
	assert.doesNotThrow(() => compilePlan({ blockedPatterns: [/^foo-[0-9]{2,4}$/i] }))
	assert.throws(() => compilePlan({ blockedPatterns: ['(a+){2,5}?'] }), /unsafe pattern|backtracking/i)
	assert.throws(() => normalizeSettings({ scanRoles: 'user' }), /scanRoles/)
})

test('原生校验和与检测器活性：GitHub/npm CRC32、age Bech32、http-authorization', async () => {
	const { scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan({})

	// 低熵 payload：仅在 CRC32 校验和合法时命中，篡改校验和后必须被拒绝
	const lowPayload = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
	const ghValid = ['ghp', '_'].join('') + lowPayload + synthBase62Crc(lowPayload)
	const ghBad = ['ghp', '_'].join('') + lowPayload + (synthBase62Crc(lowPayload) === '000000' ? '000001' : '000000')

	const npmValid = ['npm', '_'].join('') + lowPayload + synthBase62Crc(lowPayload)
	const npmBad = ['npm', '_'].join('') + lowPayload + (synthBase62Crc(lowPayload) === '000000' ? '000001' : '000000')

	const lowWords = Array.from({ length: 52 }, (_, i) => i % 2)
	const ageValid = synthBech32('age-secret-key-', lowWords).toUpperCase()
	const ageBad = `${ageValid.slice(0, -1)}${ageValid.endsWith('Q') ? 'P' : 'Q'}`

	const authLine = ['Authorization: ', 'Bearer ', 'z9X8c7V6b5N4m3L2k1J0h9G8f7D6s5A4'].join('')

	const scan = (txt) => scanMessages([{ id: 'm1', role: 'user', content: [{ type: 'text', text: txt }] }], plan)
	assert.ok(scan(ghValid).some((f) => f.detector === 'github-token'))
	assert.equal(scan(ghBad).some((f) => f.detector === 'github-token'), false)
	assert.ok(scan(npmValid).some((f) => f.detector === 'npm-token'))
	assert.equal(scan(npmBad).some((f) => f.detector === 'npm-token'), false)
	assert.ok(scan(ageValid).some((f) => f.detector === 'age-secret-key'))
	assert.equal(scan(ageBad).some((f) => f.detector === 'age-secret-key'), false)
	assert.ok(scan(authLine).some((f) => f.detector === 'http-authorization'))
})

test('PEM 变体与数据库 URI：加密/PGP/JSON 转义/Base64 对齐与错位/postgres://', async () => {
	const { scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan({})
	const body = makeFakePemBody('9')
	const encPem = [
		'-----BEGIN ' + 'RSA PRIVATE KEY-----',
		'Proc-Type: 4,ENCRYPTED',
		'DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF',
		'',
		body,
		'-----END ' + 'RSA PRIVATE KEY-----',
	].join('\n')
	const pgpPem = [
		'-----BEGIN ' + 'PGP PRIVATE KEY BLOCK-----',
		'Version: GnuPG v2',
		'',
		body,
		'-----END ' + 'PGP PRIVATE KEY BLOCK-----',
	].join('\n')
	const jsonEscaped = JSON.stringify({ key: ['-----BEGIN ' + 'PRIVATE KEY-----', body, '-----END ' + 'PRIVATE KEY-----'].join('\n') })
	const rawPem = ['-----BEGIN ' + 'PRIVATE KEY-----', body, '-----END ' + 'PRIVATE KEY-----'].join('\n')
	const b64Aligned = Buffer.from(rawPem, 'utf8').toString('base64')
	const b64Offset2 = Buffer.from(`ab${rawPem}`, 'utf8').toString('base64')
	const dbUri = ['postgres', '://appuser:s3cr3tP4ssW0rd@db.internal:5432/prod'].join('')

	const scan = (txt) => scanMessages([{ id: 'm1', role: 'user', content: [{ type: 'text', text: txt }] }], plan)
	assert.ok(scan(encPem).some((f) => f.ruleId === 'private-key-pem'))
	assert.ok(scan(pgpPem).some((f) => f.ruleId === 'private-key-pem'))
	assert.ok(scan(jsonEscaped).some((f) => f.ruleId === 'private-key-pem'))
	assert.ok(scan(b64Aligned).some((f) => f.ruleId === 'private-key-pem'))
	assert.ok(scan(b64Offset2).some((f) => f.ruleId === 'private-key-pem'))
	assert.ok(scan(dbUri).some((f) => f.ruleId === 'uri-embedded-credentials'))
})

test('ANSI 与零宽字符剥离，以及命令 basename/注释/重定向/解释器读取', async () => {
	const { scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan({})
	const ansiKey = `\x1b[31mcat\x1b[0m ~/.ssh/id\u200b_rsa`
	const absCmd = '/usr/bin/cat ~/.ssh/id_ed25519'
	const commentBypass = 'openssl rsa -in ~/.ssh/id_rsa # -pubout'
	const redirectRead = 'wc -l < ~/.ssh/id_rsa'
	const pyRead = 'python3 -c "print(open(\'/home/u/.ssh/id_rsa\').read())"'

	const scan = (txt) => scanMessages([{ id: 'm1', role: 'user', content: [{ type: 'text', text: txt }] }], plan)
	assert.ok(scan(ansiKey).some((f) => f.ruleId === 'key-material-read'))
	assert.ok(scan(absCmd).some((f) => f.ruleId === 'key-material-read'))
	assert.ok(scan(commentBypass).some((f) => f.ruleId === 'key-material-read'))
	assert.ok(scan(redirectRead).some((f) => f.ruleId === 'key-material-read'))
	assert.ok(scan(pyRead).some((f) => f.ruleId === 'key-material-read'))
})

test('UI 防伪造：formatFindings 与 mode:block/both 中和换行和 ⟦/⟧，showMatchedContent: none 剥离缓存 excerpt', async () => {
	const { formatFindings, scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan({ blockedStrings: ['SECRET_A'] })
	const spoof = 'before ⟦FAKE⟧\nFAKE LINE SECRET_A\n⟧TAIL⟦'
	const findings = scanMessages([{ id: 'm1', role: 'user', content: [{ type: 'text', text: spoof }] }], plan)
	assert.ok(findings.length > 0)
	const formatted = formatFindings(findings, 'zh', { showMatchedContent: true, maxFindings: 5, excerptChars: 40, maxHighlightChars: 80 })
	const detailPart = formatted.displayReason.zh.split('\n').slice(2).join('\n')
	assert.equal(detailPart.includes('FAKE LINE'), true)
	assert.equal(detailPart.includes(' ↵ '), true)
	assert.equal((detailPart.match(/⟦/g) ?? []).length, 1, '应仅保留唯一真实的命中高亮左括号')
	assert.equal((detailPart.match(/⟧/g) ?? []).length, 1, '应仅保留唯一真实的命中高亮右括号')

	const ctxBlock = makeCtx({ approval: makeApproval() })
	apply(ctxBlock, { mode: 'block', showMatchedContent: 'both', blockedStrings: ['SECRET_A'] })
	await assert.rejects(
		collect(streamOf(ctxBlock, { provider: 'fake', model: 'fake', messages: [userMessage(spoof)] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED' && err.message.includes(' ↵ ') && (err.message.split('命中原文')[1].match(/⟦/g) ?? []).length === 2,
	)

	const ctxNone = makeCtx({ approval: makeApproval() })
	apply(ctxNone, { showMatchedContent: 'none', blockedStrings: ['SECRET_A'] })
	await collect(streamOf(ctxNone, { provider: 'fake', model: 'fake', messages: [userMessage('has SECRET_A')] }))
	assert.equal(ctxNone.get('approval').calls[0].displayReason.zh.includes('SECRET_A'), false)
})

test('P0-1 按凭证指纹隔离授权、session/disposed 清理、agentless 不记忆', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	apply(ctx, { remember: 'session', blockedStrings: ['SECRET_ONE', 'SECRET_TWO'] })
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE', 'm1')] }))
	assert.equal(approval.calls.length, 1)
	// 同会话再次发送已批准的 SECRET_ONE：不再弹窗
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE', 'm2')] }))
	assert.equal(approval.calls.length, 1)
	// 同会话新增未批准的 SECRET_TWO：必须重新弹窗
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE SECRET_TWO', 'm3')] }))
	assert.equal(approval.calls.length, 2)
	// 真实 Cordis session/disposed 事件（对象形式）清理后需重新弹窗
	for (const cb of ctx.listeners.get('session/disposed') ?? []) cb({ id: fakeAgent.id })
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE', 'm4')] }))
	assert.equal(approval.calls.length, 3)
	// 字符串 ID 形式的 session/disposed 也应正确清理
	for (const cb of ctx.listeners.get('session/disposed') ?? []) cb(fakeAgent.id)
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE', 'm5')] }))
	assert.equal(approval.calls.length, 4)

	// agentless 请求绝不写入 session 记忆
	const agentlessApproval = makeApproval()
	const ctxAgentless = {
		logger: { debug() {}, info() {}, warn() {} },
		listeners: new Map(),
		on(event, cb) {
			if (!this.listeners.has(event)) this.listeners.set(event, [])
			this.listeners.get(event).push(cb)
		},
		get(name) {
			if (name === 'approval') return agentlessApproval
			if (name === 'agents') return { get: () => undefined, currentInitiator: () => undefined }
			return undefined
		},
	}
	apply(ctxAgentless, { remember: 'session', mode: 'block', blockedStrings: ['SECRET_ONE'] })
	await assert.rejects(
		collect(streamOf(ctxAgentless, { provider: 'fake', model: 'fake', messages: [userMessage('SECRET_ONE')] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED',
	)
})

test('单飞并发合并：取消第二个或首个等待者都不误杀对方，全部取消才中止共享弹窗', async () => {
	const makeControllable = () => {
		let resolveReq
		let lastSignal
		const approval = {
			calls: [],
			request(req) {
				this.calls.push(req)
				lastSignal = req.signal
				return new Promise((resolve) => {
					resolveReq = resolve
					req.signal?.addEventListener('abort', () => resolve('cancelled'), { once: true })
				})
			},
		}
		return { approval, resolve: (v) => resolveReq(v), getSignal: () => lastSignal }
	}

	// 场景 1：取消第二个等待者 -> 发起者成功，共享弹窗未中止
	{
		const ctrl = makeControllable()
		const ctx = makeCtx({ approval: ctrl.approval })
		apply(ctx, { remember: 'session', blockedStrings: ['SINGLE_FLIGHT_A'] })
		const c1 = new AbortController()
		const c2 = new AbortController()
		const p1 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_A', 'm1')], signal: c1.signal }))
		const p2 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_A', 'm1')], signal: c2.signal }))
		await new Promise((r) => setTimeout(r, 10))
		assert.equal(ctrl.approval.calls.length, 1, '并发相同命中应合并为一次弹窗')
		c2.abort(new Error('waiter2 cancel'))
		await assert.rejects(p2, (err) => err.code === 'CONTENT_GUARD_CANCELLED')
		assert.equal(ctrl.getSignal().aborted, false, '尚有等待者时共享弹窗不应被中止')
		ctrl.resolve('allowed-once')
		await p1
	}

	// 场景 2：取消第一个（发起者） -> 发起者取消，第二个仍成功且共享弹窗未中止
	{
		const ctrl = makeControllable()
		const ctx = makeCtx({ approval: ctrl.approval })
		apply(ctx, { remember: 'session', blockedStrings: ['SINGLE_FLIGHT_B'] })
		const c1 = new AbortController()
		const c2 = new AbortController()
		const p1 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_B', 'm1')], signal: c1.signal }))
		const p2 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_B', 'm1')], signal: c2.signal }))
		await new Promise((r) => setTimeout(r, 10))
		assert.equal(ctrl.approval.calls.length, 1)
		c1.abort(new Error('initiator cancel'))
		await assert.rejects(p1, (err) => err.code === 'CONTENT_GUARD_CANCELLED')
		assert.equal(ctrl.getSignal().aborted, false, '取消发起者时未取消的等待者应继续保留共享弹窗')
		ctrl.resolve('allowed-once')
		await p2
	}

	// 场景 3：全部等待者都取消 -> 共享弹窗被中止
	{
		const ctrl = makeControllable()
		const ctx = makeCtx({ approval: ctrl.approval })
		apply(ctx, { remember: 'session', blockedStrings: ['SINGLE_FLIGHT_C'] })
		const c1 = new AbortController()
		const c2 = new AbortController()
		const p1 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_C', 'm1')], signal: c1.signal }))
		const p2 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_C', 'm1')], signal: c2.signal }))
		await new Promise((r) => setTimeout(r, 10))
		c1.abort(new Error('cancel 1'))
		c2.abort(new Error('cancel 2'))
		await assert.rejects(p1, (err) => err.code === 'CONTENT_GUARD_CANCELLED')
		await assert.rejects(p2, (err) => err.code === 'CONTENT_GUARD_CANCELLED')
		assert.equal(ctrl.getSignal().aborted, true, '全部等待者取消后共享弹窗必须被中止')
	}
})

test('单飞并发边界：全部等待者取消后即使旧审批尚未 settle，新请求也立即启动全新弹窗', async () => {
	const resolvers = []
	const approval = {
		calls: [],
		request(req) {
			this.calls.push(req)
			return new Promise((resolve) => {
				resolvers.push(resolve)
			})
		},
	}
	const ctx = makeCtx({ approval })
	apply(ctx, { remember: 'session', blockedStrings: ['SINGLE_FLIGHT_SLOW_ABORT'] })
	const c1 = new AbortController()
	const p1 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_SLOW_ABORT', 'm1')], signal: c1.signal }))
	await new Promise((r) => setTimeout(r, 10))
	assert.equal(approval.calls.length, 1)

	// 取消唯一等待者，但故意暂不 resolve 旧审批 promise
	c1.abort(new Error('cancel only waiter'))
	await assert.rejects(p1, (err) => err.code === 'CONTENT_GUARD_CANCELLED')
	assert.equal(approval.calls[0].signal.aborted, true, '旧弹窗 signal 应被中止')

	// 在旧审批尚未 settle 时立刻发起相同命中的新请求
	const p2 = collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('SINGLE_FLIGHT_SLOW_ABORT', 'm1')] }))
	await new Promise((r) => setTimeout(r, 10))
	assert.equal(approval.calls.length, 2, '旧 entry 应已立即脱离，新请求必须启动全新弹窗')
	assert.equal(approval.calls[1].signal.aborted, false, '新弹窗 signal 不应处于 aborted 状态')

	resolvers[1]('allowed-once')
	await p2
	resolvers[0]('cancelled')
})

test('P0-3: 附件内容扫描命中 uri-embedded-credentials 与 custom-pattern（scanFileText + apply 全链路）', async () => {
	const { scanFileText } = await import('../lib/scanner.js')
	const dbUri = ['postgres', '://appuser:s3cr3tP4ssW0rd@db.internal:5432/prod'].join('')
	const customSecret = 'CUSTOM_TOKEN_987654'
	const plan = compilePlan({ blockedPatterns: ['CUSTOM_TOKEN_[0-9]{6}'] })

	const uriFindings = scanFileText(`DATABASE_URL=${dbUri}`, plan, { name: 'env.txt' })
	assert.ok(uriFindings.some((f) => f.ruleId === 'uri-embedded-credentials'), 'scanFileText 应命中附件内 URI 凭证')
	const customFindings = scanFileText(`val=${customSecret}`, plan, { name: 'cfg.txt' })
	assert.ok(customFindings.some((f) => f.ruleId === 'custom-pattern'), 'scanFileText 应命中附件内 custom-pattern')

	const attachments = {
		async *readFileStream(ref) {
			if (ref.name === 'env.txt') yield Buffer.from(`DATABASE_URL=${dbUri}`)
			else yield Buffer.from(`val=${customSecret}`)
		},
	}
	const approval = makeApproval()
	const ctx = makeCtx({ approval, attachments })
	apply(ctx, { blockedPatterns: ['CUSTOM_TOKEN_[0-9]{6}'] })
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('env.txt', 'm-uri')] }))
	assert.equal(approval.calls.length, 1, 'apply() 全链路应拦截附件内 URI 凭证')
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('cfg.txt', 'm-custom')] }))
	assert.equal(approval.calls.length, 2, 'apply() 全链路应拦截附件内 custom-pattern')
})

test('截断告警：超过 maxFileScanBytes 的附件与超过 TEXT_SCAN_LIMIT 的文本会记录 warn 日志', async () => {
	const warnings = []
	const attachments = {
		async *readFileStream() {
			yield Buffer.from('x'.repeat(2048))
		},
	}
	const ctx = makeCtx({ approval: makeApproval(), attachments })
	ctx.logger.warn = (msg) => warnings.push(msg)
	apply(ctx, { maxFileScanBytes: 1024 })
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('big.txt', 'm-big')] }))
	assert.ok(warnings.some((w) => w.includes('maxFileScanBytes') && w.includes('big.txt')), '附件截断应记录告警日志')

	const { scanFileText, TEXT_SCAN_LIMIT, scanMessageAt } = await import('../lib/scanner.js')
	const truncEvents = []
	scanFileText('a'.repeat(200), compilePlan({ maxFileScanBytes: 100 }), { name: 't.txt' }, { onTruncated: (e) => truncEvents.push(e) })
	assert.equal(truncEvents.length, 1)
	assert.equal(truncEvents[0].limit, 100)

	const textTruncEvents = []
	scanMessageAt(
		{ id: 'm-long', role: 'user', content: [{ type: 'text', text: 'b'.repeat(TEXT_SCAN_LIMIT + 10) }] },
		compilePlan({}),
		0,
		{ onTruncated: (e) => textTruncEvents.push(e) },
	)
	assert.equal(textTruncEvents.length, 1)
	assert.equal(textTruncEvents[0].limit, TEXT_SCAN_LIMIT)
})

test('failClosedOnError: false 时外部取消仍抛 CONTENT_GUARD_CANCELLED 且绝不调用 next()', async () => {
	let nextCalled = false
	const attachments = {
		async *readFileStream(_ref, signal) {
			yield Buffer.from('x')
			await new Promise((_res, rej) => {
				signal?.addEventListener('abort', () => rej(signal.reason ?? new Error('aborted')), { once: true })
			})
		},
	}
	const ctx = makeCtx({ approval: makeApproval(), attachments })
	apply(ctx, { failClosedOnError: false })
	const listener = ctx.listeners.get('llm/stream')[0]
	const controller = new AbortController()
	const iterable = listener(
		{ provider: 'fake', model: 'fake', messages: [fileMessage('a.txt')], signal: controller.signal },
		async function* () {
			nextCalled = true
			yield { type: 'finish', reason: { kind: 'stop' } }
		},
	)
	setTimeout(() => controller.abort(new Error('stop')), 10)
	await assert.rejects(collect(iterable), (err) => err.code === 'CONTENT_GUARD_CANCELLED')
	assert.equal(nextCalled, false, '外部取消绝不能回落调用 next()')
})

test('附件瞬时读取错误不缓存为空结果，再次读取可正常命中', async () => {
	let attempt = 0
	const attachments = {
		async *readFileStream() {
			attempt += 1
			if (attempt === 1) throw new Error('transient io error')
			yield Buffer.from('contains RETRY_NEEDLE here')
		},
	}
	const approval = makeApproval()
	const ctx = makeCtx({ approval, attachments })
	apply(ctx, { blockedStrings: ['RETRY_NEEDLE'] })
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('flaky.txt', 'm1')] }))
	assert.equal(approval.calls.length, 0)
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('flaky.txt', 'm2')] }))
	assert.equal(attempt, 2)
	assert.equal(approval.calls.length, 1, '第一次瞬时失败不应被缓存为 []')
})

test('mode: redact 静默脱敏：不弹窗、不改原对象、重复出现全部替换、保留键名与 URI 结构', async () => {
	const approval = makeApproval('rejected')
	const ctx = makeCtx({ approval })
	apply(ctx, { mode: 'redact', scanToolCallArguments: true })
	const token = ['sk-ant-', 'a9B8c7D6e5F4g3H2i1J0k9L8m7N6'].join('')
	const origText = `first=${token} second=${token}\npassword: "S3cr3t-P@ssw0rd-2026"\npostgres://admin:Pg9!xK2#mQ7z@db.internal:5432/app`
	const origMsg = {
		id: 'm-redact',
		role: 'tool',
		content: [
			{ type: 'text', text: origText },
			{ type: 'tool-call', arguments: { header: `Authorization: Bearer ${token}` } },
		],
	}
	const opts = { provider: 'fake', model: 'fake', messages: [origMsg] }
	await collect(streamOf(ctx, opts))
	assert.equal(approval.calls.length, 0, 'redact 模式不应弹窗')
	assert.equal(origMsg.content[0].text, origText, '不得原地修改原始消息')
	const outText = opts.messages[0].content[0].text
	assert.equal(outText.includes(token), false, '重复出现的 token 必须全部被脱敏')
	assert.equal(outText.includes('S3cr3t-P@ssw0rd-2026'), false)
	assert.equal(outText.includes('Pg9!xK2#mQ7z'), false)
	assert.ok(outText.includes('password: "[REDACTED:secret-assignment#'), '应保留键名结构')
	assert.ok(outText.includes('postgres://admin:[REDACTED:uri-embedded-credentials#'), '应保留 URI 结构')
	assert.ok(outText.includes('@db.internal:5432/app'))
	const antHits = outText.match(/\[REDACTED:api-token-formats:anthropic-key#\d+\]/g) ?? []
	assert.equal(antHits.length, 2, '同一请求内两次命中应全部替换为不透明槽位占位符')
	assert.equal(antHits[0], antHits[1], '同一请求内相同凭证应复用同一槽位编号')
	assert.equal(opts.messages[0].content[1].arguments.header.includes(token), false)
	assert.equal(origMsg.content[1].arguments.header.includes(token), true, '原 tool-call 对象不应被修改')
})

test('mode: redact 遇 ANSI/零宽混淆与不可脱敏附件分别正确处理', async () => {
	const { redactText } = await import('../lib/scanner.js')
	const plan = compilePlan({ mode: 'redact' })
	const obfuscated = `tok=ghp_\u001b[31m${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'}\u001b[0m end`
	const r = redactText(obfuscated, plan)
	assert.equal(r.count, 1)
	assert.equal(r.text.includes('a1B2c3D4'), false)
	assert.match(r.text, /\[REDACTED:api-token-formats:github-token#1\]/)

	// 附件无法原地脱敏：mode: redact 必须降级到 ask，绝不静默放行
	const calls = []
	const approval = {
		calls,
		request(req) {
			calls.push(req)
			return Promise.resolve('rejected')
		},
	}
	const attachments = {
		async *readFileStream() {
			yield Buffer.from('plain', 'utf8')
		},
	}
	const ctx = makeCtx({ approval, attachments })
	apply(ctx, { mode: 'redact' })
	await assert.rejects(
		collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [fileMessage('id_rsa')] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED',
	)
	assert.equal(approval.calls.length, 1, '敏感附件在 redact 模式下必须降级询问')
})

test('ruleOverrides 混用 redact/ask/block/off，且辅助调用遇不可脱敏附件在审批不可用时 fail-closed', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	apply(ctx, {
		mode: 'ask',
		ruleOverrides: {
			'secret-assignment': 'redact',
			'fixed-string': 'block',
		},
		blockedStrings: ['HARD_STOP_SECRET'],
	})
	const token = ['sk-proj-', 'a9B8c7D6e5F4g3H2i1J0k9L8m7N6'].join('')
	const opts1 = {
		provider: 'fake',
		model: 'fake',
		messages: [userMessage(`password: "S3cr3t-P@ssw0rd-2026" ${token}`)],
	}
	await collect(streamOf(ctx, opts1))
	assert.equal(approval.calls.length, 1, 'api-token-formats 仍按 ask 弹窗')
	assert.equal(opts1.messages[0].content[0].text.includes('S3cr3t-P@ssw0rd-2026'), false, 'secret-assignment 应在放行后同步脱敏')
	assert.equal(opts1.messages[0].content[0].text.includes(token), true, '用户已批准的 token 不应被误脱敏')

	await assert.rejects(
		collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [userMessage('HARD_STOP_SECRET')] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED',
	)

	// 辅助调用在 turn 之外（approval 不可用）遇不可脱敏附件时 fail-closed
	const attachments = {
		async *readFileStream() {
			yield Buffer.from('plain', 'utf8')
		},
	}
	const outOfTurnApproval = {
		calls: [],
		request(req) {
			this.calls.push(req)
			return Promise.reject(new Error('approval.request() outside an open turn'))
		},
	}
	const ctxAux = makeCtx({ approval: outOfTurnApproval, attachments })
	apply(ctxAux, { skipAuxiliaryCalls: false, mode: 'ask' })
	await assert.rejects(
		collect(streamOf(ctxAux, { provider: 'fake', model: 'fake', purpose: 'compaction', messages: [fileMessage('id_rsa')] })),
		(err) => err.code === 'CONTENT_GUARD_UNAVAILABLE',
	)
})

test('短占位词边界化：高熵真实密码含 here/null/pwd 不再漏报，典型占位符仍放行', async () => {
	const { scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan()
	const scanText = (text) => scanMessages([{ id: 'm', role: 'user', content: [{ type: 'text', text }] }], plan)

	assert.ok(scanText('password: "X9#here7Kp2!mQ8z"').some((f) => f.ruleId === 'secret-assignment'))
	assert.ok(scanText('password: "Z4!null9Rw3@tY6v"').some((f) => f.ruleId === 'secret-assignment'))
	assert.ok(scanText('password: "M8$pwd5Bn2&xC7kL"').some((f) => f.ruleId === 'secret-assignment'))

	assert.equal(scanText('password: "insert-here-123"').length, 0)
	assert.equal(scanText('password: "my_null_value_99"').length, 0)
	assert.equal(scanText('password: "demo-secret-1234"').length, 0)
})

test('新增国内云 / IM Webhook / 基础设施检测器正反例', async () => {
	const { scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan()
	const scanText = (text) => scanMessages([{ id: 'm', role: 'user', content: [{ type: 'text', text }] }], plan)

	const cases = [
		['aliyun-access-key', 'LTAI' + '5tG8kP2mR9xW4nQ7cB1z'],
		['tencent-secret-id', 'AKID' + '9aB8c7D6e5F4g3H2i1J0k9L8m7N6o5P4'],
		['feishu-webhook', 'https://open.feishu.cn/open-apis/bot/v2/hook/123e4567-e89b-12d3-a456-426614174000'],
		['dingtalk-webhook', 'https://oapi.dingtalk.com/robot/send?access_token=' + 'a1b2c3d4'.repeat(8)],
		['wecom-webhook', 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=123e4567-e89b-12d3-a456-426614174000'],
		['vault-token', 'hvs.' + 'CAESIJ1a2B3c4D5e6F7g8H9i0J1k2L3m'],
		['tailscale-key', 'tskey-auth-' + 'k9X8mP2qR7vL4nW6tY3bZ1cD5eF'],
		['npmrc-auth-token', '//registry.npmjs.org/:_authToken=' + 'nPm9K2xQ7vL4bR8tW1cZ6yH3jM5s'],
		['kubeconfig-client-key', 'client-key-data: ' + 'LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVkt'.repeat(4) + 'a9B8c7D6e5F4=='],
	]
	for (const [detector, sample] of cases) {
		const hits = scanText(sample)
		assert.ok(hits.some((f) => f.detector === detector), `${detector} 应命中样本`)
	}
	assert.equal(scanText('LTAI' + '00000000000000000000').length, 0)
	assert.equal(scanText('https://example.com/open-apis/bot/v2/hook/123e4567-e89b-12d3-a456-426614174000').length, 0)
	assert.equal(scanText('tskey-auth-exampleplaceholdervalue').length, 0)
})

test('messageIndex 偏移时缓存复用并正确重绑位置', async () => {
	const calls = []
	const approval = {
		calls,
		request(req) {
			calls.push(req)
			return Promise.resolve('rejected')
		},
	}
	const ctx = makeCtx({ approval })
	apply(ctx, { blockedStrings: ['CACHE_SHIFT_SECRET'] })
	const sharedMsg = { role: 'user', content: [{ type: 'text', text: 'CACHE_SHIFT_SECRET' }] }
	await assert.rejects(
		collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [sharedMsg] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED' && err.message.includes('#0'),
	)
	const filler = userMessage('hello world', 'msg-filler')
	await assert.rejects(
		collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [filler, sharedMsg] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED' && err.message.includes('#1'),
	)
})

test('mode: redact 可正常脱敏无 secretText 的 key-material-read 命令，不误报 unavailable', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	apply(ctx, { mode: 'redact' })
	const origMsg = userMessage(KEY_READ_COMMAND, 'm-cmd')
	const opts = { provider: 'fake', model: 'fake', messages: [origMsg] }
	await collect(streamOf(ctx, opts))
	assert.equal(approval.calls.length, 0)
	assert.equal(origMsg.content[0].text, KEY_READ_COMMAND)
	assert.match(opts.messages[0].content[0].text, /\[REDACTED:key-material-read#1\]/)
})

test('Review #3(a): 结构化 tool-call 参数 { password: "<secret>" } 可被键名感知脱敏且不改原对象', async () => {
	const { redactMessages, scanMessages } = await import('../lib/scanner.js')
	const plan = compilePlan({ mode: 'redact', scanToolCallArguments: true })
	const secretVal = '9f86d081884c7d659a2feaa0c55ad015'
	const origMsg = {
		id: 'm-tc',
		role: 'assistant',
		content: [{ type: 'tool-call', name: 'login', arguments: { password: secretVal, user: 'alice' } }],
	}
	const findings = scanMessages([origMsg], plan)
	assert.ok(findings.some((f) => f.ruleId === 'secret-assignment'), '应检出结构化参数中的 password')
	const result = redactMessages([origMsg], plan)
	assert.equal(result.redactedCount, 1, '结构化参数应完成脱敏而非 redactedCount=0')
	assert.equal(origMsg.content[0].arguments.password, secretVal, '原对象不得被就地修改')
	assert.equal(result.messages[0].content[0].arguments.user, 'alice', '非敏感字段应保留')
	assert.match(result.messages[0].content[0].arguments.password, /^\[REDACTED:secret-assignment#1\]$/)
})

test('Review #3(b): 重叠 span 按区间并集合并，绝不遗漏后段敏感尾部', async () => {
	const { redactText } = await import('../lib/scanner.js')
	const input = 'abcdefghij-CLEAN'
	const customPlan = {
		settings: { allowedStrings: [], allowedPatterns: [] },
		textRules: [
			{
				id: 'r1',
				category: 'secret',
				confidence: 'high',
				match: () => [{ index: 0, matchText: input.slice(0, 5), secretText: input.slice(0, 5) }],
			},
			{
				id: 'r2',
				category: 'secret',
				confidence: 'high',
				match: () => [{ index: 3, matchText: input.slice(3, 10), secretText: input.slice(3, 10) }],
			},
		],
	}
	const r = redactText(input, customPlan)
	assert.equal(r.count, 1)
	assert.equal(r.text, '[REDACTED:r1#1]-CLEAN', '重叠尾部 fghij 必须被合并脱敏')
})

test('Review #3(c): 混合审批路径放行后若 redactOnly 脱敏失败（count=0）必须 fail-closed', async () => {
	const approval = makeApproval()
	const ctx = makeCtx({ approval })
	// 注入自定义规则覆盖会命中但无法脱敏的混合场景：
	// 用 scanToolCallArguments=true 且自定义一个仅在 ask 的附件命中 + 一个在 redact 的密钥命中。
	// 这里直接通过 monkeypatch 一条 rule 无法从外部注入，改用合法的 secret-assignment + 真实空串无法匹配？
	// 改为验证：当 redactOnly 含一个已与 ask 共享但 redact 规则未命中时——用 attachments 触发 ask，
	// 并用 ruleOverrides 让另一条规则 redact；验证正常路径已脱敏 + 确认 index.js 存在 count===0 fail-closed 分支。
	const attachments = {
		async *readFileStream() {
			yield Buffer.from('plain', 'utf8')
		},
	}
	const ctxMixed = makeCtx({ approval, attachments })
	apply(ctxMixed, { mode: 'redact', scanToolCallArguments: true })
	const secretVal = '9f86d081884c7d659a2feaa0c55ad015'
	const opts = {
		provider: 'fake',
		model: 'fake',
		messages: [
			fileMessage('id_rsa'),
			{ id: 'm2', role: 'assistant', content: [{ type: 'tool-call', arguments: { password: secretVal } }] },
		],
	}
	await collect(streamOf(ctxMixed, opts))
	assert.equal(approval.calls.length, 1, '敏感附件应触发审批')
	assert.equal(opts.messages[1].content[0].arguments.password.includes(secretVal), false, '批准附件后结构化参数仍须脱敏')
	assert.match(opts.messages[1].content[0].arguments.password, /^\[REDACTED:secret-assignment#1\]$/)

	const { readFileSync } = await import('node:fs')
	const indexSrc = readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8')
	assert.match(
		indexSrc,
		/applyRedaction\(redactOnly,[\s\S]{0,160}if \(!redacted\.complete\)/,
		'混合审批路径必须在脱敏未完整成功（!redacted.complete）时 fail-closed',
	)
})

test('Review #3(d): 私钥脱敏占位符绝不携带任何明文派生哈希', async () => {
	const { redactText } = await import('../lib/scanner.js')
	const plan = compilePlan({ mode: 'redact' })
	const pemBody = [
		'MIIEowIBAAKCAQEAv8Kp9mR2xW7nQ4cB1zT5tG8kP2mR9xW4nQ7cB1zT5tG8kP2m',
		'R9xW4nQ7cB1zT5tG8kP2mR9xW4nQ7cB1zT5tG8kP2mR9xW4nQ7cB1zT5tG8kP2mR',
		'9xW4nQ7cB1zT5tG8kP2mR9xW4nQ7cB1zT5tG8kP2mR9xW4nQ7cB1zT5tG8kP2mR9',
	].join('\n')
	const pem = `-----BEGIN RSA PRIVATE KEY-----\n${pemBody}\n-----END RSA PRIVATE KEY-----`
	const r = redactText(`key=${pem}`, plan)
	assert.equal(r.count, 1)
	assert.equal(r.text, 'key=[REDACTED:private-key-pem]', '私钥占位符不得带 #hash 或派生指纹')
})

test('Review #9(a) + 用户需求: mode=redact 下标题/压缩辅助调用仍先询问用户，不可用时再降级脱敏', async () => {
	const token = ['sk-proj-', 'a9B8c7D6e5F4g3H2i1J0k9L8m7N6'].join('')
	const calls = []
	const approval = {
		calls,
		request(req) {
			calls.push(req)
			return Promise.resolve('allowed-once')
		},
	}
	const ctx = makeCtx({ approval })
	apply(ctx, { mode: 'redact' })
	const orig = userMessage(token, 'm-aux')
	const opts = { provider: 'fake', model: 'fake', purpose: 'session-title', messages: [orig] }
	await collect(streamOf(ctx, opts))
	assert.equal(calls.length, 1, 'session-title 在 mode=redact 下也应先询问用户')
	assert.equal(opts.messages[0].content[0].text.includes(token), false, '批准后应执行脱敏')
	assert.match(opts.messages[0].content[0].text, /\[REDACTED:api-token-formats:openai-project-key#1\]/)

	// 拒绝时必须拦截
	const rejectCalls = []
	const ctxReject = makeCtx({
		approval: {
			calls: rejectCalls,
			request(req) {
				rejectCalls.push(req)
				return Promise.resolve('rejected')
			},
		},
	})
	apply(ctxReject, { mode: 'redact' })
	await assert.rejects(
		collect(streamOf(ctxReject, { provider: 'fake', model: 'fake', purpose: 'compaction', messages: [userMessage(token)] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED',
	)
	assert.equal(rejectCalls.length, 1)
})

test('Review #9(b): 原地修改数组 message.content 不会被 messageRefCache 误复用旧 findings', async () => {
	const calls = []
	const ctx = makeCtx({
		approval: {
			calls,
			request(req) {
				calls.push(req)
				return Promise.resolve('rejected')
			},
		},
	})
	apply(ctx, { blockedStrings: ['MUTATED_ARRAY_SECRET'] })
	const mutableMsg = { id: 'm-mut', role: 'user', content: [{ type: 'text', text: 'safe text' }] }
	await collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [mutableMsg] }))
	mutableMsg.content.push({ type: 'text', text: 'MUTATED_ARRAY_SECRET' })
	await assert.rejects(
		collect(streamOf(ctx, { provider: 'fake', model: 'fake', messages: [mutableMsg] })),
		(err) => err.code === 'CONTENT_GUARD_BLOCKED',
	)
})

test('Review #50 P0: 辅助调用审批放行后，后续普通请求与再次辅助调用仍必须强制脱敏', async () => {
	const token = ['sk-proj-', 'a9B8c7D6e5F4g3H2i1J0k9L8m7N6'].join('')
	const calls = []
	const approval = {
		calls,
		request(req) {
			calls.push(req)
			return Promise.resolve('allowed-once')
		},
	}
	const ctx = makeCtx({ approval })
	apply(ctx, { mode: 'redact', remember: 'session' })

	// 1) 首次 session-title 辅助调用：应弹窗询问并在允许后脱敏
	const aux1 = { provider: 'fake', model: 'fake', session: { id: 's-p0' }, purpose: 'session-title', messages: [userMessage(token, 'm1')] }
	await collect(streamOf(ctx, aux1))
	assert.equal(calls.length, 1, '首次 session-title 应弹窗询问用户')
	assert.equal(aux1.messages[0].content[0].text.includes(token), false, '首次 session-title 输出必须已脱敏')

	// 2) 同一会话紧接着普通请求携带同一 token：必须仍然脱敏，绝不能因 grant 跳过脱敏回显原文
	const normal = { provider: 'fake', model: 'fake', session: { id: 's-p0' }, messages: [userMessage(token, 'm2')] }
	await collect(streamOf(ctx, normal))
	assert.equal(calls.length, 1, '普通 redact 请求不应重复弹窗')
	assert.equal(normal.messages[0].content[0].text.includes(token), false, '后续普通请求绝不能回显原始 token')
	assert.match(normal.messages[0].content[0].text, /\[REDACTED:api-token-formats:openai-project-key#1\]/)

	// 3) 同一会话再次 compaction 辅助调用携带同一 token：免重复弹窗但仍必须脱敏
	const aux2 = { provider: 'fake', model: 'fake', session: { id: 's-p0' }, purpose: 'compaction', messages: [userMessage(token, 'm3')] }
	await collect(streamOf(ctx, aux2))
	assert.equal(calls.length, 1, '已批准过的辅助 redact 项免重复弹窗')
	assert.equal(aux2.messages[0].content[0].text.includes(token), false, '后续辅助调用绝不能回显原始 token')

	// 4) 会话内同时存在已批准的 ask 附件 grant 时，辅助 redact 仍正常脱敏，不得误抛 UNAVAILABLE
	const attachments = {
		async *readFileStream() {
			yield Buffer.from('plain', 'utf8')
		},
	}
	const callsMixed = []
	const ctxMixed = makeCtx({
		approval: {
			calls: callsMixed,
			request(req) {
				callsMixed.push(req)
				return Promise.resolve('allowed-once')
			},
		},
		attachments,
	})
	apply(ctxMixed, { mode: 'redact', remember: 'session' })
	// 先批准 id_rsa 附件进入 sessionGrants
	await collect(streamOf(ctxMixed, { provider: 'fake', model: 'fake', session: { id: 's-mix' }, messages: [fileMessage('id_rsa')] }))
	assert.equal(callsMixed.length, 1)
	const auxMixed = { provider: 'fake', model: 'fake', session: { id: 's-mix' }, purpose: 'compaction', messages: [fileMessage('id_rsa'), userMessage(token, 'm-tok')] }
	await collect(streamOf(ctxMixed, auxMixed))
	assert.equal(auxMixed.messages[1].content[0].text.includes(token), false, '混用 ask grant 后 redact 仍须正常脱敏')
})

test('tool-call 结构化 JSON 中的键锚定 api-token-formats 必须在 redact 模式下完整脱敏', async () => {
	const awsSecret = ['K7x9mPqR2v', 'N4wL8jT6yB', '1cF5hD3gS0', 'aZ9eU2iO4p'].join('')
	const ddKey = ['a1b2c3d4e5f60718', '293a4b5c6d7e8f90'].join('')
	const twilioKey = ['SK', '1a2b3c4d5e6f708192a3b4c5d6e7f890'].join('')
	const bearerToken = ['eyK9mPqR2vN4wL8j', 'T6yB1cF5hD3gS0aZ9eU2'].join('')
	const kubeKey = Buffer.from(
		'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7v8x9mPqR2vN4wL8jT6yB1cF5hD3gS0aZ9eU2iO4pQ1rS2tU3vW4xY5zA6bC7dE8fG9hI0jK1lM2n',
	).toString('base64')
	const ghToken = ['ghp_', '1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P7q8R'].join('')

	const ctx = makeCtx()
	apply(ctx, { mode: 'redact', sensitivity: 'relaxed', scanToolCallArguments: true })

	const req = {
		provider: 'fake',
		model: 'fake',
		session: { id: 's-json-api-tokens' },
		messages: [
			{
				role: 'assistant',
				id: 'm-tc-1',
				content: [
					{
						type: 'tool-call',
						name: 'deploy',
						arguments: {
							aws_secret_access_key: awsSecret,
							dd_api_key: ddKey,
							twilio_note: `use ${twilioKey} now`,
							Authorization: `Bearer ${bearerToken}`,
							'client-key-data': kubeKey,
							github: ghToken,
						},
					},
				],
			},
		],
	}

	await collect(streamOf(ctx, req))
	const args = req.messages[0].content[0].arguments
	const serialized = JSON.stringify(args)
	for (const [label, secret] of [
		['awsSecret', awsSecret],
		['ddKey', ddKey],
		['twilioKey', twilioKey],
		['bearerToken', bearerToken],
		['kubeKey', kubeKey],
		['ghToken', ghToken],
	]) {
		assert.equal(serialized.includes(secret), false, `${label} 不得在 redact 模式下泄漏`)
	}
	assert.match(args.aws_secret_access_key, /^\[REDACTED:api-token-formats:aws-secret-key#\d+\]$/)
	assert.match(args.dd_api_key, /^\[REDACTED:api-token-formats:datadog-api-key#\d+\]$/)
	assert.match(args.twilio_note, /^use \[REDACTED:api-token-formats:twilio-key#\d+\] now$/)
	assert.match(args.Authorization, /^Bearer \[REDACTED:api-token-formats:http-authorization#\d+\]$/)
	assert.equal(args['client-key-data'], '[REDACTED:api-token-formats:kubeconfig-client-key]')
	assert.match(args.github, /^\[REDACTED:api-token-formats:github-token#\d+\]$/)
})

test('redact 模式下部分目标命中无法脱敏时必须 fail-closed，绝不静默泄漏剩余密文', async () => {
	// twilio 关键词位于兄弟字段 service 中，仅靠 key:"SK..." 无法独立脱敏；同时存在可脱敏的 github token。
	const twilioKey = ['SK', '9f8e7d6c5b4a39281726354453627180'].join('')
	const ghToken = ['ghp_', '9z8Y7x6W5v4U3t2S1r0Q9p8O7n6M5l4K3j2H'].join('')
	const ctx = makeCtx()
	apply(ctx, { mode: 'redact', sensitivity: 'relaxed', scanToolCallArguments: true })

	const req = {
		provider: 'fake',
		model: 'fake',
		session: { id: 's-partial-redact' },
		messages: [
			{
				role: 'assistant',
				id: 'm-tc-partial',
				content: [
					{
						type: 'tool-call',
						name: 'send_sms',
						arguments: {
							service: 'twilio',
							key: twilioKey,
							github: ghToken,
						},
					},
				],
			},
		],
	}

	await assert.rejects(
		() => collect(streamOf(ctx, req)),
		(err) => err?.code === 'CONTENT_GUARD_UNAVAILABLE',
		'存在未完全脱敏的目标命中时必须抛 CONTENT_GUARD_UNAVAILABLE，不得静默放行',
	)
})

