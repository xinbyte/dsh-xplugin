import {
	chmodSync,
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
import { basename, dirname, join } from 'node:path'

const SSH_AGENTC_REQUEST_IDENTITIES = 11
const SSH_AGENT_IDENTITIES_ANSWER = 12
const IDENTITIES_REQUEST_FRAME = Buffer.from([0, 0, 0, 1, SSH_AGENTC_REQUEST_IDENTITIES])
const DEFAULT_PROBE_TIMEOUT_MS = 400
const DEFAULT_TTL_MS = 5000
const GPG_AGENT_SSH_SOCKET = 'S.gpg-agent.ssh'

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
 * 根据 socket 路径判断提供 OpenSSH agent 协议的服务类型。
 * gpg-agent 启用 enable-ssh-support 后暴露的 SSH socket 与 ssh-agent 协议兼容。
 */
export function classifyAgentSocket(sockPath) {
	if (typeof sockPath !== 'string' || sockPath.length === 0) return null
	return basename(sockPath) === GPG_AGENT_SSH_SOCKET ? 'gpg-agent' : 'ssh-agent'
}

/**
 * 通过 OpenSSH ssh-agent 协议直接探活 Unix Socket：
 * 发送 5 字节 SSH_AGENTC_REQUEST_IDENTITIES，只读取响应头 9 字节提取 nkeys，
 * 立即销毁连接，绝不读取/保存/打印任何公钥或指纹数据，也不创建子进程。
 */
export function probeSshAgentSocket(sockPath, { timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, uid = currentUid(), unref = false } = {}) {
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
		const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), Math.max(50, timeoutMs))
		if (unref) {
			socket.unref?.()
			timer.unref?.()
		}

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

function parseProcAgentSocket(procDir, pid, tmpRoots, uid = currentUid()) {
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
			if (isOwnedSocket(candidate, uid)) return candidate
		}
	}
	return null
}

function parseProcGpgAgentSockets(procDir) {
	const homedirs = []
	const addHomedir = (dir) => {
		if (typeof dir !== 'string' || dir.length === 0) return
		if (!homedirs.includes(dir)) homedirs.push(dir)
	}
	try {
		const cmdline = readFileSync(join(procDir, 'cmdline'), 'utf8')
		const args = cmdline.split('\0').filter((item) => item.length > 0)
		for (let i = 1; i < args.length; i += 1) {
			if (args[i] === '--homedir' && i + 1 < args.length) {
				addHomedir(args[i + 1])
				i += 1
			} else if (args[i].startsWith('--homedir=')) {
				addHomedir(args[i].slice('--homedir='.length))
			}
		}
	} catch {
		// fall back to known standard locations
	}
	try {
		const environ = readFileSync(join(procDir, 'environ'), 'utf8')
		for (const pair of environ.split('\0')) {
			if (pair.startsWith('GNUPGHOME=')) {
				addHomedir(pair.slice('GNUPGHOME='.length))
				break
			}
		}
	} catch {
		// /proc/<pid>/environ may be unreadable
	}
	return homedirs.map((dir) => join(dir, GPG_AGENT_SSH_SOCKET))
}

function gpgAgentCandidateSockets({ env, home, uid }) {
	const homedirs = []
	const addHomedir = (dir) => {
		if (typeof dir !== 'string' || dir.length === 0) return
		if (!homedirs.includes(dir)) homedirs.push(dir)
	}
	if (typeof env?.GNUPGHOME === 'string' && env.GNUPGHOME.length > 0) addHomedir(env.GNUPGHOME)
	if (typeof home === 'string' && home.length > 0) addHomedir(join(home, '.gnupg'))
	if (typeof env?.XDG_RUNTIME_DIR === 'string' && env.XDG_RUNTIME_DIR.length > 0) {
		addHomedir(join(env.XDG_RUNTIME_DIR, 'gnupg'))
	}
	if (uid !== null) addHomedir(join('/run/user', String(uid), 'gnupg'))
	return homedirs.map((dir) => join(dir, GPG_AGENT_SSH_SOCKET))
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

	// 1) Linux: 扫描 /proc/<pid>/comm === 'ssh-agent' / 'gpg-agent'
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
			if (comm === 'ssh-agent') {
				const sock = parseProcAgentSocket(procDir, entry, tmpRoots, uid)
				push(sock)
			} else if (comm === 'gpg-agent') {
				for (const sock of parseProcGpgAgentSockets(procDir)) push(sock)
			}
		}
	}

	// 2) macOS: launchd 托管的 Listeners socket
	if (platform === 'darwin') {
		for (const entry of safeReaddir('/private/tmp')) {
			if (!entry.startsWith('com.apple.launchd.')) continue
			push(join('/private/tmp', entry, 'Listeners'))
		}
	}

	// 3) gpg-agent（enable-ssh-support）的 SSH socket：GNUPGHOME、~/.gnupg、XDG runtime
	for (const sock of gpgAgentCandidateSockets({ env, home, uid })) push(sock)

	// 4) 常见固定目录兜底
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
				return join(xdg, 'dsh-ssh-key-guard', 'agent.sock')
			}
		} catch {
			// fall back to private tmpdir
		}
	}
	const ownerTag = uid !== null ? String(uid) : 'user'
	return join(tmpDir, `dsh-ssh-agent-${ownerTag}`, 'agent.sock')
}

function ensurePrivateLinkDir(dir, uid = currentUid()) {
	mkdirSync(dir, { recursive: true, mode: 0o700 })
	let dirStat = lstatSync(dir)
	if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
		throw new Error(`ssh-key-guard: agent link 目录非法（必须为真实目录）：${dir}`)
	}
	if (uid !== null && dirStat.uid !== uid) {
		throw new Error(`ssh-key-guard: agent link 目录属主不匹配：${dir}`)
	}
	if ((dirStat.mode & 0o077) !== 0) {
		chmodSync(dir, 0o700)
		dirStat = lstatSync(dir)
		if ((dirStat.mode & 0o077) !== 0) {
			throw new Error(`ssh-key-guard: 无法将 agent link 目录收紧为 0700：${dir}`)
		}
	}
}

/**
 * 使用「临时软链 + rename」原子更新固定路径软链，确保 OpenSSH 并发连接永不遇到悬空窗口。
 * 同时校验目录归属与 0700 权限，拒绝覆盖普通文件或其他用户的对象。
 */
export function updateAgentSymlinkAtomic(targetPath, linkPath, { uid = currentUid() } = {}) {
	const dir = dirname(linkPath)
	ensurePrivateLinkDir(dir, uid)
	try {
		const existing = lstatSync(linkPath)
		if (!existing.isSymbolicLink()) {
			throw new Error(`ssh-key-guard: 拒绝覆盖非软链对象：${linkPath}`)
		}
		if (uid !== null && existing.uid !== uid) {
			throw new Error(`ssh-key-guard: 拒绝覆盖异主软链：${linkPath}`)
		}
		if (readlinkSync(linkPath) === targetPath) {
			return false
		}
	} catch (error) {
		if (error?.code !== 'ENOENT') throw error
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

function removeOwnedSymlink(linkPath, expectedTarget, uid = currentUid()) {
	if (!expectedTarget) return
	try {
		const existing = lstatSync(linkPath)
		if (!existing.isSymbolicLink()) return
		if (uid !== null && existing.uid !== uid) return
		if (readlinkSync(linkPath) !== expectedTarget) return
		unlinkSync(linkPath)
	} catch {
		// best-effort cleanup
	}
}

export function createAgentLinkManager({
	linkPath = defaultAgentLinkPath(),
	ttlMs = DEFAULT_TTL_MS,
	discover = (exclude) => discoverCandidateSockets({ excludePath: exclude }),
	probe = (sock) => probeSshAgentSocket(sock, { unref: true }),
	updateLink = updateAgentSymlinkAtomic,
	uid = currentUid(),
} = {}) {
	let disposed = false
	let inflight = null
	let lastGoodTarget = null
	let ownedLinkTarget = null
	let snapshot = {
		linkPath,
		target: null,
		keyCount: 0,
		agentKind: null,
		candidateCount: 0,
		status: 'unknown',
		error: null,
		updatedAt: 0,
	}

	const refresh = async () => {
		if (disposed) return snapshot
		if (inflight !== null) return inflight
		inflight = (async () => {
			let discovered = []
			try {
				discovered = discover(linkPath) ?? []
			} catch {
				discovered = []
			}
			// 若已有上次成功使用的 socket 且不在首位，将其排在第二位（SSH_AUTH_SOCK 之后）减少多 agent 抖动。
			const candidates = []
			const seen = new Set()
			const addCandidate = (value) => {
				if (typeof value !== 'string' || value.length === 0 || value === linkPath || seen.has(value)) return
				seen.add(value)
				candidates.push(value)
			}
			if (discovered.length > 0 && process.env?.SSH_AUTH_SOCK && discovered[0] === process.env.SSH_AUTH_SOCK) {
				addCandidate(discovered[0])
			}
			if (lastGoodTarget !== null && discovered.includes(lastGoodTarget)) {
				addCandidate(lastGoodTarget)
			}
			for (const candidate of discovered) addCandidate(candidate)

			let chosen = null
			let idle = null
			let responsiveCount = 0
			const MAX_PROBE_CANDIDATES = 12
			const slice = candidates.slice(0, MAX_PROBE_CANDIDATES)
			const probeResults = await Promise.all(
				slice.map((candidate) =>
					Promise.resolve()
						.then(() => probe(candidate))
						.catch(() => ({ ok: false, reason: 'probe-error' })),
				),
			)
			for (let i = 0; i < slice.length; i += 1) {
				if (disposed) return snapshot
				const result = probeResults[i]
				if (!result?.ok) continue
				responsiveCount += 1
				if (result.keyCount > 0) {
					if (chosen === null) chosen = { path: slice[i], keyCount: result.keyCount }
				} else if (idle === null) {
					idle = { path: slice[i], keyCount: 0 }
				}
			}
			if (disposed) return snapshot
			const next = chosen ?? idle
			if (next !== null) {
				try {
					updateLink(next.path, linkPath, { uid })
					ownedLinkTarget = next.path
					lastGoodTarget = next.path
					snapshot = {
						linkPath,
						target: next.path,
						keyCount: next.keyCount,
						agentKind: classifyAgentSocket(next.path),
						candidateCount: responsiveCount,
						status: chosen !== null ? 'ready' : 'idle',
						error: null,
						updatedAt: Date.now(),
					}
				} catch (error) {
					snapshot = {
						linkPath,
						target: null,
						keyCount: 0,
						agentKind: null,
						candidateCount: responsiveCount,
						status: 'error',
						error: error instanceof Error ? error.message : String(error),
						updatedAt: Date.now(),
					}
				}
			} else {
				snapshot = {
					linkPath,
					target: null,
					keyCount: 0,
					agentKind: null,
					candidateCount: 0,
					status: 'missing',
					error: null,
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
			const targetDead = snapshot.target !== null && !isOwnedSocket(snapshot.target, uid)
			if ((stale || targetDead) && inflight === null) {
				refresh().catch(() => {})
			}
		}
		return snapshot
	}

	const dispose = () => {
		disposed = true
		removeOwnedSymlink(linkPath, ownedLinkTarget, uid)
		ownedLinkTarget = null
	}

	return { linkPath, getSnapshot, refresh, dispose }
}
