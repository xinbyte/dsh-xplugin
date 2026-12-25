import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import z from '@deepseek-ai/schemastery'
import {
	collectFileRefs,
	compilePlan,
	fingerprintFindings,
	formatFindings,
	isProbablyBinary,
	normalizeSettings as normalizeSettingsBase,
	redactMessages,
	renderExcerpt,
	resolveRuleAction,
	scanFileText,
	scanMessageAt,
} from './scanner.js'
import {
	AUXILIARY_PURPOSES,
	CONFIDENCE_LABELS,
	DEFAULT_SETTINGS,
	ROLE_LABELS,
	RULE_META,
} from './rules.js'

export const name = 'content-guard'

export const inject = ['llm']

const APPROVAL_TOOL_NAME = 'dsh-content-guard'

const PERMISSION_CACHE_LIMIT = 256

const SESSION_GRANT_LIMIT = 512

const FILE_FINDING_CACHE_LIMIT = 128

const MESSAGE_FINDING_CACHE_LIMIT = 512

/** 单个附件读取的超时上限；超时/外部取消都按读取失败处理，由 failClosedOnError 决定是否拦截。 */
const ATTACHMENT_READ_TIMEOUT_MS = 30000

const CODES = Object.freeze({
	blocked: 'CONTENT_GUARD_BLOCKED',
	cancelled: 'CONTENT_GUARD_CANCELLED',
	timeout: 'CONTENT_GUARD_TIMEOUT',
	unavailable: 'CONTENT_GUARD_UNAVAILABLE',
	scanFailed: 'CONTENT_GUARD_SCAN_FAILED',
})

export const Config = z.object({
	enabled: z.boolean().default(DEFAULT_SETTINGS.enabled),
	mode: z.union(['ask', 'block', 'redact']).default(DEFAULT_SETTINGS.mode),
	timeoutMs: z.natural().default(DEFAULT_SETTINGS.timeoutMs),
	remember: z.union(['session', 'turn', 'never']).default(DEFAULT_SETTINGS.remember),

	sensitivity: z.union(['strict', 'standard', 'relaxed']).default(DEFAULT_SETTINGS.sensitivity),

	ruleOverrides: z.dict(z.union(['ask', 'redact', 'block', 'off'])).default({}),

	showMatchedContent: z.union(['popup', 'both', 'none']).default(DEFAULT_SETTINGS.showMatchedContent),

	excerptChars: z.natural().default(DEFAULT_SETTINGS.excerptChars),

	maxHighlightChars: z.natural().default(DEFAULT_SETTINGS.maxHighlightChars),

	maxPromptFindings: z.natural().default(DEFAULT_SETTINGS.maxPromptFindings),
	scanRoles: z.array(z.string()).default([...DEFAULT_SETTINGS.scanRoles]),
	scanSystem: z.boolean().default(DEFAULT_SETTINGS.scanSystem),
	scanReasoning: z.boolean().default(DEFAULT_SETTINGS.scanReasoning),
	scanToolCallArguments: z.boolean().default(DEFAULT_SETTINGS.scanToolCallArguments),
	scanFileContents: z.boolean().default(DEFAULT_SETTINGS.scanFileContents),
	maxFileScanBytes: z.natural().default(DEFAULT_SETTINGS.maxFileScanBytes),
	skipAuxiliaryCalls: z.boolean().default(DEFAULT_SETTINGS.skipAuxiliaryCalls),
	disabledDetectors: z.array(z.string()).default([]),
	blockedStrings: z.array(z.string()).default([]),
	blockedPatterns: z.array(z.string()).default([]),
	allowedPatterns: z.array(z.string()).default([]),
	allowedStrings: z.array(z.string()).default([]),
	extraFileNames: z.array(z.string()).default([]),
	disableDefaultFileNames: z.boolean().default(DEFAULT_SETTINGS.disableDefaultFileNames),
	disabledRules: z.array(z.string()).default([]),
	failClosedOnError: z.boolean().default(DEFAULT_SETTINGS.failClosedOnError),
	locale: z.union(['zh', 'en']).default(DEFAULT_SETTINGS.locale),
})

export class ContentGuardError extends Error {

	constructor(message, code) {
		super(message)
		this.name = 'ContentGuardError'
		this.code = code
		this.failure = { message, code }
	}
}

export function apply(ctx, config = {}) {
	const settings = normalizeSettings(config ?? {})
	const plan = compilePlan(settings)
	const state = {
		settings,
		plan,

		// sessionId -> Set<findingPermissionKey> (ask / unredactable findings ONLY)
		permissions: new Map(),

		// sessionId -> Set<findingPermissionKey> (auxiliary redact-approval dedupe; NEVER skips redaction)
		auxRedactApprovals: new Map(),

		// `${sessionId}\0${fingerprint}` -> Promise<'allowed-once' | ...>
		inflightApprovals: new Map(),

		fileFindings: new Map(),

		messageFindings: new Map(),

		messageRefCache: new WeakMap(),

		LlmErrorCtor: undefined,
	}

	ctx.on('llm/stream', (options, next) => guardStream(ctx, state, options, next))

	ctx.on('session/disposed', (session) => {
		const sessionId = typeof session === 'string' ? session : String(session?.id ?? '')
		if (sessionId !== '') {
			state.permissions.delete(sessionId)
			state.auxRedactApprovals.delete(sessionId)
		}
	})

	ctx.on('session/event', (session, event) => {
		if (settings.remember !== 'turn' || event?.type !== 'turn/end') return
		const sessionId = String(session?.id ?? '')
		state.permissions.delete(sessionId)
		state.auxRedactApprovals.delete(sessionId)
	})
}

export function normalizeSettings(raw) {
	return normalizeSettingsBase(raw, { strict: true })
}

async function* guardStream(ctx, state, options, next) {
	try {
		await inspectRequest(ctx, state, options)
	} catch (error) {
		if (isGuardBlock(error)) throw error

		if (options?.signal?.aborted === true) {
			throw await makeBlockError(
				ctx,
				state,
				CODES.cancelled,
				state.settings.locale === 'en'
					? 'Content guard: request was cancelled before scanning completed. The request was NOT sent to the model API.'
					: '内容审查：本次请求在审查完成前已被取消，未发送给模型 API。',
			)
		}

		const isAttachTimeout = error?.__cgAttachmentTimeout === true || error?.name === 'TimeoutError'
		if (isAttachTimeout) {
			logWarn(ctx, `content-guard: attachment scan timed out: ${errorMessage(error)}`)
			if (state.settings.failClosedOnError) {
				throw await makeBlockError(
					ctx,
					state,
					CODES.scanFailed,
					state.settings.locale === 'en'
						? 'Content guard timed out while reading an attachment, so the request was rejected by the fail-closed policy.'
						: '内容审查在读取附件时超时，已按 fail-closed 安全策略拒绝本次模型调用。',
				)
			}
			yield* next()
			return
		}

		logWarn(ctx, `content-guard: scan failed: ${errorMessage(error)}`)
		if (state.settings.failClosedOnError) {
			throw await makeBlockError(
				ctx,
				state,
				CODES.scanFailed,
				state.settings.locale === 'en'
					? 'Content guard failed to inspect this request, so the request was rejected by the fail-closed policy. Fix or disable the plugin (config failClosedOnError) to continue.'
					: '内容审查组件在检查本次请求时发生异常，已按 fail-closed 安全策略拒绝本次模型调用。请修复插件配置或设置 failClosedOnError: false 后重试。',
			)
		}
	}
	yield* next()
}

function findingPermissionKey(finding) {
	const valueKey =
		typeof finding?.valueHash === 'string' && finding.valueHash.length > 0
			? finding.valueHash
			: `${String(finding?.where?.messageId ?? '')}:${String(finding?.where?.blockIndex ?? '')}`
	return [finding?.ruleId ?? '', finding?.detector ?? '', valueKey, finding?.fileName ?? ''].join('\u0000')
}

function stripExcerptIfHidden(findings, settings) {
	if (settings.showMatchedContent !== 'none') return findings
	return findings.map((finding) => ({ ...finding, excerpt: null }))
}

function rebindFileFindings(findings, ref) {
	return findings.map((finding) => ({
		...finding,
		fileName: ref.name || finding.fileName,
		where: {
			...(finding.where ?? {}),
			kind: 'file-content',
			role: ref.role,
			messageId: ref.messageId,
			messageIndex: ref.messageIndex,
			blockIndex: ref.blockIndex,
		},
	}))
}

export async function inspectRequest(ctx, state, options) {
	const { settings, plan } = state
	if (!settings.enabled) return
	const auxiliary = AUXILIARY_PURPOSES.includes(options?.purpose)
	if (settings.skipAuxiliaryCalls && auxiliary) return

	const messages = Array.isArray(options?.messages) ? options.messages : []
	const scanOptions = {
		purpose: options?.purpose,
		onTruncated: (info) => {
			logWarn(
				ctx,
				`content-guard: text block exceeded TEXT_SCAN_LIMIT (${info.limit}); tail (${info.actual - info.limit} chars) was not scanned`,
			)
		},
	}
	const findings = []
	const contentChecked = new Set()

	for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
		const message = messages[messageIndex]
		const messageFindings = scanMessageCached(state, message, messageIndex, scanOptions)
		if (messageFindings.length > 0) findings.push(...messageFindings)
	}

	if (settings.scanFileContents) {
		for (const ref of collectFileRefs(messages, plan, scanOptions)) {
			let cachedFindings = state.fileFindings.get(ref.attachmentId)
			if (cachedFindings === undefined) {
				const result = await readAttachmentText(ctx, ref, settings.maxFileScanBytes, options?.signal)
				if (result.status === 'error') {
					logDebug(ctx, `content-guard: attachment "${ref.name}" read failed transiently; not caching empty result`)
					cachedFindings = []
				} else if (result.status === 'binary') {
					logDebug(ctx, `content-guard: attachment "${ref.name}" is binary; name rules still apply`)
					cachedFindings = []
					state.fileFindings.set(ref.attachmentId, cachedFindings)
					trimMap(state.fileFindings, FILE_FINDING_CACHE_LIMIT)
				} else {
					if (result.truncated) {
						logWarn(
							ctx,
							`content-guard: attachment "${ref.name}" exceeded maxFileScanBytes (${settings.maxFileScanBytes}); content beyond the limit was not scanned`,
						)
					}
					const scanned = scanFileText(result.text, plan, ref)
					cachedFindings = stripExcerptIfHidden(scanned, settings)
					state.fileFindings.set(ref.attachmentId, cachedFindings)
					trimMap(state.fileFindings, FILE_FINDING_CACHE_LIMIT)
				}
			} else {
				touch(state.fileFindings, ref.attachmentId)
			}
			if (cachedFindings.length > 0) {
				findings.push(...rebindFileFindings(cachedFindings, ref))
				contentChecked.add(attachmentBlockKey(ref.messageId, ref.blockIndex))
			}
		}
	}

	const kept = findings.filter((finding) => {
		if (finding.requiresContentMatch !== true) return true
		if (settings.sensitivity === 'strict') return true
		const where = finding.where ?? {}
		return contentChecked.has(attachmentBlockKey(where.messageId, where.blockIndex))
	})
	if (kept.length === 0) return

	const isFileFinding = (finding) =>
		finding?.where?.kind === 'file-name' || finding?.where?.kind === 'file-content'

	const isRedactTextFinding = (finding) =>
		resolveRuleAction(settings, finding.ruleId) === 'redact' && !isFileFinding(finding)

	const deduped = dedupeFindings(kept)
	const sessionId = resolveSessionId(options, ctx)
	const canRemember = settings.remember !== 'never' && sessionId !== 'agentless'
	const sessionGrants = canRemember ? state.permissions.get(sessionId) : undefined
	const auxApprovals = canRemember ? state.auxRedactApprovals?.get(sessionId) : undefined
	// sessionGrants 仅用于豁免 ask / 不可脱敏命中；action 为 redact 的文本命中必须始终经过脱敏链路，绝不跳过。
	const unapproved = sessionGrants
		? deduped.filter((finding) => isRedactTextFinding(finding) || !sessionGrants.has(findingPermissionKey(finding)))
		: deduped

	if (unapproved.length === 0) {
		touch(state.permissions, sessionId)
		return
	}

	const seconds = Math.round(settings.timeoutMs / 1000)

	const blocking = unapproved.filter((finding) => resolveRuleAction(settings, finding.ruleId) === 'block')
	if (blocking.length > 0) {
		throw await makeBlockError(ctx, state, CODES.blocked, deniedMessage(settings, blocking, seconds, 'blocked'))
	}

	const applyRedaction = (targetFindings, logPrefix, { commitPartial = false } = {}) => {
		const targetRuleIds = new Set(targetFindings.map((finding) => finding.ruleId))
		const targetKeys = new Set(targetFindings.map((finding) => findingPermissionKey(finding)))
		const result = redactMessages(messages, plan, {
			shouldRedactRule: (ruleId) => targetRuleIds.has(ruleId),
			shouldRedactFinding: (finding) => targetKeys.has(findingPermissionKey(finding)),
		})
		const remaining = []
		const touchedIndices = new Set()
		for (const finding of kept) {
			if (targetKeys.has(findingPermissionKey(finding)) && Number.isInteger(finding?.where?.messageIndex)) {
				touchedIndices.add(finding.where.messageIndex)
			}
		}
		const indicesToVerify =
			touchedIndices.size > 0 ? [...touchedIndices] : result.messages.map((_, idx) => idx)
		for (const idx of indicesToVerify) {
			const msg = result.messages[idx]
			if (!msg) continue
			for (const leftover of scanMessageAt(msg, plan, idx)) {
				if (targetKeys.has(findingPermissionKey(leftover))) {
					remaining.push(leftover)
				}
			}
		}
		const complete = result.redactedCount > 0 && remaining.length === 0
		if (result.redactedCount > 0 && (complete || commitPartial)) {
			options.messages = result.messages
			logInfo(
				ctx,
				`content-guard: ${logPrefix} (${result.redactedCount} replacement(s); ${countSummary(targetFindings)})`,
			)
		}
		return { ...result, complete, remaining }
	}

	const recordGrants = (map, targetFindings) => {
		if (!map || targetFindings.length === 0) return
		let grants = map.get(sessionId)
		if (!grants) {
			grants = new Set()
			map.set(sessionId, grants)
		} else {
			touch(map, sessionId)
		}
		for (const finding of targetFindings) {
			const key = findingPermissionKey(finding)
			if (grants.has(key)) grants.delete(key)
			grants.add(key)
			while (grants.size > SESSION_GRANT_LIMIT) {
				const oldest = grants.values().next()
				if (oldest.done) break
				grants.delete(oldest.value)
			}
		}
		trimMap(map, PERMISSION_CACHE_LIMIT)
	}

	const handleAuxiliaryUnavailableFallback = async () => {
		const auxFileFindings = unapproved.filter(isFileFinding)
		const auxTextFindings = unapproved.filter((finding) => !isFileFinding(finding))
		if (auxFileFindings.length > 0) {
			if (settings.failClosedOnError) {
				throw await makeBlockError(
					ctx,
					state,
					CODES.unavailable,
					deniedMessage(settings, auxFileFindings, seconds, 'unavailable'),
				)
			}
			logWarn(
				ctx,
				`content-guard: ${options?.purpose} has unredactable attachment finding(s); allowed because failClosedOnError=false (${countSummary(auxFileFindings)})`,
			)
		}
		if (auxTextFindings.length > 0) {
			const redacted = applyRedaction(auxTextFindings, `redacted for auxiliary call ${options?.purpose}`, {
				commitPartial: !settings.failClosedOnError,
			})
			if (!redacted.complete && settings.failClosedOnError) {
				throw await makeBlockError(
					ctx,
					state,
					CODES.unavailable,
					deniedMessage(settings, redacted.remaining.length > 0 ? redacted.remaining : auxTextFindings, seconds, 'unavailable'),
				)
			}
			logWarn(
				ctx,
				`content-guard: ${options?.purpose} runs outside a turn; redacted sensitive content instead of leaking (${countSummary(auxTextFindings)})`,
			)
		}
	}

	// 标题/压缩等辅助调用优先询问用户（即使 mode='redact'），但已批准过的 redact 项仅免重复弹窗、仍每次强制脱敏。
	const redactOnly = unapproved.filter(isRedactTextFinding)
	const needsApproval = auxiliary
		? unapproved.filter((finding) => !isRedactTextFinding(finding) || !auxApprovals?.has(findingPermissionKey(finding)))
		: unapproved.filter((finding) => {
				const action = resolveRuleAction(settings, finding.ruleId)
				return action === 'ask' || (action === 'redact' && isFileFinding(finding))
			})

	if (needsApproval.length === 0) {
		if (redactOnly.length > 0) {
			const redacted = applyRedaction(redactOnly, 'redacted outbound content')
			if (!redacted.complete) {
				throw await makeBlockError(
					ctx,
					state,
					CODES.unavailable,
					deniedMessage(settings, redacted.remaining.length > 0 ? redacted.remaining : redactOnly, seconds, 'unavailable'),
				)
			}
		}
		return
	}

	const approval = ctx.get('approval')
	const agent = resolveAgent(ctx, options)
	if (approval === undefined || agent === undefined) {
		if (auxiliary) {
			await handleAuxiliaryUnavailableFallback()
			return
		}
		throw await makeBlockError(ctx, state, CODES.unavailable, deniedMessage(settings, needsApproval, seconds, 'unavailable'))
	}

	const externalSignal = options?.signal
	if (externalSignal?.aborted === true) {
		throw await makeBlockError(ctx, state, CODES.cancelled, deniedMessage(settings, needsApproval, seconds, 'cancelled'))
	}

	const inflightKey = `${sessionId}\u0000${fingerprintFindings(needsApproval)}`
	const createInflightEntry = () => {
		const controller = new AbortController()
		const entry = {
			waiters: new Set(),
			controller,
			allWaitersAborted: false,
			detach: undefined,
			promise: undefined,
		}
		entry.detach = () => {
			if (canRemember && state.inflightApprovals.get(inflightKey) === entry) {
				state.inflightApprovals.delete(inflightKey)
			}
		}
		const run = async () => {
			const { reason, displayReason } = buildPrompt(settings, needsApproval)
			let timedOut = false
			let timer
			if (settings.timeoutMs > 0) {
				timer = setTimeout(() => {
					timedOut = true
					controller.abort(new Error('content-guard approval timeout'))
				}, settings.timeoutMs)
			}
			try {
				const outcome = await approval.request({
					agent,
					toolName: APPROVAL_TOOL_NAME,
					reason,
					displayReason,
					signal: controller.signal,
				})
				return { outcome, timedOut, abortedExternally: entry.allWaitersAborted, threw: false }
			} catch (error) {
				logWarn(ctx, `content-guard: approval request failed: ${errorMessage(error)}`)
				return { outcome: 'unavailable', timedOut, abortedExternally: entry.allWaitersAborted, threw: true }
			} finally {
				clearTimeout(timer)
			}
		}
		entry.promise = run().finally(() => {
			entry.detach()
		})
		return entry
	}

	let entry = canRemember ? state.inflightApprovals.get(inflightKey) : undefined
	if (entry !== undefined && (entry.allWaitersAborted || entry.controller.signal.aborted)) {
		entry.detach?.()
		entry = undefined
	}
	if (entry === undefined) {
		entry = createInflightEntry()
		if (canRemember) state.inflightApprovals.set(inflightKey, entry)
	}

	const waiter = Symbol('approval-waiter')
	entry.waiters.add(waiter)
	const result = await awaitWaiter(entry, waiter, externalSignal)
	if (result.waiterAborted) {
		throw await makeBlockError(ctx, state, CODES.cancelled, deniedMessage(settings, needsApproval, seconds, 'cancelled'))
	}
	const { outcome, timedOut, abortedExternally } = result

	switch (outcome) {
		case 'allowed-once':
			// 必须先确认脱敏成功再写入授权记忆，防止脱敏失败后残留 grant 导致后续请求绕过。
			if (redactOnly.length > 0) {
				const redacted = applyRedaction(redactOnly, 'redacted outbound content alongside approved items')
				if (!redacted.complete) {
					throw await makeBlockError(
						ctx,
						state,
						CODES.unavailable,
						deniedMessage(settings, redacted.remaining.length > 0 ? redacted.remaining : redactOnly, seconds, 'unavailable'),
					)
				}
			}
			if (canRemember) {
				const askGrants = needsApproval.filter((finding) => !isRedactTextFinding(finding))
				const auxRedactGrants = needsApproval.filter(isRedactTextFinding)
				recordGrants(state.permissions, askGrants)
				recordGrants(state.auxRedactApprovals, auxRedactGrants)
			}
			logInfo(ctx, `content-guard: allowed once (${countSummary(needsApproval)})`)
			return
		case 'rejected':
			throw await makeBlockError(
				ctx,
				state,
				CODES.blocked,
				deniedMessage(settings, needsApproval, seconds, 'rejected'),
			)
		case 'cancelled':
			throw await makeBlockError(
				ctx,
				state,
				timedOut ? CODES.timeout : abortedExternally ? CODES.cancelled : CODES.blocked,
				timedOut
					? deniedMessage(settings, needsApproval, seconds, 'timeout')
					: deniedMessage(settings, needsApproval, seconds, abortedExternally ? 'cancelled' : 'rejected'),
			)
		case 'unavailable':
		default:
			if (auxiliary) {
				await handleAuxiliaryUnavailableFallback()
				return
			}
			throw await makeBlockError(
				ctx,
				state,
				CODES.unavailable,
				deniedMessage(settings, needsApproval, seconds, 'unavailable'),
			)
	}
}

function messageCacheKey(message) {
	const role = typeof message?.role === 'string' ? message.role : ''
	const id = typeof message?.id === 'string' && message.id !== '' ? message.id : ''
	let serialized
	try {
		serialized = JSON.stringify(message?.content)
	} catch {
		serialized = undefined
	}
	if (serialized === undefined) return null
	const contentHash = createHash('sha256').update(serialized).digest('hex').slice(0, 32)
	return `${role}\u0000${id}\u0000${contentHash}`
}

function rebindMessageFindings(findings, message, messageIndex) {
	if (findings.length === 0) return findings
	const hasExplicitId = typeof message?.id === 'string' && message.id.length > 0
	const targetId = hasExplicitId ? message.id : `req:${messageIndex}`
	return findings.map((finding) => {
		const where = finding.where ?? {}
		if (where.messageIndex === messageIndex && (hasExplicitId || where.messageId === targetId)) return finding
		return {
			...finding,
			where: {
				...where,
				messageIndex,
				...(hasExplicitId ? {} : { messageId: targetId }),
			},
		}
	})
}

function scanMessageCached(state, message, messageIndex, scanOptions) {
	// 仅对不可变的 string content 启用 WeakMap 引用缓存，防止数组/对象被原地修改时复用旧 findings 漏报。
	const canRefCache =
		message !== null &&
		typeof message === 'object' &&
		typeof message.content === 'string' &&
		Boolean(state.messageRefCache)
	if (canRefCache) {
		const refHit = state.messageRefCache.get(message)
		if (
			refHit !== undefined &&
			refHit.role === message.role &&
			refHit.id === message.id &&
			refHit.content === message.content
		) {
			return rebindMessageFindings(refHit.findings, message, messageIndex)
		}
	}
	const key = messageCacheKey(message)
	if (key !== null) {
		const cached = state.messageFindings.get(key)
		if (cached !== undefined) {
			touch(state.messageFindings, key)
			if (canRefCache) {
				state.messageRefCache.set(message, {
					role: message.role,
					id: message.id,
					content: message.content,
					findings: cached,
				})
			}
			return rebindMessageFindings(cached, message, messageIndex)
		}
	}
	const scanned = scanMessageAt(message, state.plan, messageIndex, scanOptions)
	const findings = stripExcerptIfHidden(scanned, state.settings)
	if (key !== null) {
		state.messageFindings.set(key, findings)
		trimMap(state.messageFindings, MESSAGE_FINDING_CACHE_LIMIT)
	}
	if (canRefCache) {
		state.messageRefCache.set(message, {
			role: message.role,
			id: message.id,
			content: message.content,
			findings,
		})
	}
	return findings
}

function attachmentBlockKey(messageId, blockIndex) {
	return `${String(messageId)}\u0000${String(blockIndex)}`
}

function dedupeFindings(findings) {
	const seen = new Set()
	const next = []
	for (const finding of findings) {
		const valueKey =
			typeof finding.valueHash === 'string' && finding.valueHash.length > 0
				? finding.valueHash
				: `${String(finding.where?.messageId ?? '')}:${String(finding.where?.blockIndex ?? '')}`
		const key = [finding.ruleId, finding.detector ?? '', valueKey, finding.fileName ?? ''].join('\u0000')
		if (seen.has(key)) continue
		seen.add(key)
		next.push(finding)
	}
	return next
}

function combineSignals(internal, external) {
	if (external === undefined || external === null) return internal
	if (internal === undefined || internal === null) return external
	if (typeof AbortSignal.any === 'function') return AbortSignal.any([internal, external])
	const controller = new AbortController()
	const abort = (source) => {
		if (!controller.signal.aborted) controller.abort(source?.reason)
	}
	if (internal.aborted) abort(internal)
	else internal.addEventListener('abort', () => abort(internal), { once: true })
	if (external.aborted) abort(external)
	else external.addEventListener('abort', () => abort(external), { once: true })
	return controller.signal
}

function awaitWaiter(entry, waiter, externalSignal) {
	if (externalSignal === undefined || externalSignal === null) {
		return entry.promise.then((value) => {
			entry.waiters.delete(waiter)
			return { ...value, waiterAborted: false }
		})
	}
	if (externalSignal.aborted === true) {
		entry.waiters.delete(waiter)
		if (entry.waiters.size === 0 && !entry.controller.signal.aborted) {
			entry.allWaitersAborted = true
			entry.detach?.()
			entry.controller.abort(externalSignal.reason)
		}
		return Promise.resolve({ waiterAborted: true })
	}
	return new Promise((resolve, reject) => {
		let settled = false
		const onAbort = () => {
			if (settled) return
			settled = true
			entry.waiters.delete(waiter)
			if (entry.waiters.size === 0 && !entry.controller.signal.aborted) {
				entry.allWaitersAborted = true
				entry.detach?.()
				entry.controller.abort(externalSignal.reason)
			}
			resolve({ waiterAborted: true })
		}
		externalSignal.addEventListener('abort', onAbort, { once: true })
		entry.promise.then(
			(value) => {
				if (settled) return
				settled = true
				entry.waiters.delete(waiter)
				externalSignal.removeEventListener?.('abort', onAbort)
				resolve({ ...value, waiterAborted: false })
			},
			(error) => {
				if (settled) return
				settled = true
				entry.waiters.delete(waiter)
				externalSignal.removeEventListener?.('abort', onAbort)
				reject(error)
			},
		)
	})
}

function neutralizeUiText(value) {
	if (typeof value !== 'string' || value.length === 0) return ''
	return value.replace(/\r?\n/g, ' ↵ ').replaceAll('⟦', '‹').replaceAll('⟧', '›')
}

function buildPrompt(settings, findings) {
	const locale = settings.locale === 'en' ? 'en' : 'zh'
	const showMatched = settings.showMatchedContent !== 'none'
	const base = formatFindings(findings, locale, {
		showMatchedContent: showMatched,
		maxFindings: settings.maxPromptFindings,
		maxHighlightChars: settings.maxHighlightChars,
		excerptChars: settings.excerptChars,
	})
	// 默认 timeoutMs = 0：不自动拒绝，一直等待人工确认；仅显式配置 >0 时才提示超时。
	const seconds = settings.timeoutMs > 0 ? Math.round(settings.timeoutMs / 1000) : 0
	const waitingNote = {
		zh: '将一直等待你手动确认（不会自动拒绝）。',
		en: 'the request waits for your manual decision (no automatic rejection).',
	}
	const suffix = showMatched
		? seconds > 0
			? {
					zh: `\n命中原文仅显示在本次弹窗中，审计日志只记录脱敏摘要；${seconds} 秒内不响应将自动拒绝。`,
					en: `\nMatched content is shown only in this dialog (the audit log stays redacted); auto-rejected after ${seconds}s without a response.`,
				}
			: {
					zh: `\n命中原文仅显示在本次弹窗中，审计日志只记录脱敏摘要；${waitingNote.zh}`,
					en: `\nMatched content is shown only in this dialog (the audit log stays redacted); ${waitingNote.en}`,
				}
		: seconds > 0
			? {
					zh: `\n命中内容已脱敏；${seconds} 秒内不响应将自动拒绝。`,
					en: `\nMatched content is redacted; auto-rejected after ${seconds}s without a response.`,
				}
			: {
					zh: `\n命中内容已脱敏；${waitingNote.zh}`,
					en: `\nMatched content is redacted; ${waitingNote.en}`,
				}
	return {
		reason: `${base.reason}${suffix[locale] ?? suffix.zh}`,
		displayReason: {
			...(base.displayReason ?? {}),
			zh: `${base.displayReason?.zh ?? base.reason}${suffix.zh}`,
			en: `${base.displayReason?.en ?? base.reason}${suffix.en}`,
		},
	}
}

function ruleDisplay(finding, lang) {
	const meta = RULE_META[finding?.ruleId]
	const base = meta?.label?.[lang] ?? (typeof finding?.ruleId === 'string' ? finding.ruleId : 'rule')
	const detectorLabel =
		finding?.detectorLabel && typeof finding.detectorLabel === 'object' ? finding.detectorLabel[lang] : ''
	const label =
		typeof detectorLabel === 'string' && detectorLabel.length > 0 ? `${base} · ${detectorLabel}` : base
	const confidence =
		CONFIDENCE_LABELS[finding?.confidence ?? meta?.confidence ?? 'medium']?.[lang] ?? ''
	return confidence === '' ? label : label + (lang === 'zh' ? `（${confidence}）` : ` (${confidence})`)
}

function findingLocation(finding, locale) {
	const lang = locale === 'en' ? 'en' : 'zh'
	const where = finding?.where ?? {}
	const role = typeof where.role === 'string' ? where.role : ''
	const roleLabel = ROLE_LABELS[role]?.[lang] ?? (lang === 'zh' ? '内容' : 'content')
	const seq = Number.isInteger(where.messageIndex) ? ` #${where.messageIndex}` : ''
	const file =
		typeof finding?.fileName === 'string' && finding.fileName !== ''
			? lang === 'zh'
				? `（文件 ${finding.fileName}）`
				: ` (file ${finding.fileName})`
			: ''
	return `${roleLabel}${seq}${file}`
}

function formatMatchedDetails(settings, findings, lang) {
	const lines = [lang === 'zh' ? '\n命中原文（⟦…⟧ 内为命中部分）：' : '\nMatched content (between ⟦…⟧):']
	for (const finding of findings.slice(0, settings.maxPromptFindings)) {
		const location = findingLocation(finding, lang)
		const excerpt = finding.excerpt
		const lineText =
			Number.isInteger(excerpt?.line) ? (lang === 'zh' ? ` · 第 ${excerpt.line} 行` : ` · line ${excerpt.line}`) : ''
		if (excerpt !== null && typeof excerpt === 'object' && typeof excerpt.matched === 'string') {
			const body = renderExcerpt(excerpt, {
				excerptChars: settings.excerptChars,
				maxHighlightChars: settings.maxHighlightChars,
			})
			lines.push(`- ${ruleDisplay(finding, lang)} · ${location}${lineText}\n  ${body}`)
			continue
		}
		if (typeof finding.fileName === 'string' && finding.fileName !== '') {
			lines.push(
				`- ${ruleDisplay(finding, lang)} · ${location}\n  ${lang === 'zh' ? '文件' : 'file'}：⟦${neutralizeUiText(finding.fileName)}⟧`,
			)
			continue
		}
		lines.push(`- ${ruleDisplay(finding, lang)} · ${location}`)
	}
	if (findings.length > settings.maxPromptFindings) {
		const rest = findings.length - settings.maxPromptFindings
		lines.push(lang === 'zh' ? `- 另有 ${rest} 处命中未展开` : `- ${rest} more hit(s) not expanded`)
	}
	return lines.join('\n')
}

function deniedMessage(settings, findings, seconds, outcome) {
	const lang = settings.locale === 'en' ? 'en' : 'zh'
	const rules = [...new Set(findings.map((finding) => ruleDisplay(finding, lang)))].join(
		lang === 'zh' ? '、' : ', ',
	)
	const locations = findings
		.slice(0, 4)
		.map((finding) => findingLocation(finding, lang))
		.join(lang === 'zh' ? '、' : ', ')
	const extra = findings.length > 4 ? (lang === 'zh' ? ` 等 ${findings.length} 处` : ` and ${findings.length - 4} more`) : ''

	const heads = {
		zh: {
			blocked: `内容审查：本次模型请求包含被安全规则拦截的内容（命中规则：${rules}；位置：${locations}${extra}）。请求未发送给模型 API。`,
			rejected: `内容审查：本次模型请求包含敏感内容，用户在一次弹窗中拒绝了授权（命中规则：${rules}；位置：${locations}${extra}）。请求未发送给模型 API。`,
			timeout: `内容审查：本次模型请求包含敏感内容，授权弹窗在 ${seconds} 秒内未得到响应，已自动拒绝（命中规则：${rules}；位置：${locations}${extra}）。请求未发送给模型 API。`,
			unavailable: `内容审查：本次模型请求包含敏感内容，但当前没有可用的授权通道（approval 服务或 agent 不可用，或该调用发生在 turn 之外而无法弹窗），已按 fail-closed 策略拒绝（命中规则：${rules}；位置：${locations}${extra}）。请求未发送给模型 API。`,
			cancelled: `内容审查：本次模型请求包含敏感内容，授权请求被取消（命中规则：${rules}；位置：${locations}${extra}）。请求未发送给模型 API。`,
		},
		en: {
			blocked: `Content guard: this model request contains content blocked by a security rule (rules: ${rules}; locations: ${locations}${extra}). The request was NOT sent to the model API.`,
			rejected: `Content guard: this model request contains sensitive content and the user rejected the approval dialog (rules: ${rules}; locations: ${locations}${extra}). The request was NOT sent to the model API.`,
			timeout: `Content guard: this model request contains sensitive content; the approval dialog was not answered within ${seconds}s and was auto-rejected (rules: ${rules}; locations: ${locations}${extra}). The request was NOT sent to the model API.`,
			unavailable: `Content guard: this model request contains sensitive content but no approval channel is available (the approval service or agent is unavailable, or the call runs outside a turn where no dialog can appear); rejected by the fail-closed policy (rules: ${rules}; locations: ${locations}${extra}). The request was NOT sent to the model API.`,
			cancelled: `Content guard: this model request contains sensitive content and the approval request was cancelled (rules: ${rules}; locations: ${locations}${extra}). The request was NOT sent to the model API.`,
		},
	}
	const tails = {
		zh: '\n处理方式：移除敏感内容，或调整 content-guard 规则（sensitivity/ruleOverrides/disabledRules）；也可以重试，让用户在弹窗中放行一次。',
		en: '\nHow to proceed: remove the sensitive content, adjust the content-guard rules (sensitivity/ruleOverrides/disabledRules), or retry so the user can approve the dialog.',
	}
	const head = heads[lang][outcome] ?? heads[lang].blocked
	const detail = settings.showMatchedContent === 'both' ? formatMatchedDetails(settings, findings, lang) : ''
	return `${head}${detail}${tails[lang]}`
}

async function makeBlockError(ctx, state, code, message) {
	const ctor = await resolveLlmErrorCtor(ctx, state)
	if (typeof ctor === 'function') return new ctor(message, code)

	return new ContentGuardError(`[${code}] ${message}`, code)
}

async function resolveLlmErrorCtor(ctx, state) {
	let ctor = state.LlmErrorCtor
	if (ctor !== undefined) return ctor
	try {
		const mod = await import('@deepseek-ai/dsh-llm')
		if (typeof mod.LlmError === 'function') ctor = mod.LlmError
	} catch (error) {
		logDebug(ctx, `content-guard: dynamic import of dsh-llm failed: ${errorMessage(error)}`)
	}
	if (ctor === undefined) {
		for (const anchor of requireAnchors()) {
			try {
				const require = createRequire(anchor)
				const resolved = require.resolve('@deepseek-ai/dsh-llm')
				const mod = await import(pathToFileURL(resolved).href)
				if (typeof mod.LlmError === 'function') {
					ctor = mod.LlmError
					break
				}
			} catch {

			}
		}
	}
	state.LlmErrorCtor = ctor ?? null
	return ctor
}

function requireAnchors() {
	const anchors = []
	const entry = typeof process.argv?.[1] === 'string' ? process.argv[1] : ''
	if (entry !== '' && /\.(?:c|m)?js$/.test(entry)) anchors.push(entry)
	anchors.push(import.meta.url)
	return anchors
}

function isGuardBlock(error) {
	return (
		error instanceof ContentGuardError ||
		(error !== null && typeof error === 'object' && Object.values(CODES).includes(error.code))
	)
}

function resolveSessionId(options, ctx) {
	if (options?.sessionId !== undefined && options.sessionId !== null) return String(options.sessionId)
	const agent = resolveAgent(ctx, options)
	return agent === undefined ? 'agentless' : String(agent.id)
}

function resolveAgent(ctx, options) {
	const agents = ctx.get('agents')
	if (agents === undefined || agents === null) return undefined
	if (options?.sessionId !== undefined) {
		const agent = agents.get?.(options.sessionId)
		if (agent !== undefined) return agent
	}
	try {
		return agents.currentInitiator?.()
	} catch {
		return undefined
	}
}

async function readAttachmentText(ctx, ref, maxBytes, signal) {
	const attachments = ctx.get('attachments')
	if (attachments === undefined || typeof attachments.readFileStream !== 'function') return { status: 'error' }
	const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? Math.floor(maxBytes) : 0
	if (limit === 0) return { status: 'binary' }
	const timeout = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(ATTACHMENT_READ_TIMEOUT_MS) : undefined
	const combined = combineSignals(timeout, signal)
	try {
		const chunks = []
		let total = 0
		let truncated = Number.isFinite(ref?.bytes) && ref.bytes > limit
		for await (const chunk of attachments.readFileStream(ref, combined)) {
			if (combined?.aborted) throw combined.reason ?? new Error('attachment read aborted')
			const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
			const remaining = limit - total
			if (remaining <= 0) {
				if (buffer.byteLength > 0) truncated = true
				break
			}
			if (buffer.byteLength > remaining) truncated = true
			const piece = buffer.byteLength > remaining ? buffer.subarray(0, remaining) : buffer
			if (piece.byteLength > 0) {
				chunks.push(piece)
				total += piece.byteLength
			}
			if (total >= limit && truncated) break
		}
		const merged = Buffer.concat(chunks, total)
		if (isProbablyBinary(merged)) return { status: 'binary' }
		return { status: 'ok', text: merged.toString('utf8'), truncated }
	} catch (error) {
		if (signal?.aborted === true) throw error
		if (timeout?.aborted === true || error?.name === 'TimeoutError') {
			const timeoutError = error instanceof Error ? error : new Error(String(error))
			timeoutError.__cgAttachmentTimeout = true
			throw timeoutError
		}
		if (combined?.aborted || error?.name === 'AbortError') throw error
		logDebug(ctx, `content-guard: cannot read attachment "${ref.name}": ${errorMessage(error)}`)
		return { status: 'error' }
	}
}

function countSummary(findings) {
	const counts = new Map()
	for (const finding of findings) {
		const key = finding.category ?? finding.ruleId
		counts.set(key, (counts.get(key) ?? 0) + 1)
	}
	return [...counts].map(([key, count]) => `${key}×${count}`).join(', ')
}

function touch(map, key) {
	if (!map.has(key)) return
	const value = map.get(key)
	map.delete(key)
	map.set(key, value)
}

function trimMap(map, limit) {
	while (map.size > limit) {
		const oldest = map.keys().next()
		if (oldest.done === true) return
		map.delete(oldest.value)
	}
}

function errorMessage(error) {
	return error instanceof Error ? error.message : String(error)
}

function logDebug(ctx, message) {
	try {
		ctx.logger?.debug?.(message)
	} catch {

	}
}

function logInfo(ctx, message) {
	try {
		ctx.logger?.info?.(message)
	} catch {

	}
}

function logWarn(ctx, message) {
	try {
		ctx.logger?.warn?.(message)
	} catch {

	}
}
