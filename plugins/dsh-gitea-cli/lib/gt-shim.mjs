import { spawn } from 'node:child_process'
import {
	chmodSync,
	closeSync,
	lstatSync,
	mkdirSync,
	openSync,
	readFileSync,
	readdirSync,
	unlinkSync,
	writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { fileURLToPath } from 'node:url'

const LIB_DIR = dirname(fileURLToPath(import.meta.url))
const PACKAGE_DIR = resolve(LIB_DIR, '..')
const DEFAULT_REAL_BIN = resolve(PACKAGE_DIR, 'bin', 'gt')
const REAL_BIN = process.env.DSH_GT_REAL_BIN || DEFAULT_REAL_BIN

const CLI_META_PATH = resolve(LIB_DIR, 'gt-cli-meta.json')

const FALSY_BOOL_VALUES = new Set(['0', 'f', 'F', 'false', 'FALSE', 'False'])
const ALWAYS_INTERACTIVE_LONG_FLAGS = new Set(['--editor', '--web', '--interactive', '--select'])
const FALLBACK_VALUE_E_COMMANDS = new Set(['run list', 'pr diff', 'commit diff'])
const FALLBACK_NON_WEB_W_COMMANDS = new Set(['browse', 'repo deploy-key add'])

const FALLBACK_CLI_META = {
	globalFlags: {
		v: ['-R', '--csv', '--cwd', '--host', '--jq', '--json', '-q', '--remote', '--repo', '--sudo', '--template', '--user'],
		b: ['--debug', '-h', '--help', '--interactive', '--no-input', '--version', '-y', '--yes'],
		i: ['--interactive'],
	},
	aliases: {
		'repo rm': 'repo delete',
		'release rm': 'release delete',
		'run ls': 'run list',
		'pr new': 'pr create',
		'issue ls': 'issue list',
		'pr ls': 'pr list',
	},
	commands: {
		auth: {},
		'auth token': {},
		browse: {},
		commit: {},
		'commit diff': {},
		repo: {},
		'repo delete': {},
		'repo deploy-key': {},
		'repo deploy-key add': {},
		release: {},
		'release delete': {},
		run: {},
		'run list': {},
		'run logs': {},
		pr: {},
		'pr create': {},
		'pr diff': {},
		'pr list': {},
		'pr view': {},
		issue: {},
		'issue list': {},
		'issue view': {},
		api: {},
	},
}

function loadCliMeta() {
	try {
		const raw = JSON.parse(readFileSync(CLI_META_PATH, 'utf8'))
		if (
			raw &&
			raw.schemaVersion === 1 &&
			raw.globalFlags &&
			raw.aliases &&
			raw.commands &&
			typeof raw.commands === 'object'
		) {
			return { meta: raw, fromFile: true }
		}
	} catch {
		// Fallback for unbuilt source checkouts
	}
	return { meta: FALLBACK_CLI_META, fromFile: false }
}

const LOADED_CLI_META = loadCliMeta()
const CLI_META = LOADED_CLI_META.meta
const CLI_META_FROM_FILE = LOADED_CLI_META.fromFile
const GLOBAL_VALUE_FLAGS = new Set(CLI_META.globalFlags.v ?? [])
const GLOBAL_BOOL_FLAGS = new Set(CLI_META.globalFlags.b ?? [])
const GLOBAL_INTERACTIVE_FLAGS = new Set(CLI_META.globalFlags.i ?? [])

function classifyFlag(flag, canonicalCmd, isKnownCommand) {
	if (isKnownCommand && Object.hasOwn(CLI_META.commands, canonicalCmd)) {
		const cmdEntry = CLI_META.commands[canonicalCmd]
		if (cmdEntry.v?.includes(flag)) return { kind: 'value', interactive: false }
		if (cmdEntry.b?.includes(flag)) {
			return { kind: 'bool', interactive: Boolean(cmdEntry.i?.includes(flag)) }
		}
	}
	if (GLOBAL_VALUE_FLAGS.has(flag)) return { kind: 'value', interactive: false }
	if (GLOBAL_BOOL_FLAGS.has(flag)) {
		return { kind: 'bool', interactive: GLOBAL_INTERACTIVE_FLAGS.has(flag) }
	}
	if (flag.startsWith('--') && ALWAYS_INTERACTIVE_LONG_FLAGS.has(flag)) {
		return { kind: 'bool', interactive: true }
	}
	if (!CLI_META_FROM_FILE) {
		if (flag === '-e') {
			return FALLBACK_VALUE_E_COMMANDS.has(canonicalCmd)
				? { kind: 'value', interactive: false }
				: { kind: 'bool', interactive: true }
		}
		if (flag === '-w') {
			if (canonicalCmd === 'run list') return { kind: 'value', interactive: false }
			return { kind: 'bool', interactive: !FALLBACK_NON_WEB_W_COMMANDS.has(canonicalCmd) }
		}
	}
	return { kind: 'unknown', interactive: false }
}

const OFFLOAD_COMMANDS = new Set([
	'run logs',
	'pr diff',
	'api',
	'issue view',
	'pr view',
])

const DEFAULT_MAX_TEXT_BYTES = 32 * 1024
const DEFAULT_MAX_JSON_BYTES = 256 * 1024
const HEAD_LINES = 40
const TAIL_LINES = 80
const MAX_PREVIEW_LINE_CHARS = 1024
const SPOOL_MAX_AGE_MS = 24 * 60 * 60 * 1000
const SPOOL_MAX_FILES = 32
const SPOOL_MAX_TOTAL_BYTES = 16 * 1024 * 1024

function extractPolicyInfo(rawArgs) {
	let canonicalCmd = ''
	let subcommandResolved = false
	let isKnownCommand = true
	const forwardedArgs = []
	let rawFull = false
	let hasJsonOrJq = false
	let hasInteractiveFlag = false

	for (let i = 0; i < rawArgs.length; i += 1) {
		const arg = rawArgs[i]
		if (arg === '--') {
			forwardedArgs.push(...rawArgs.slice(i))
			break
		}
		if (arg === '--raw-full') {
			rawFull = true
			continue
		}
		if (arg.startsWith('-') && arg !== '-') {
			if (arg.startsWith('--')) {
				const eqIdx = arg.indexOf('=')
				const hasEq = eqIdx >= 0
				const flagName = hasEq ? arg.slice(0, eqIdx) : arg
				const eqVal = hasEq ? arg.slice(eqIdx + 1) : ''

				if (flagName === '--json' || flagName === '--jq') {
					hasJsonOrJq = true
				}
				const cls = classifyFlag(flagName, canonicalCmd, isKnownCommand)
				if (cls.kind === 'value') {
					forwardedArgs.push(arg)
					if (!hasEq && i + 1 < rawArgs.length) {
						i += 1
						forwardedArgs.push(rawArgs[i])
					}
				} else {
					if (cls.interactive && (!hasEq || !FALSY_BOOL_VALUES.has(eqVal))) {
						hasInteractiveFlag = true
					}
					forwardedArgs.push(arg)
				}
				continue
			}

			if (/^-[A-Za-z0-9]/.test(arg)) {
				const body = arg.slice(1)
				let consumeNext = false
				for (let idx = 0; idx < body.length; idx += 1) {
					const ch = body[idx]
					if (ch === '=') break
					const shortFlag = `-${ch}`
					if (shortFlag === '-q') {
						hasJsonOrJq = true
					}
					const cls = classifyFlag(shortFlag, canonicalCmd, isKnownCommand)
					if (cls.kind === 'value') {
						if (idx === body.length - 1) consumeNext = true
						break
					}
					if (cls.kind === 'bool') {
						if (body[idx + 1] === '=') {
							const eqVal = body.slice(idx + 2)
							if (cls.interactive && !FALSY_BOOL_VALUES.has(eqVal)) {
								hasInteractiveFlag = true
							}
							break
						}
						if (cls.interactive) {
							hasInteractiveFlag = true
						}
					} else {
						// 未知/扩展短参数：停止向内联值中扫描，避免误判
						break
					}
				}
				forwardedArgs.push(arg)
				if (consumeNext && i + 1 < rawArgs.length) {
					i += 1
					forwardedArgs.push(rawArgs[i])
				}
				continue
			}

			// 其它 `-...`（如负数参数）按位置参数透传
			forwardedArgs.push(arg)
			continue
		}

		forwardedArgs.push(arg)
		if (!subcommandResolved) {
			const candidate = canonicalCmd ? `${canonicalCmd} ${arg}` : arg
			const resolved = Object.hasOwn(CLI_META.aliases, candidate)
				? CLI_META.aliases[candidate]
				: candidate
			if (Object.hasOwn(CLI_META.commands, resolved)) {
				canonicalCmd = resolved
			} else {
				subcommandResolved = true
				if (canonicalCmd === '') isKnownCommand = false
			}
		}
	}

	return { canonicalCmd, forwardedArgs, rawFull, hasJsonOrJq, hasInteractiveFlag }
}

function parseMaxBytes(envVal, fallback) {
	if (envVal === undefined || envVal === '') return fallback
	const parsed = Number.parseInt(envVal, 10)
	if (!Number.isFinite(parsed) || parsed < 0) return fallback
	return parsed
}

function ensureSpoolDir() {
	const uid = typeof process.getuid === 'function' ? process.getuid() : null
	const ownerTag = uid !== null ? String(uid) : 'user'
	const dir = join(tmpdir(), `dsh-gt-spool-${ownerTag}`)
	mkdirSync(dir, { recursive: true, mode: 0o700 })
	let st = lstatSync(dir)
	if (!st.isDirectory() || st.isSymbolicLink()) {
		throw new Error(`dsh-gitea-cli shim: spool 目录非法（${dir}）`)
	}
	if (uid !== null && st.uid !== uid) {
		throw new Error(`dsh-gitea-cli shim: spool 目录属主不匹配（${dir}）`)
	}
	if ((st.mode & 0o077) !== 0) {
		chmodSync(dir, 0o700)
		st = lstatSync(dir)
		if ((st.mode & 0o077) !== 0) {
			throw new Error(`dsh-gitea-cli shim: 无法将 spool 目录权限收紧为 0700（${dir}）`)
		}
	}
	return dir
}

function pruneSpoolDir(dir) {
	try {
		const now = Date.now()
		const entries = []
		let totalBytes = 0
		for (const name of readdirSync(dir)) {
			if (!name.startsWith('dsh-gt-output-') || !name.endsWith('.log')) continue
			const full = join(dir, name)
			try {
				const st = lstatSync(full)
				if (!st.isFile() || st.isSymbolicLink()) continue
				if (now - st.mtimeMs > SPOOL_MAX_AGE_MS) {
					unlinkSync(full)
					continue
				}
				entries.push({ full, mtimeMs: st.mtimeMs, size: st.size })
				totalBytes += st.size
			} catch {
				// ignore transient file races
			}
		}
		entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
		let remainingCount = entries.length
		for (const entry of entries) {
			if (remainingCount < SPOOL_MAX_FILES && totalBytes < SPOOL_MAX_TOTAL_BYTES) break
			try {
				unlinkSync(entry.full)
				remainingCount -= 1
				totalBytes -= entry.size
			} catch {
				// ignore cleanup errors
			}
		}
	} catch {
		// best-effort pruning only
	}
}

function openSpoolFile() {
	const dir = ensureSpoolDir()
	pruneSpoolDir(dir)
	const fileName = `dsh-gt-output-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.log`
	const filePath = join(dir, fileName)
	const fd = openSync(filePath, 'wx', 0o600)
	return { filePath, fd }
}

function clipPreviewLine(line) {
	if (line.length <= MAX_PREVIEW_LINE_CHARS) return line
	const headLen = Math.floor(MAX_PREVIEW_LINE_CHARS * 0.65)
	const tailLen = Math.max(0, MAX_PREVIEW_LINE_CHARS - headLen)
	const omittedChars = line.length - headLen - tailLen
	return `${line.slice(0, headLen)} …[单行过长，已省略 ${omittedChars} 字符]… ${line.slice(line.length - tailLen)}`
}

function createLinePreviewTracker() {
	const decoder = new StringDecoder('utf8')
	const headLimit = Math.floor(MAX_PREVIEW_LINE_CHARS * 0.65)
	const tailLimit = Math.max(0, MAX_PREVIEW_LINE_CHARS - headLimit)
	const headLines = []
	const tailLines = []
	let totalLines = 0
	let clippedLineCount = 0
	let curHead = ''
	let curTail = ''
	let curLen = 0
	let pendingCr = false

	const appendPiece = (piece) => {
		if (piece.length === 0) return
		curLen += piece.length
		if (curHead.length < headLimit) {
			const need = headLimit - curHead.length
			curHead += piece.slice(0, need)
		}
		if (tailLimit > 0) {
			const combined = curTail + piece
			curTail = combined.length > tailLimit ? combined.slice(-tailLimit) : combined
		}
	}

	const flushLine = () => {
		let display
		if (curLen <= MAX_PREVIEW_LINE_CHARS) {
			// 短行：curHead 最多 headLimit，若超过 headLimit 则直接由 curHead + 剩余尾部拼回完整内容
			if (curLen <= headLimit) {
				display = curHead
			} else {
				const tailNeeded = curLen - curHead.length
				display = curHead + curTail.slice(-tailNeeded)
			}
		} else {
			clippedLineCount += 1
			const omittedChars = curLen - curHead.length - curTail.length
			display = `${curHead} …[单行过长，已省略 ${omittedChars} 字符]… ${curTail}`
		}
		totalLines += 1
		if (headLines.length < HEAD_LINES) headLines.push(display)
		tailLines.push(display)
		if (tailLines.length > TAIL_LINES) tailLines.shift()
		curHead = ''
		curTail = ''
		curLen = 0
	}

	const pushLineDirect = (line) => {
		totalLines += 1
		const display = line.length > MAX_PREVIEW_LINE_CHARS ? (clippedLineCount += 1, clipPreviewLine(line)) : line
		if (headLines.length < HEAD_LINES) headLines.push(display)
		tailLines.push(display)
		if (tailLines.length > TAIL_LINES) tailLines.shift()
	}

	const feedText = (text) => {
		if (text.length === 0) return
		let chunk = text
		if (pendingCr) {
			pendingCr = false
			if (chunk[0] === '\n') {
				flushLine()
				chunk = chunk.slice(1)
			} else {
				appendPiece('\r')
			}
		}
		if (chunk.length === 0) return
		const endsWithCr = chunk[chunk.length - 1] === '\r'
		if (endsWithCr) {
			pendingCr = true
			chunk = chunk.slice(0, -1)
		}
		const parts = chunk.split(/\r?\n/)
		if (parts.length === 1) {
			appendPiece(parts[0])
			return
		}
		appendPiece(parts[0])
		flushLine()
		for (let i = 1; i < parts.length - 1; i += 1) {
			pushLineDirect(parts[i])
		}
		appendPiece(parts[parts.length - 1])
	}

	return {
		pushBuffer(buf) {
			feedText(decoder.write(buf))
		},
		finalize() {
			feedText(decoder.end())
			if (pendingCr) {
				pendingCr = false
				appendPiece('\r')
			}
			if (curLen > 0) {
				flushLine()
			}
			const omittedLines = Math.max(0, totalLines - HEAD_LINES - TAIL_LINES)
			const nonOverlappingTail =
				totalLines <= HEAD_LINES
					? []
					: totalLines <= HEAD_LINES + TAIL_LINES
						? tailLines.slice(tailLines.length - (totalLines - HEAD_LINES))
						: tailLines
			return { headLines, tailLines: nonOverlappingTail, totalLines, omittedLines, clippedLineCount }
		},
	}
}

function formatPreviewOutput({ headLines, tailLines, omittedLines }, bannerLine) {
	if (omittedLines > 0) {
		return [headLines.join('\n'), '', bannerLine, '', tailLines.join('\n'), ''].join('\n')
	}
	const combined = tailLines.length > 0 ? [...headLines, ...tailLines] : headLines
	return [combined.join('\n'), '', bannerLine, ''].join('\n')
}

function main() {
	const info = extractPolicyInfo(process.argv.slice(2))

	// 1) 硬禁明文凭据导出
	if (info.canonicalCmd === 'auth token') {
		process.stderr.write(
			'dsh-gitea-cli shim: 已阻止 `gt auth token`（禁止向模型或 stdout 导出明文凭据）。如需检查登录状态请使用 `gt auth status --no-input --json host,user,credential_available,verified`。\n',
		)
		process.exit(4)
	}

	// 2) 阻止交互式编辑器 / 浏览器弹窗 / TUI 选择器卡死
	if (info.hasInteractiveFlag && process.env.DSH_GT_ALLOW_INTERACTIVE !== '1') {
		process.stderr.write(
			'dsh-gitea-cli shim: 已阻止 `-e` / `--editor` / `-w` / `--web` / `--interactive` / `--select` 交互参数。请改用非交互参数（如 `--body-file -` 与 `--no-input`）；如确需放行请显式设置 `DSH_GT_ALLOW_INTERACTIVE=1`。\n',
		)
		process.exit(2)
	}

	// 3) 仅拦截不可逆删除（读/评/建 PR/查 CI 全部无感直通）
	if ((info.canonicalCmd === 'repo delete' || info.canonicalCmd === 'release delete') && process.env.DSH_GT_ALLOW_DELETE !== '1') {
		process.stderr.write(
			`dsh-gitea-cli shim: 已拦截不可逆删除操作 \`gt ${info.canonicalCmd}\`。请在用户明确确认后设置 \`DSH_GT_ALLOW_DELETE=1\` 再执行。\n`,
		)
		process.exit(2)
	}

	const env = { ...process.env, GITEA_CLI_NO_UPDATE_NOTIFIER: '1' }
	const shouldConsiderOffload =
		!process.stdout.isTTY &&
		!info.rawFull &&
		OFFLOAD_COMMANDS.has(info.canonicalCmd)

	const maxBytes = info.hasJsonOrJq
		? parseMaxBytes(process.env.DSH_GT_MAX_JSON_BYTES, DEFAULT_MAX_JSON_BYTES)
		: parseMaxBytes(process.env.DSH_GT_MAX_OUTPUT_BYTES, DEFAULT_MAX_TEXT_BYTES)

	if (!shouldConsiderOffload || maxBytes === 0) {
		const child = spawn(REAL_BIN, info.forwardedArgs, { stdio: 'inherit', env })
		child.on('error', (error) => {
			process.stderr.write(`dsh-gitea-cli shim: 无法启动 ${REAL_BIN}: ${error.message}\n`)
			process.exit(1)
		})
		child.on('exit', (code, signal) => {
			if (signal) process.kill(process.pid, signal)
			process.exit(code ?? 1)
		})
		return
	}

	const child = spawn(REAL_BIN, info.forwardedArgs, { stdio: ['inherit', 'pipe', 'inherit'], env })
	let chunks = []
	let totalBytes = 0
	let spool = null
	let preview = info.hasJsonOrJq ? null : createLinePreviewTracker()
	let spoolError = null
	let boundedFallback = false

	const switchToBoundedFallback = () => {
		boundedFallback = true
		if (!info.hasJsonOrJq && preview === null) preview = createLinePreviewTracker()
		if (!info.hasJsonOrJq) {
			for (const prev of chunks) preview.pushBuffer(prev)
		}
		chunks = []
	}

	const abortSpoolToFallback = (error, pendingChunk = null) => {
		if (spoolError === null) spoolError = error
		if (spool !== null) {
			const failedPath = spool.filePath
			try {
				closeSync(spool.fd)
			} catch {
				// ignore close error
			}
			try {
				unlinkSync(failedPath)
			} catch {
				// best-effort cleanup of incomplete spool file
			}
			spool = null
		}
		if (!boundedFallback) {
			switchToBoundedFallback()
		}
		if (pendingChunk !== null && !info.hasJsonOrJq) {
			preview?.pushBuffer(pendingChunk)
		}
	}

	const ensureStreaming = () => {
		if (spool !== null || spoolError !== null) return
		try {
			spool = openSpoolFile()
			for (const prev of chunks) {
				writeSync(spool.fd, prev)
			}
			if (!info.hasJsonOrJq) {
				for (const prev of chunks) preview?.pushBuffer(prev)
			}
			chunks = []
		} catch (error) {
			// 落盘失败时清理残缺文件并切换为有界首尾预览，避免继续无限缓冲或误报“完整保存”。
			abortSpoolToFallback(error)
		}
	}

	child.stdout.on('data', (chunk) => {
		totalBytes += chunk.byteLength
		if (spool !== null) {
			try {
				writeSync(spool.fd, chunk)
				preview?.pushBuffer(chunk)
			} catch (error) {
				abortSpoolToFallback(error, chunk)
			}
			return
		}
		if (boundedFallback) {
			if (!info.hasJsonOrJq) preview?.pushBuffer(chunk)
			return
		}
		chunks.push(chunk)
		if (totalBytes > maxBytes && spoolError === null) {
			ensureStreaming()
		}
	})
	child.on('error', (error) => {
		if (spool !== null) {
			try {
				closeSync(spool.fd)
			} catch {
				// ignore
			}
		}
		process.stderr.write(`dsh-gitea-cli shim: 无法启动 ${REAL_BIN}: ${error.message}\n`)
		process.exit(1)
	})
	child.on('close', (code, signal) => {
		const finish = (output) => {
			process.stdout.write(output, () => {
				if (signal) process.kill(process.pid, signal)
				process.exit(code ?? 0)
			})
		}

		if (spool === null) {
			if (boundedFallback) {
				if (info.hasJsonOrJq) {
					process.stderr.write(`dsh-gitea-cli shim: 落盘失败（${spoolError.message}），已省略超限 JSON 避免破坏结构。\n`)
					finish(
						`[dsh-gitea-cli] JSON 输出共 ${totalBytes} 字节（超过上限 ${maxBytes} 字节），但落盘失败（${spoolError.message}）；为避免输出截断损坏的 JSON，已省略残缺内容。请设置 TMPDIR 指向可用磁盘、缩小 --json 字段范围或加 --raw-full。\n`,
					)
					return
				}
				const summary = preview.finalize()
				process.stderr.write(`dsh-gitea-cli shim: 落盘失败（${spoolError.message}），已降级为有界首尾预览。\n`)
				const detail =
					summary.omittedLines > 0
						? `已截断 ${summary.omittedLines} 行`
						: summary.clippedLineCount > 0
							? `已缩略 ${summary.clippedLineCount} 条超长行`
							: '输出超过字节上限'
				const banner = `... [dsh-gitea-cli] 落盘失败且输出超限，${detail}（总计 ${summary.totalLines} 行 / ${totalBytes} 字节）；可设置 TMPDIR 指向更大磁盘或加 --raw-full ...`
				finish(formatPreviewOutput(summary, banner))
				return
			}
			finish(Buffer.concat(chunks, totalBytes))
			return
		}

		try {
			closeSync(spool.fd)
		} catch {
			// ignore close errors
		}
		const savedPath = spool.filePath

		if (info.hasJsonOrJq) {
			// 绝不从中间截断 JSON/jq 输出导致解析损坏
			finish(
				[
					`[dsh-gitea-cli] JSON 输出共 ${totalBytes} 字节（超过上限 ${maxBytes} 字节），为避免截断破坏 JSON 结构，完整结果已保存至：`,
					savedPath,
					`请使用 jq / python / --raw-full 读取或缩小 --json 字段范围。`,
					'',
				].join('\n'),
			)
			return
		}

		const summary = preview.finalize()
		const detail =
			summary.omittedLines > 0
				? `已截断 ${summary.omittedLines} 行`
				: summary.clippedLineCount > 0
					? `已截断超长行 ${summary.clippedLineCount} 行`
					: '已截断 0 行'
		const banner = `... [dsh-gitea-cli] ${detail}（总计 ${summary.totalLines} 行 / ${totalBytes} 字节），完整输出已保存至（0600）：${savedPath}（如需完整 stdout 可加 --raw-full） ...`
		finish(formatPreviewOutput(summary, banner))
	})
}

main()
