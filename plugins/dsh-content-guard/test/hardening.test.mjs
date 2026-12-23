import assert from 'node:assert/strict'
import test from 'node:test'

import { apply } from '../lib/index.js'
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
	await assert.rejects(collect(stream), (error) => error.code === 'CONTENT_GUARD_SCAN_FAILED')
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
