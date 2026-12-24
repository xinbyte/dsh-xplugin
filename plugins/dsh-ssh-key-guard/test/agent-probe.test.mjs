import assert from 'node:assert/strict'
import { lstatSync, mkdtempSync, readlinkSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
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
		assert.equal(p, join(dir, 'dsh-ssh-agent.sock'))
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
