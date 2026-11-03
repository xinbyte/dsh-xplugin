import { appendFileSync } from 'node:fs'

export const name = 'e2e-guard-stub'

export const inject = ['llm', 'approval', 'agents']

const TRACE = process.env.CG_E2E_TRACE
const SENSITIVE_MARKER = 'CG_E2E_SENSITIVE'
const PEM_RE = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----[\s\S]{0,200}[A-Za-z0-9+/]{64}/

function trace(line) {
	if (TRACE === undefined || TRACE === '') return
	try {
		appendFileSync(TRACE, `${line}\n`)
	} catch {

	}
}

class LocalGuardError extends Error {
	constructor(message, code) {
		super(message)
		this.name = 'ContentGuardError'
		this.code = code
		this.failure = Object.freeze({ message, code })
	}
}

let errorCtorPromise

function guardErrorCtor() {
	if (errorCtorPromise !== undefined) return errorCtorPromise
	errorCtorPromise = (async () => {
		const path = process.env.CG_E2E_DSH_LLM
		if (path === undefined || path === '') return LocalGuardError
		try {
			const mod = await import(path)
			return typeof mod.LlmError === 'function' ? mod.LlmError : LocalGuardError
		} catch {
			return LocalGuardError
		}
	})()
	return errorCtorPromise
}

async function guardError(code, message) {
	const Ctor = await guardErrorCtor()
	const error = new Ctor(message, code)
	trace(`error-thrown code=${code}`)
	return error
}

function requestText(options) {
	const parts = []
	for (const message of options?.messages ?? []) {
		for (const block of message?.content ?? []) {
			if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
		}
	}
	return parts.join('\n')
}

function detect(text) {
	if (text.includes(SENSITIVE_MARKER)) return 'marker'
	if (PEM_RE.test(text)) return 'private-key-pem'
	return undefined
}

async function decide(ctx, options, config) {
	if (config.mode === 'block') {
		trace('blocked mode=block')
		throw await guardError('CONTENT_GUARD_BLOCKED', 'E2E guard: sensitive content blocked (mode=block, rule=private-key-pem)')
	}
	const approval = ctx.get('approval')
	const agents = ctx.get('agents')
	const agent = options?.sessionId === undefined ? undefined : agents?.get(options.sessionId)
	if (approval === undefined || agent === undefined) {
		trace('blocked reason=approval-unavailable')
		throw await guardError('CONTENT_GUARD_UNAVAILABLE', 'E2E guard: no approval channel or agent; failing closed')
	}
	const controller = new AbortController()
	const timeoutMs = Number.isFinite(config.timeoutMs) ? config.timeoutMs : 5000
	const timer = setTimeout(() => controller.abort(), timeoutMs)
	let outcome
	try {
		trace('approval-request')
		outcome = await approval.request({
			agent,
			toolName: 'content-guard',
			reason: 'E2E guard: sensitive content detected, waiting for one-shot approval (private-key-pem)',
			displayReason: {
				zh: '【内容审查】E2E 测试检测到敏感内容，等待授权',
				en: '[Content Guard] E2E test detected sensitive content; awaiting approval',
			},
			signal: controller.signal,
		})
	} catch (error) {
		trace(`approval-failed error=${error instanceof Error ? error.message : String(error)}`)
		throw await guardError('CONTENT_GUARD_UNAVAILABLE', 'E2E guard: approval request failed; failing closed')
	} finally {
		clearTimeout(timer)
	}
	trace(`approval-outcome=${outcome}`)
	if (outcome === 'allowed-once') return { outcome }
	if (outcome === 'cancelled') throw await guardError('CONTENT_GUARD_TIMEOUT', `E2E guard: no approval within ${timeoutMs} ms; auto-rejected`)
	if (outcome === 'unavailable') throw await guardError('CONTENT_GUARD_UNAVAILABLE', 'E2E guard: no approval answerer; failing closed')
	throw await guardError('CONTENT_GUARD_BLOCKED', 'E2E guard: approval was rejected; blocked')
}

export function apply(ctx, config = {}) {
	const settings = {
		mode: config?.mode === 'block' ? 'block' : 'ask',
		timeoutMs: Number.isFinite(config?.timeoutMs) ? config.timeoutMs : 5000,
	}
	ctx.on('llm/stream', (options, next) => {
		const text = requestText(options)
		const rule = detect(text)
		trace(`listener-enter rule=${rule ?? 'none'} purpose=${String(options?.purpose ?? '')}`)
		return (async function* guarded() {
			if (rule === undefined) {
				trace('forward no-trigger')
				yield* next()
				return
			}
			await decide(ctx, options, settings)
			trace('forward allowed-once')
			yield* next()
		})()
	})
}
