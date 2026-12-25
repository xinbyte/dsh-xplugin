import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
	classifyAgentSocket,
	createAgentLinkManager,
	defaultAgentLinkPath,
	discoverCandidateSockets,
	probeSshAgentSocket,
	updateAgentSymlinkAtomic,
} from '../lib/agent-probe.js'
import { discoverAliases, inspectSshConfig } from '../lib/index.js'

function startMockAgent(sockPath, keyCount) {
	return new Promise((resolve, reject) => {
		const server = net.createServer((socket) => {
			socket.on('data', (chunk) => {
				if (chunk.length >= 5 && chunk.readUInt8(4) === 11) {
					if (keyCount === 'malformed') {
						socket.write(Buffer.from([0, 0, 0, 1, 99]))
						return
					}
					const resp = Buffer.alloc(9)
					resp.writeUInt32BE(5, 0)
					resp.writeUInt8(12, 4)
					resp.writeUInt32BE(keyCount, 5)
					socket.write(resp)
				}
			})
		})
		server.on('error', reject)
		server.listen(sockPath, () => resolve(server))
	})
}

function closeServer(server) {
	return new Promise((resolve) => server.close(() => resolve()))
}

test('probeSshAgentSocket：识别活跃 agent、空身份 agent、畸形响应与缺失路径', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-probe-'))
	const activeSock = join(dir, 'active.sock')
	const idleSock = join(dir, 'idle.sock')
	const badSock = join(dir, 'bad.sock')
	const s1 = await startMockAgent(activeSock, 2)
	const s2 = await startMockAgent(idleSock, 0)
	const s3 = await startMockAgent(badSock, 'malformed')
	try {
		assert.deepEqual(await probeSshAgentSocket(activeSock), { ok: true, keyCount: 2 })
		assert.deepEqual(await probeSshAgentSocket(idleSock), { ok: true, keyCount: 0 })
		assert.equal((await probeSshAgentSocket(badSock)).ok, false)
		assert.equal((await probeSshAgentSocket(join(dir, 'missing.sock'))).ok, false)
		assert.equal((await probeSshAgentSocket('')).ok, false)
	} finally {
		await Promise.all([closeServer(s1), closeServer(s2), closeServer(s3)])
		rmSync(dir, { recursive: true, force: true })
	}
})

test('updateAgentSymlinkAtomic：原子创建并切换软链且不残留临时文件', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-link-'))
	const targetA = join(dir, 'a.sock')
	const targetB = join(dir, 'b.sock')
	const linkPath = join(dir, 'runtime', 'dsh-ssh-agent.sock')
	writeFileSync(targetA, '')
	writeFileSync(targetB, '')
	try {
		assert.equal(updateAgentSymlinkAtomic(targetA, linkPath), true)
		assert.equal(lstatSync(linkPath).isSymbolicLink(), true)
		assert.equal(readlinkSync(linkPath), targetA)
		assert.equal(updateAgentSymlinkAtomic(targetA, linkPath), false, '目标未变应跳过重写')
		assert.equal(updateAgentSymlinkAtomic(targetB, linkPath), true)
		assert.equal(readlinkSync(linkPath), targetB)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('createAgentLinkManager：优先选择有密钥的 socket，且绝不修改 process.env.SSH_AUTH_SOCK', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-mgr-'))
	const idleSock = join(dir, 'idle.sock')
	const activeSock = join(dir, 'active.sock')
	const linkPath = join(dir, 'stable', 'agent.sock')
	const prevEnv = process.env.SSH_AUTH_SOCK
	const sIdle = await startMockAgent(idleSock, 0)
	const sActive = await startMockAgent(activeSock, 1)
	try {
		const mgr = createAgentLinkManager({
			linkPath,
			ttlMs: 5000,
			discover: () => [idleSock, activeSock],
		})
		const snap = await mgr.refresh()
		assert.equal(snap.status, 'ready')
		assert.equal(snap.target, activeSock)
		assert.equal(snap.keyCount, 1)
		assert.equal(readlinkSync(linkPath), activeSock)
		assert.equal(process.env.SSH_AUTH_SOCK, prevEnv, '绝不能修改宿主 process.env.SSH_AUTH_SOCK')
		mgr.dispose()
	} finally {
		await Promise.all([closeServer(sIdle), closeServer(sActive)])
		rmSync(dir, { recursive: true, force: true })
	}
})

test('defaultAgentLinkPath 与 discoverCandidateSockets 排除自身软链且不指向 ~/.ssh', () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-xdg-'))
	try {
		const p = defaultAgentLinkPath({ env: { XDG_RUNTIME_DIR: dir }, uid: process.getuid?.() ?? null })
		assert.equal(p, join(dir, 'dsh-ssh-key-guard', 'agent.sock'))
		assert.equal(p.includes('.ssh'), false)
		const fallback = defaultAgentLinkPath({ env: {}, uid: 1234, tmpDir: '/tmp' })
		assert.equal(fallback, '/tmp/dsh-ssh-agent-1234/agent.sock')
		assert.equal(fallback.includes('.ssh'), false)
		const cands = discoverCandidateSockets({ env: { SSH_AUTH_SOCK: p }, excludePath: p, home: dir, platform: 'linux', tmpDir: dir })
		assert.equal(cands.includes(p), false)
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('classifyAgentSocket：区分 gpg-agent 的 S.gpg-agent.ssh 与普通 ssh-agent', () => {
	assert.equal(classifyAgentSocket('/run/user/1000/gnupg/S.gpg-agent.ssh'), 'gpg-agent')
	assert.equal(classifyAgentSocket('/home/u/.gnupg/S.gpg-agent.ssh'), 'gpg-agent')
	assert.equal(classifyAgentSocket('/tmp/ssh-abc/agent.123'), 'ssh-agent')
	assert.equal(classifyAgentSocket(''), null)
})

test('discoverCandidateSockets：发现 GNUPGHOME、~/.gnupg 与 XDG_RUNTIME_DIR 下的 gpg-agent SSH socket', async () => {
	const root = mkdtempSync(join(tmpdir(), 'dsh-gpg-discover-'))
	const home = join(root, 'home')
	const gnupgHome = join(root, 'custom-gnupg')
	const xdgRuntime = join(root, 'xdg')
	const envSock = join(gnupgHome, 'S.gpg-agent.ssh')
	const homeSock = join(home, '.gnupg', 'S.gpg-agent.ssh')
	const xdgSock = join(xdgRuntime, 'gnupg', 'S.gpg-agent.ssh')
	mkdirSync(gnupgHome, { recursive: true })
	mkdirSync(join(home, '.gnupg'), { recursive: true })
	mkdirSync(join(xdgRuntime, 'gnupg'), { recursive: true })
	const servers = await Promise.all([startMockAgent(envSock, 1), startMockAgent(homeSock, 2), startMockAgent(xdgSock, 3)])
	try {
		const candidates = discoverCandidateSockets({
			env: { GNUPGHOME: gnupgHome, XDG_RUNTIME_DIR: xdgRuntime, TMPDIR: join(root, 'empty-tmp') },
			home,
			platform: 'test',
			tmpDir: join(root, 'empty-tmp'),
			uid: process.getuid?.() ?? null,
		})
		assert.ok(candidates.includes(envSock), '应发现 GNUPGHOME 下的 S.gpg-agent.ssh')
		assert.ok(candidates.includes(homeSock), '应发现 ~/.gnupg 下的 S.gpg-agent.ssh')
		assert.ok(candidates.includes(xdgSock), '应发现 XDG_RUNTIME_DIR/gnupg 下的 S.gpg-agent.ssh')
		assert.ok(candidates.indexOf(envSock) < candidates.indexOf(homeSock), 'GNUPGHOME 应优先于默认 ~/.gnupg')
		assert.equal(classifyAgentSocket(envSock), 'gpg-agent')
	} finally {
		await Promise.all(servers.map(closeServer))
		rmSync(root, { recursive: true, force: true })
	}
})

test('createAgentLinkManager：可选中 gpg-agent SSH socket 并标记 agentKind', async () => {
	const root = mkdtempSync(join(tmpdir(), 'dsh-gpg-mgr-'))
	const gnupgDir = join(root, 'gnupg')
	mkdirSync(gnupgDir, { recursive: true })
	const idleSock = join(root, 'idle.sock')
	const gpgSock = join(gnupgDir, 'S.gpg-agent.ssh')
	const linkPath = join(root, 'stable', 'agent.sock')
	const idleServer = await startMockAgent(idleSock, 0)
	const gpgServer = await startMockAgent(gpgSock, 2)
	try {
		const mgr = createAgentLinkManager({ linkPath, discover: () => [idleSock, gpgSock] })
		const snap = await mgr.refresh()
		assert.equal(snap.status, 'ready')
		assert.equal(snap.target, gpgSock)
		assert.equal(snap.keyCount, 2)
		assert.equal(snap.agentKind, 'gpg-agent')
		assert.equal(readlinkSync(linkPath), gpgSock)
		mgr.dispose()
	} finally {
		await Promise.all([closeServer(idleServer), closeServer(gpgServer)])
		rmSync(root, { recursive: true, force: true })
	}
})

test('inspectSshConfig：引号感知 # 注释、Match host、IdentityAgent 与原生加固检测', () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-ssh-inspect-'))
	const cfg = join(dir, 'config')
	writeFileSync(
		cfg,
		[
			'IdentityAgent /run/user/1000/dsh-ssh-agent.sock',
			'BatchMode yes',
			'IdentitiesOnly yes',
			'ForwardAgent no',
			'ClearAllForwardings yes',
			'PermitLocalCommand no',
			'Host "srv#1" srv-plain # trailing comment',
			'  HostName 10.0.0.1',
			'Match host db-prod,app-* user deploy',
			'  HostName 10.0.0.2',
		].join('\n'),
	)
	try {
		const res = inspectSshConfig(cfg)
		assert.deepEqual(res.aliases, ['db-prod', 'srv#1', 'srv-plain'])
		assert.deepEqual(discoverAliases(cfg), res.aliases)
		assert.equal(res.hasIdentityAgent, true)
		assert.equal(res.identityAgent, '/run/user/1000/dsh-ssh-agent.sock')
		assert.deepEqual(res.hardening, {
			batchMode: true,
			identitiesOnly: true,
			forwardAgentNo: true,
			clearAllForwardings: true,
			permitLocalCommandNo: true,
		})
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('Review #4: updateLink 失败时 status 为 error，绝不误报 ready', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-err-'))
	const activeSock = join(dir, 'active.sock')
	const server = await startMockAgent(activeSock, 1)
	try {
		const mgr = createAgentLinkManager({
			linkPath: join(dir, 'runtime', 'agent.sock'),
			discover: () => [activeSock],
			updateLink: () => {
				throw new Error('ENOSPC: no space left on device')
			},
		})
		const snap = await mgr.refresh()
		assert.equal(snap.status, 'error')
		assert.equal(snap.target, null)
		assert.equal(snap.keyCount, 0)
		assert.match(snap.error, /ENOSPC/)
		mgr.dispose()
	} finally {
		await closeServer(server)
		rmSync(dir, { recursive: true, force: true })
	}
})

test('Review #5: inspectSshConfig 按 Host/Match 作用域判定 IdentityAgent 一致性', () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-ssh-scope-'))
	const mixedCfg = join(dir, 'mixed')
	writeFileSync(
		mixedCfg,
		[
			'Host a',
			'  IdentityAgent /tmp/a.sock',
			'Host b',
			'  IdentityAgent none',
		].join('\n'),
	)
	const noneFirstCfg = join(dir, 'none-first')
	writeFileSync(
		noneFirstCfg,
		[
			'Host a',
			'  IdentityAgent none',
			'Host b',
			'  IdentityAgent /tmp/b.sock',
		].join('\n'),
	)
	const wildcardCfg = join(dir, 'wildcard')
	writeFileSync(
		wildcardCfg,
		[
			'Host *',
			'  IdentityAgent /run/user/1000/dsh-ssh-agent.sock',
			'Host srv-a',
			'  HostName 10.0.0.1',
		].join('\n'),
	)
	const overrideCfg = join(dir, 'override')
	writeFileSync(
		overrideCfg,
		[
			'Host *',
			'  IdentityAgent /run/user/1000/dsh-ssh-agent.sock',
			'Host no-agent',
			'  IdentityAgent none',
		].join('\n'),
	)
	try {
		assert.equal(inspectSshConfig(mixedCfg).hasIdentityAgent, false, 'Host a/b 混用 socket 与 none 不应视为全局托管')
		assert.equal(inspectSshConfig(noneFirstCfg).hasIdentityAgent, false, '局部 none + 局部 socket 不应视为全局托管')
		assert.equal(inspectSshConfig(wildcardCfg).hasIdentityAgent, true, 'Host * 无局部冲突时应视为全局托管')
		assert.equal(inspectSshConfig(wildcardCfg).identityAgent, '/run/user/1000/dsh-ssh-agent.sock')
		assert.equal(inspectSshConfig(overrideCfg).hasIdentityAgent, false, '局部覆盖为 none 时不应视为全局托管')
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('Review #6 & #7: 收紧 0755 目录为 0700、拒绝覆盖普通文件、dispose 安全清理、粘滞优先', async () => {
	const { chmodSync, existsSync, mkdirSync, statSync, symlinkSync } = await import('node:fs')
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-sec-'))
	const runtimeDir = join(dir, 'runtime')
	mkdirSync(runtimeDir, { mode: 0o755 })
	chmodSync(runtimeDir, 0o755)
	const sockA = join(dir, 'a.sock')
	const sockB = join(dir, 'b.sock')
	const sA = await startMockAgent(sockA, 1)
	const sB = await startMockAgent(sockB, 2)
	const linkPath = join(runtimeDir, 'agent.sock')
	try {
		updateAgentSymlinkAtomic(sockA, linkPath)
		assert.equal(statSync(runtimeDir).mode & 0o777, 0o700, '应将已存在的宽松目录收紧为 0700')

		// 拒绝覆盖普通文件
		const regularPath = join(runtimeDir, 'regular.sock')
		writeFileSync(regularPath, 'not a symlink')
		assert.throws(() => updateAgentSymlinkAtomic(sockA, regularPath), /拒绝覆盖非软链对象/)

		// dispose() 仅清理插件自己创建且目标未变的软链
		const mgr = createAgentLinkManager({
			linkPath,
			discover: () => [sockA, sockB],
		})
		const snap1 = await mgr.refresh()
		assert.equal(snap1.target, sockA)
		assert.equal(snap1.candidateCount, 2)
		// 即使发现顺序反转，粘滞偏好仍保留上次成功的 sockA
		const mgrSticky = createAgentLinkManager({
			linkPath: join(runtimeDir, 'sticky.sock'),
			discover: () => order,
		})
		let order = [sockA, sockB]
		assert.equal((await mgrSticky.refresh()).target, sockA)
		order = [sockB, sockA]
		assert.equal((await mgrSticky.refresh()).target, sockA, '应优先复用上次成功的 socket')

		mgr.dispose()
		assert.equal(existsSync(linkPath), false, 'dispose() 应清理插件创建的软链')

		// 若外部已改写软链目标，dispose() 不得误删
		const extLink = join(runtimeDir, 'sticky.sock')
		rmSync(extLink, { force: true })
		symlinkSync(sockB, extLink)
		mgrSticky.dispose()
		assert.equal(readlinkSync(extLink), sockB, '外部改写后的软链不应被 dispose() 误删')
	} finally {
		await Promise.all([closeServer(sA), closeServer(sB)])
		rmSync(dir, { recursive: true, force: true })
	}
})

test('Review #50 P2: 使用 XDG_RUNTIME_DIR 时仅创建并收紧插件自有子目录，不改动 XDG_RUNTIME_DIR 权限', async () => {
	const { chmodSync, statSync } = await import('node:fs')
	const { dirname } = await import('node:path')
	const xdgDir = mkdtempSync(join(tmpdir(), 'dsh-xdg-parent-'))
	chmodSync(xdgDir, 0o755)
	const sock = join(xdgDir, 'real.sock')
	const server = await startMockAgent(sock, 1)
	try {
		const linkPath = defaultAgentLinkPath({ env: { XDG_RUNTIME_DIR: xdgDir }, uid: process.getuid?.() ?? null })
		assert.equal(linkPath, join(xdgDir, 'dsh-ssh-key-guard', 'agent.sock'))
		updateAgentSymlinkAtomic(sock, linkPath)
		assert.equal(statSync(xdgDir).mode & 0o777, 0o755, '绝不能修改宿主 XDG_RUNTIME_DIR 自身权限')
		assert.equal(statSync(dirname(linkPath)).mode & 0o777, 0o700, '插件自有子目录应为 0700')
	} finally {
		await closeServer(server)
		rmSync(xdgDir, { recursive: true, force: true })
	}
})

test('Review #50 P3: refresh() 并行探测最多 12 个候选并按原优先级选取', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-agent-par-'))
	try {
		const candidates = Array.from({ length: 16 }, (_, i) => join(dir, `s-${i}.sock`))
		const probed = []
		let active = 0
		let maxConcurrent = 0
		const mgr = createAgentLinkManager({
			linkPath: join(dir, 'runtime', 'agent.sock'),
			discover: () => candidates,
			updateLink: () => true,
			probe: async (sock) => {
				probed.push(sock)
				active += 1
				maxConcurrent = Math.max(maxConcurrent, active)
				await new Promise((r) => setTimeout(r, 15))
				active -= 1
				if (sock === candidates[2]) return { ok: true, keyCount: 1 }
				if (sock === candidates[1]) return { ok: true, keyCount: 0 }
				return { ok: false, reason: 'stale' }
			},
		})
		const snap = await mgr.refresh()
		assert.equal(probed.length, 12, '候选探测数应限制在 12 个以内')
		assert.ok(maxConcurrent >= 2, '应并行探测而非串行叠加超时')
		assert.equal(snap.status, 'ready')
		assert.equal(snap.target, candidates[2], '仍按原优先级选首个有密钥的 socket')
		assert.equal(snap.candidateCount, 2)
		mgr.dispose()
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})

test('inspectSshConfig 支持 OpenSSH Match host=a,b 语法', () => {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-match-eq-'))
	try {
		const cfgPath = join(dir, 'ssh_config')
		writeFileSync(
			cfgPath,
			[
				'Match host=srv-eq1,srv-eq2,*.wild',
				'  IdentityAgent /tmp/eq-agent.sock',
				'Match user=ops host=srv-eq3',
				'  IdentityAgent /tmp/eq-agent.sock',
			].join('\n'),
			'utf8',
		)
		const result = inspectSshConfig(cfgPath)
		assert.deepEqual(result.aliases, ['srv-eq1', 'srv-eq2', 'srv-eq3'])
		assert.equal(result.hasIdentityAgent, true)
		assert.equal(result.identityAgent, '/tmp/eq-agent.sock')
	} finally {
		rmSync(dir, { recursive: true, force: true })
	}
})
