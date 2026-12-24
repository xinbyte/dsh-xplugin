import {
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	renameSync,
	statSync,
	symlinkSync,
	unlinkSync,
} from 'node:fs'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const SSH_AGENTC_REQUEST_IDENTITIES = 11
const SSH_AGENT_IDENTITIES_ANSWER = 12
const IDENTITIES_REQUEST_FRAME = Buffer.from([0, 0, 0, 1, SSH_AGENTC_REQUEST_IDENTITIES])
const DEFAULT_PROBE_TIMEOUT_MS = 400
const DEFAULT_TTL_MS = 5000

function currentUid() {
	return typeof process.getuid === 'function' ? process.getuid() : null
}

function isOwnedSocket(sockPath, uid = currentUid()) {
	try {
		const stats = statSync(sockPath)
		if (!stats.isSocket()) return false
		if (uid !== null && stats.uid !== uid) return false
		return true
	} catch {
		return false
	}
}

/**
 * 通过 OpenSSH ssh-agent 协议直接探活 Unix Socket：
 * 发送 5 字节 SSH_AGENTC_REQUEST_IDENTITIES，只读取响应头 9 字节提取 nkeys，
 * 立即销毁连接，绝不读取/保存/打印任何公钥或指纹数据，也不创建子进程。
 */
export function probeSshAgentSocket(sockPath, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, uid = currentUid() } = {}) {
	if (typeof sockPath !== 'string' || sockPath.length === 0) {
		return Promise.resolve({ ok: false, reason: 'empty-path' })
	}
	if (!isOwnedSocket(sockPath, uid)) {
		return Promise.resolve({ ok: false, reason: 'not-owned-socket' })
	}
	return new Promise((resolve) => {
		let settled = false
		let header = Buffer.alloc(0)
		const finish = (result) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			socket.destroy()
			resolve(result)
		}
		const socket = net.createConnection({ path: sockPath })
		socket.unref?.()
		const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), Math.max(50, timeoutMs))
		timer.unref?.()

		socket.on('error', () => finish({ ok: false, reason: 'connect-error' }))
		socket.on('connect', () => {
			try {
				socket.write(IDENTITIES_REQUEST_FRAME)
			} catch {
				finish({ ok: false, reason: 'write-error' })
			}
		})
		socket.on('data', (chunk) => {
			const remaining = 9 - header.length
			if (remaining > 0) {
				header = Buffer.concat([header, chunk.subarray(0, remaining)])
			}
			if (header.length < 9) return
			const msgLen = header.readUInt32BE(0)
			const msgType = header.readUInt8(4)
			const keyCount = header.readUInt32BE(5)
			if (msgType !== SSH_AGENT_IDENTITIES_ANSWER || msgLen < 5) {
				finish({ ok: false, reason: 'unexpected-response' })
				return
			}
			finish({ ok: true, keyCount })
		})
		socket.on('end', () => finish({ ok: false, reason: 'eof' }))
	})
}

function safeReaddir(dirPath) {
	try {
		return readdirSync(dirPath)
	} catch {
		return []
	}
}

function parseProcAgentSocket(procDir, pid, tmpRoots) {
	try {
		const cmdline = readFileSync(join(procDir, 'cmdline'), 'utf8')
		const args = cmdline.split('\0').filter((item) => item.length > 0)
		for (let i = 1; i < args.length; i += 1) {
			if (args[i] === '-a' && i + 1 < args.length) return args[i + 1]
			if (args[i].startsWith('-a') && args[i].length > 2) return args[i].slice(2)
		}
	} catch {
		// fall back to default path search
	}
	for (const root of tmpRoots) {
		for (const entry of safeReaddir(root)) {
			if (!entry.startsWith('ssh-')) continue
			const candidate = join(root, entry, `agent.${pid}`)
			if (isOwnedSocket(candidate)) return candidate
		}
	}
	return null
}

/**
 * 跨平台发现候选 ssh-agent socket（Linux + macOS），按优先级去重并排除自身固定软链。
 */
export function discoverCandidateSockets({
	env = process.env,
	home = homedir(),
	platform = process.platform,
	tmpDir = tmpdir(),
	excludePath = '',
	uid = currentUid(),
} = {}) {
	const seen = new Set()
	const candidates = []
	const push = (value) => {
		if (typeof value !== 'string' || value.length === 0) return
		if (excludePath && value === excludePath) return
		if (seen.has(value)) return
		if (!isOwnedSocket(value, uid)) return
		seen.add(value)
		candidates.push(value)
	}

	// 0) 当前会话已存在的 SSH_AUTH_SOCK 优先级最高
	push(env?.SSH_AUTH_SOCK)

	const tmpRoots = [...new Set([env?.TMPDIR, tmpDir, '/tmp'].filter((item) => typeof item === 'string' && item.length > 0))]

	// 1) Linux: 扫描 /proc/<pid>/comm === 'ssh-agent'
	if (platform === 'linux') {
		for (const entry of safeReaddir('/proc')) {
			if (!/^[0-9]+$/.test(entry)) continue
			const procDir = join('/proc', entry)
			let comm = ''
			try {
				comm = readFileSync(join(procDir, 'comm'), 'utf8').trim()
			} catch {
				continue
			}
			if (comm !== 'ssh-agent') continue
			const sock = parseProcAgentSocket(procDir, entry, tmpRoots)
			push(sock)
		}
	}

	// 2) macOS: launchd 托管的 Listeners socket
	if (platform === 'darwin') {
		for (const entry of safeReaddir('/private/tmp')) {
			if (!entry.startsWith('com.apple.launchd.')) continue
			push(join('/private/tmp', entry, 'Listeners'))
		}
	}

	// 3) 常见固定目录兜底
	if (typeof env?.XDG_RUNTIME_DIR === 'string' && env.XDG_RUNTIME_DIR.length > 0) {
		push(join(env.XDG_RUNTIME_DIR, 'ssh-agent.socket'))
		push(join(env.XDG_RUNTIME_DIR, 'openssh_agent'))
	}
	if (typeof home === 'string' && home.length > 0) {
		const agentDir = join(home, '.ssh', 'agent')
		for (const entry of safeReaddir(agentDir)) {
			if (entry.startsWith('s.')) push(join(agentDir, entry))
		}
	}
	for (const root of tmpRoots) {
		for (const entry of safeReaddir(root)) {
			if (!entry.startsWith('ssh-')) continue
			const sub = join(root, entry)
			for (const sockName of safeReaddir(sub)) {
				if (sockName.startsWith('agent.')) push(join(sub, sockName))
			}
		}
	}
	return candidates
}

/**
 * 返回插件维护的固定软链路径（绝不写入 ~/.ssh/，也不修改 process.env）。
 * 优先使用当前用户拥有的 XDG_RUNTIME_DIR，否则回退到 0700 私有 tmp 目录。
 */
export function defaultAgentLinkPath({
	env = process.env,
	uid = currentUid(),
	tmpDir = tmpdir(),
} = {}) {
	const xdg = typeof env?.XDG_RUNTIME_DIR === 'string' ? env.XDG_RUNTIME_DIR.trim() : ''
	if (xdg.length > 0) {
		try {
			const stats = statSync(xdg)
			if (stats.isDirectory() && (uid === null || stats.uid === uid)) {
				return join(xdg, 'dsh-ssh-agent.sock')
			}
		} catch {
			// fall back to private tmpdir
		}
	}
	const ownerTag = uid !== null ? String(uid) : 'user'
	return join(tmpDir, `dsh-ssh-agent-${ownerTag}`, 'agent.sock')
}

/**
 * 使用「临时软链 + rename」原子更新固定路径软链，确保 OpenSSH 并发连接永不遇到悬空窗口。
 */
export function updateAgentSymlinkAtomic(targetPath, linkPath) {
	const dir = dirname(linkPath)
	mkdirSync(dir, { recursive: true, mode: 0o700 })
	try {
		const existing = lstatSync(linkPath)
		if (existing.isSymbolicLink() && readlinkSync(linkPath) === targetPath) {
			return false
		}
	} catch {
		// link does not exist yet
	}
	const tempPath = `${linkPath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`
	try {
		symlinkSync(targetPath, tempPath)
		renameSync(tempPath, linkPath)
		return true
	} catch (error) {
		try {
			unlinkSync(tempPath)
		} catch {
			// ignore cleanup failure
		}
		throw error
	}
}

export function createAgentLinkManager({
	linkPath = defaultAgentLinkPath(),
	ttlMs = DEFAULT_TTL_MS,
	discover = (exclude) => discoverCandidateSockets({ excludePath: exclude }),
	probe = probeSshAgentSocket,
	updateLink = updateAgentSymlinkAtomic,
} = {}) {
	let disposed = false
	let inflight = null
	let snapshot = {
		linkPath,
		target: null,
		keyCount: 0,
		status: 'unknown',
		updatedAt: 0,
	}

	const refresh = async () => {
		if (disposed) return snapshot
		if (inflight !== null) return inflight
		inflight = (async () => {
			let candidates = []
			try {
				candidates = discover(linkPath) ?? []
			} catch {
				candidates = []
			}
			let chosen = null
			let idle = null
			for (const candidate of candidates) {
				if (disposed) return snapshot
				const result = await probe(candidate)
				if (!result?.ok) continue
				if (result.keyCount > 0) {
					chosen = { path: candidate, keyCount: result.keyCount }
					break
				}
				if (idle === null) idle = { path: candidate, keyCount: 0 }
			}
			if (disposed) return snapshot
			const next = chosen ?? idle
			if (next !== null) {
				try {
					updateLink(next.path, linkPath)
				} catch {
					// keep state accurate even if filesystem link update fails
				}
				snapshot = {
					linkPath,
					target: next.path,
					keyCount: next.keyCount,
					status: chosen !== null ? 'ready' : 'idle',
					updatedAt: Date.now(),
				}
			} else {
				snapshot = {
					linkPath,
					target: null,
					keyCount: 0,
					status: 'missing',
					updatedAt: Date.now(),
				}
			}
			return snapshot
		})().finally(() => {
			inflight = null
		})
		return inflight
	}

	const getSnapshot = () => {
		if (!disposed) {
			const stale = snapshot.updatedAt === 0 || Date.now() - snapshot.updatedAt > ttlMs
			const targetDead = snapshot.target !== null && !isOwnedSocket(snapshot.target)
			if ((stale || targetDead) && inflight === null) {
				refresh().catch(() => {})
			}
		}
		return snapshot
	}

	const dispose = () => {
		disposed = true
	}

	return { linkPath, getSnapshot, refresh, dispose }
}
