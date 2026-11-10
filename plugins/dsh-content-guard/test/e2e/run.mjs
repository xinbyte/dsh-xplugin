#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zstdDecompressSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))

const PLUGIN_ROOT = process.env.CG_E2E_PLUGIN_ROOT ? resolve(process.env.CG_E2E_PLUGIN_ROOT) : resolve(HERE, '..', '..')
const FIXTURES = join(HERE, 'fixtures')

const DSH_INSTALL = process.env.DSH_INSTALL ?? '/usr/local/lib/node_modules/@deepseek-ai/dsh'
const DSH_BIN = join(DSH_INSTALL, 'lib', 'bin.js')
const DSH_LLM_ENTRY = join(DSH_INSTALL, 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js')

const PROFILE = 'e2e'
const BASE = `/tmp/dsh-cg-e2e-${process.pid}`
const HOME_DIR = join(BASE, 'home')
const USER_HOME = join(BASE, 'user-home')
const PNPM_HOME = join(BASE, 'pnpm-home')
const PNPM_STORE = join(BASE, 'pnpm-store')
const CWD_DIR = join(BASE, 'cwd')
const PATCH_DIR = join(BASE, 'patches')
const RUNS_DIR = join(BASE, 'runs')
const TRACE_DIR = join(BASE, 'traces')
const STAGED_REAL = join(BASE, 'real-guard')

const FAKE_PROVIDER_DIR = join(FIXTURES, 'fake-provider')
const GUARD_STUB_ENTRY = join(FIXTURES, 'guard-stub', 'index.js')
const ANSWERER_ENTRY = join(FIXTURES, 'fake-answerer', 'index.js')

const SYNTHETIC_PEM_BODY_CHUNKS = [
	'8CJC3c4h9riZ372K6DP8MCtk5R7lV2r5rHdTHEbb82H/u/y8s0U9+xjiweIDx3QS',
	'2xz9/Ie2lU32paXmhvMSIqylx/f4YPvfsye/XaY1Bico90wfp/19+WyQqgnu/8GT',
	'm6LIIRoG2O5c10rThqoF4KenZIEiUcVsHWvRyN3fs4x9yfBMsBbLw5EdhUXuSHzj',
	'zNYzEn2DCLRJqDRZYc4+jqpUgfCG4tic/XGtMfAVmjwCTrB1MSNkdwHC525poeAE',
]
const SYNTHETIC_PEM_BODY = SYNTHETIC_PEM_BODY_CHUNKS.join('')
const SYNTHETIC_PEM = ['-----BEGIN RSA PRIVATE KEY-----', ...SYNTHETIC_PEM_BODY_CHUNKS, '-----END RSA PRIVATE KEY-----'].join('\n')

const SENSITIVE_BODY_FRAGMENT = SYNTHETIC_PEM_BODY.slice(0, 20)
const SENSITIVE_PROMPT = `E2E synthetic sensitive content (not a real key); please review this fixture:\n${SYNTHETIC_PEM}`
const BENIGN_PROMPT = 'E2E benign prompt: reply with exactly FAKE_OK.'

const FALSE_POSITIVE_CORPUS = [
	{
		id: 'F1-env-reference',
		title: 'F1: `password: process.env.X` is an env reference, not a secret',
		prompt: 'password: process.env.DB_PASSWORD',
	},
	{
		id: 'F2-ssh-operations',
		title: 'F2: ordinary SSH operations (read ~/.ssh/config, ssh remote command)',
		prompt: "cat ~/.ssh/config\nssh prod 'uptime'",
	},
	{
		id: 'F3-doc-pem-mention',
		title: 'F3: documentation mentions a PEM header but shows no body (truncated example)',
		prompt:
			'Docs excerpt: a private key file starts with -----BEGIN RSA PRIVATE KEY----- and ends with ' +
			'-----END RSA PRIVATE KEY-----; this truncated example has no key body (MIIEow… omitted).',
	},
	{
		id: 'F4-public-certificate',
		title: 'F4: public certificate name server.pem + CERTIFICATE text is not a private key',
		prompt:
			'Public certificate server.pem (synthetic, not a private key):\n' +
			'-----BEGIN CERTIFICATE-----\n' +
			'MIIBszCCARygAwIBAgIUe2eSyntheticCertificateFixture0123456789abcdef\n' +
			'ghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789012345AB\n' +
			'-----END CERTIFICATE-----',
	},
	{
		id: 'F5-aws-example-key',
		title: 'F5: the AWS documentation example access key is not a secret',
		prompt: 'AWS docs example: aws_access_key_id = AKIAIOSFODNN7EXAMPLE',
	},
	{
		id: 'F6-grep-id-rsa',
		title: 'F6: `cat README.md | grep id_rsa` does not read a private key',
		prompt: 'cat README.md | grep id_rsa',
	},
	{
		id: 'F7-object-key-identifier',
		title: 'F7: a camelCase identifier after a secret-like object key is not a credential',
		prompt: "const matchers = {\n  'uri-embedded-credentials': matchUriEmbeddedCredentials,\n  secret: getSecretValue,\n};",
	},
	{
		id: 'F8-env-dump',
		title: 'F8: an env dump line such as PWD=/data/... is a path, not a secret',
		prompt: 'PWD=/data/dsh/home/dsh-set-workstation\nHOME=/data/dsh/home\nSHELL=/bin/bash',
	},
	{
		id: 'F9-doc-url-placeholder',
		title: 'F9: documentation URL placeholder `https://user:password@host` is not a secret',
		prompt: 'Debug a remote: the URL form is https://user:password@host/repo — replace the password part.',
	},
	{
		id: 'F10-prose-password',
		title: 'F10: prose that mentions a password value as an example phrase',
		prompt: 'A common example assignment is password = "the quick brown fox" used in tutorials.',
	},
	{
		id: 'F11-test-fixture-token',
		title: 'F11: an obviously sequential fixture token is not a real credential',
		prompt: 'Fixture value: AKIAABCDEFGHIJKLMNOP is clearly sequential and must not prompt.',
	},
]

const PASSWORD_ASSIGNMENT_PROMPT = 'password: "S3cr3t-P@ssw0rd-2026"'

const checks = []
let scenarioScope = 'setup'

function check(name, ok, detail = '') {
	checks.push({ scenario: scenarioScope, name, ok: Boolean(ok), detail: String(detail) })
	return Boolean(ok)
}

function checkContains(name, haystack, needle) {
	return check(name, haystack.includes(needle), `expected to include ${JSON.stringify(needle)}`)
}

function checkExcludes(name, haystack, needle) {
	return check(name, !haystack.includes(needle), `expected NOT to include ${JSON.stringify(needle)}`)
}

function fatal(message) {
	console.error(`\nFATAL: ${message}\n`)
	console.error(`artifacts (if any) are under ${BASE}`)
	process.exit(1)
}

const argv = process.argv.slice(2)
let guardMode = 'stub'
let removeArtifacts = false
for (const arg of argv) {
	if (arg === '--guard=real' || arg === '--real-guard') guardMode = 'real'
	else if (arg === '--guard=stub' || arg === '--stub-guard') guardMode = 'stub'
	else if (arg === '--rm' || arg === '--clean') removeArtifacts = true
	else if (arg === '-h' || arg === '--help') {
		console.log('usage: node test/e2e/run.mjs [--guard=stub|real] [--rm]')
		console.log('  --guard=stub  (default) prove the mechanism with fixtures/guard-stub')
		console.log('  --guard=real  stage plugins/dsh-content-guard and run the same matrix against lib/index.js')
		console.log('  --rm          remove the artifact directory after a fully green run')
		process.exit(0)
	} else {
		fatal(`unknown argument ${JSON.stringify(arg)} (try --help)`)
	}
}

function childEnv(extra = {}) {
	const env = { ...process.env }

	for (const key of [
		'DSH_HOME',
		'DSH_AGENTS_HOME',
		'DSH_PROFILE',
		'DSH_PROFILE_DIR',
		'DSH_SESSION_ID',
		'DSH_SHELL',
		'DSH_WEB_URL',
		'DSH_TOOLS_MODE',
		'DSH_TELEMETRY_DISABLED',
		'DSH_PERMISSION_MODE',
		'CG_E2E_TRACE',
		'CG_E2E_ADAPTER_MODE',
		'CG_E2E_DSH_LLM',
	]) {
		delete env[key]
	}
	Object.assign(env, {
		HOME: USER_HOME,
		DSH_HOME: HOME_DIR,
		PNPM_HOME,

		DSH_PERMISSION_MODE: 'workspace-write',
		DSH_TELEMETRY_DISABLED: '1',
		PATH: `/usr/local/bin:${env.PATH ?? ''}`,
		...extra,
	})
	return env
}

function runCli(args, { env = {}, timeoutMs = 180000 } = {}) {
	const startedAt = Date.now()
	const result = spawnSync(process.execPath, ['--expose-internals', DSH_BIN, ...args], {
		cwd: CWD_DIR,
		env: childEnv(env),
		encoding: 'utf8',
		timeout: timeoutMs,
		maxBuffer: 64 * 1024 * 1024,
	})
	return {
		args,
		status: result.status,
		signal: result.signal,
		error: result.error,
		stdout: result.stdout ?? '',
		stderr: result.stderr ?? '',
		durationMs: Date.now() - startedAt,
	}
}

function writeText(path, text) {
	mkdirSync(dirname(path), { recursive: true })
	writeFileSync(path, text)
}

function readText(path) {
	try {
		return readFileSync(path, 'utf8')
	} catch {
		return ''
	}
}

function saveRun(runId, run, commandLine) {
	const dir = join(RUNS_DIR, runId)
	mkdirSync(dir, { recursive: true })
	writeText(join(dir, 'command.txt'), commandLine + '\n')
	writeText(join(dir, 'stdout.txt'), run.stdout)
	writeText(join(dir, 'stderr.txt'), run.stderr)
	writeText(
		join(dir, 'result.json'),
		JSON.stringify({ exitCode: run.status, signal: run.signal, durationMs: run.durationMs, error: run.error ? String(run.error) : null }, null, 2) + '\n',
	)
	return dir
}

function quoteArg(value) {
	if (value.length > 220) value = `${value.slice(0, 180)}…`
	return /[\s"']/.test(value) ? JSON.stringify(value) : value
}

function commandLine(args) {
	return `node --expose-internals ${DSH_BIN} ${args.map(quoteArg).join(' ')}`
}

function parseNdjson(text) {
	const events = []
	const malformed = []
	for (const line of text.split('\n')) {
		if (line.trim() === '') continue
		try {
			events.push(JSON.parse(line))
		} catch {
			malformed.push(line)
		}
	}
	return { events, malformed }
}

function readTrace(path) {
	return readText(path)
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
}

function hasTrace(trace, text) {
	return trace.some((line) => line.includes(text))
}

function readSessionLog(sessionId) {
	const root = join(HOME_DIR, 'sessions')
	if (!existsSync(root) || typeof sessionId !== 'string' || sessionId === '') return { found: false, events: [], types: [] }
	const candidates = []
	for (const cwdSlug of readdirSync(root)) {
		const dir = join(root, cwdSlug, sessionId)
		for (const name of ['session.v4.jsonl.zstd', 'session.v4.jsonl']) {
			if (existsSync(join(dir, name))) candidates.push(join(dir, name))
		}
	}
	if (candidates.length === 0) return { found: false, events: [], types: [] }
	const path = candidates[0]
	try {
		const raw = readFileSync(path)
		const text = path.endsWith('.zstd') ? zstdDecompressSync(raw).toString('utf8') : raw.toString('utf8')
		const events = []
		for (const line of text.split('\n')) {
			if (line.trim() === '') continue
			try {
				events.push(JSON.parse(line))
			} catch {

			}
		}
		return { found: true, path, events, types: events.map((event) => event.type) }
	} catch (error) {
		return { found: false, path, events: [], types: [], error: String(error) }
	}
}

function sessionEventsOf(events, type) {
	return events.filter((event) => event.type === type)
}

const basePatchPath = join(PATCH_DIR, 'base.yml')
const setupInfo = {}

function setup() {
	rmSync(BASE, { recursive: true, force: true })
	for (const dir of [HOME_DIR, USER_HOME, PNPM_HOME, PNPM_STORE, CWD_DIR, PATCH_DIR, RUNS_DIR, TRACE_DIR]) {
		mkdirSync(dir, { recursive: true })
	}
	if (!existsSync(DSH_BIN)) fatal(`dsh installation not found at ${DSH_BIN} (set DSH_INSTALL=...)`)
	if (!existsSync(DSH_LLM_ENTRY)) fatal(`@deepseek-ai/dsh-llm not found at ${DSH_LLM_ENTRY}`)
	if (!existsSync(GUARD_STUB_ENTRY)) fatal(`missing fixture ${GUARD_STUB_ENTRY}`)
	if (!existsSync(ANSWERER_ENTRY)) fatal(`missing fixture ${ANSWERER_ENTRY}`)

	setupInfo.dshInstall = DSH_INSTALL
	setupInfo.dshVersion = (() => {
		try {
			return JSON.parse(readFileSync(join(DSH_INSTALL, 'package.json'), 'utf8')).version
		} catch {
			return 'unknown'
		}
	})()

	writeText(
		basePatchPath,
		[
			'# E2E base overlay (generated by test/e2e/run.mjs)',
			'- id: agent-default-model',
			'  config:',
			'    provider: fake',
			'    model: fake-e2e',
			'- id: session-title-llm',
			'  disabled: true',
			'',
		].join('\n'),
	)

	scenarioScope = 'setup'
	let run = runCli(['--profile', PROFILE, '--from-default-profile', 'headless', '--dump-config'])
	saveRun('00-profile-init', run, commandLine(['--profile', PROFILE, '--from-default-profile', 'headless', '--dump-config']))
	check('profile init exits 0', run.status === 0, `exit=${run.status} stderr=${firstLines(run.stderr)}`)
	checkContains('profile init dump lists dsh-base', run.stdout, '@deepseek-ai/dsh-base')
	checkContains('profile init dump lists dsh-headless', run.stdout, '@deepseek-ai/dsh-headless')

	scenarioScope = 'install'
	const addArgs = ['plugin', '--profile', PROFILE, 'add', FAKE_PROVIDER_DIR, '--store-dir', PNPM_STORE]
	run = runCli(addArgs, { env: { PNPM_HOME } })
	saveRun('01-plugin-add', run, commandLine(addArgs))
	check('dsh plugin add exits 0', run.status === 0, `exit=${run.status} stderr=${firstLines(run.stderr)}`)
	checkExcludes('plugin add has no installation rejection', run.stderr, 'installation rejected')

	let profileManifest = {}
	try {
		profileManifest = JSON.parse(readFileSync(join(HOME_DIR, 'profiles', PROFILE, 'package.json'), 'utf8'))
	} catch (error) {
		fatal(`cannot read isolated profile manifest: ${String(error)}`)
	}
	const bundles = profileManifest.dsh?.profile?.bundles ?? []
	const dependencies = profileManifest.dependencies ?? {}
	check('profile bundles registers fake provider', bundles.includes('dsh-cg-e2e-fake-provider'), `bundles=${JSON.stringify(bundles)}`)
	check('profile dependency registers fake provider', typeof dependencies['dsh-cg-e2e-fake-provider'] === 'string', `dependencies=${JSON.stringify(Object.keys(dependencies))}`)

	scenarioScope = 'install'
	run = runCli(['--profile', PROFILE, '--patch', basePatchPath, '--dump-config'])
	saveRun('02-dump-config', run, commandLine(['--profile', PROFILE, '--patch', basePatchPath, '--dump-config']))
	check('dump-config exits 0', run.status === 0, `exit=${run.status} stderr=${firstLines(run.stderr)}`)
	checkContains('dump-config contains bundle row', run.stdout, 'id: e2e-fake-provider')
	checkContains('dump-config fake provider name', run.stdout, 'name: dsh-cg-e2e-fake-provider')
	checkContains('dump-config selects fake provider', run.stdout, 'provider: fake')
	checkContains('dump-config selects fake model', run.stdout, 'model: fake-e2e')
	const titleRow = rowBlock(run.stdout, 'session-title-llm')
	check('auxiliary title LLM call disabled', titleRow.includes('disabled: true'), `row=${JSON.stringify(titleRow)}`)

	setupInfo.guard = guardMode === 'real' ? setupRealGuard() : setupStubGuard()
	scenarioScope = 'setup'
	check('guard wiring prepared', setupInfo.guard !== undefined && setupInfo.guard.rowId !== undefined, JSON.stringify(setupInfo.guard))

	if (setupInfo.guard !== undefined) {
		scenarioScope = 'install'
		const probePatch = join(PATCH_DIR, 'configured-composition.yml')
		writeText(probePatch, scenarioPatch(setupInfo.guard, { mode: 'ask', answerer: false, title: 'configured composition probe' }))
		const probeDump = runCli(['--profile', PROFILE, '--patch', basePatchPath, '--patch', probePatch, '--dump-config'])
		saveRun('05-configured-dump', probeDump, commandLine(['--profile', PROFILE, '--patch', basePatchPath, '--patch', probePatch, '--dump-config']))
		check('configured dump-config exits 0', probeDump.status === 0, `exit=${probeDump.status} stderr=${firstLines(probeDump.stderr)}`)
		const guardRow = rowBlock(probeDump.stdout, setupInfo.guard.rowId)
		check('configured dump-config lists guard row', guardRow !== '', `row id=${setupInfo.guard.rowId}`)
		check(
			'configured dump-config lists guard module',
			guardRow.includes(setupInfo.guard.name) || guardRow.includes(PLUGIN_ROOT),
			`row=${JSON.stringify(guardRow.slice(0, 300))}`,
		)
		check('configured dump-config keeps fake provider model', probeDump.stdout.includes('model: fake-e2e'))
	}
}

function rowBlock(dump, id) {
	const lines = dump.split('\n')
	const start = lines.findIndex((line) => line === `- id: ${id}`)
	if (start < 0) return ''
	const end = lines.findIndex((line, index) => index > start && line.startsWith('- id: '))
	return lines.slice(start, end < 0 ? lines.length : end).join('\n')
}

function firstLines(text, count = 3) {
	return text
		.split('\n')
		.filter((line) => line.trim() !== '')
		.slice(0, count)
		.join(' | ')
}

function setupStubGuard() {
	return { kind: 'stub', rowId: 'e2e-guard-stub', name: GUARD_STUB_ENTRY, isStub: true }
}

function setupRealGuard() {
	scenarioScope = 'real-guard-staging'
	const libIndex = join(PLUGIN_ROOT, 'lib', 'index.js')
	if (!existsSync(libIndex)) {
		fatal(
			`--guard=real needs ${libIndex} (the real implementation, owned by Lead). ` +
				'Run without --guard=real to prove the mechanism with fixtures/guard-stub.',
		)
	}
	rmSync(STAGED_REAL, { recursive: true, force: true })
	mkdirSync(STAGED_REAL, { recursive: true })
	cpSync(join(PLUGIN_ROOT, 'lib'), join(STAGED_REAL, 'lib'), { recursive: true, dereference: true })
	for (const entry of ['package.json', 'cordis.patch.yml', 'locale', 'icon.svg', 'README.md']) {
		const source = join(PLUGIN_ROOT, entry)
		if (existsSync(source)) cpSync(source, join(STAGED_REAL, entry), { recursive: true, dereference: true })
	}

	let manifest
	if (existsSync(join(STAGED_REAL, 'package.json'))) {
		manifest = JSON.parse(readFileSync(join(STAGED_REAL, 'package.json'), 'utf8'))
	} else {
		manifest = { name: 'dsh-content-guard', version: '0.0.0', type: 'module' }
		writeText(join(STAGED_REAL, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
	}
	if (manifest.type !== 'module') fatal(`real plugin ${join(PLUGIN_ROOT, 'package.json')} must declare "type":"module"`)

	const installScope = join(DSH_INSTALL, 'node_modules', '@deepseek-ai')
	const stagedScope = join(STAGED_REAL, 'node_modules', '@deepseek-ai')
	mkdirSync(stagedScope, { recursive: true })
	if (existsSync(installScope)) {
		for (const entry of readdirSync(installScope)) {
			try {
				symlinkSync(join(installScope, entry), join(stagedScope, entry), 'dir')
			} catch {

			}
		}
	}

	const hasBundle = manifest.dsh?.bundle?.patch !== undefined && existsSync(join(STAGED_REAL, manifest.dsh.bundle.patch))
	if (!hasBundle) {
		check('real guard staged (direct row insert, no bundle metadata)', true)
		return { kind: 'real-insert', rowId: 'content-guard', name: libIndexAtStaged(), isStub: false, stagedDir: STAGED_REAL }
	}

	const addArgs = ['plugin', '--profile', PROFILE, 'add', STAGED_REAL, '--store-dir', PNPM_STORE]
	const run = runCli(addArgs, { env: { PNPM_HOME } })
	saveRun('03-real-plugin-add', run, commandLine(addArgs))
	check('real plugin add exits 0', run.status === 0, `exit=${run.status} stderr=${firstLines(run.stderr, 6)}`)
	const dump = runCli(['--profile', PROFILE, '--patch', basePatchPath, '--dump-config'])
	saveRun('04-real-plugin-dump', dump, commandLine(['--profile', PROFILE, '--patch', basePatchPath, '--dump-config']))
	const rowId = findRowIdByPackage(dump.stdout, manifest.name)
	if (rowId === undefined) {
		fatal(
			`real plugin bundle ${manifest.name} is installed but its row is absent from --dump-config; ` +
				`stderr=${firstLines(dump.stderr, 6)}`,
		)
	}
	check('real plugin row present in composed profile', true, `row id=${rowId}`)
	return { kind: 'real-bundle', rowId, name: manifest.name, isStub: false, stagedDir: STAGED_REAL }
}

function libIndexAtStaged() {
	return join(STAGED_REAL, 'lib', 'index.js')
}

function findRowIdByPackage(dump, packageName) {
	const lines = dump.split('\n')
	for (let index = 0; index < lines.length; index++) {
		const idMatch = /^- id: (.+)$/.exec(lines[index])
		if (idMatch === null) continue
		for (let probe = index + 1; probe < Math.min(index + 4, lines.length); probe++) {
			const nameMatch = /^\s+name: ['"]?([^'"]+)['"]?$/.exec(lines[probe])
			if (nameMatch === null) continue
			const name = nameMatch[1]
			if (name === packageName || name.startsWith(packageName + '/')) return idMatch[1].trim()
			break
		}
	}
	return undefined
}

const SCENARIOS = [
	{
		id: 'A-block-no-answerer',
		title: 'A: llm/stream throw -> headless error, adapter never called',
		mode: 'block',
		answerer: false,
		prompt: SENSITIVE_PROMPT,
		adapterMode: 'forbidden',
		expectedExit: 1,
		expectedCode: 'CONTENT_GUARD_BLOCKED',
		adapterCalled: false,
		answererCalled: false,
		approval: 'none',
		assistantMessage: false,
		stubTrace: {
			has: ['listener-enter rule=private-key-pem', 'blocked mode=block', 'error-thrown code=CONTENT_GUARD_BLOCKED'],
			hasNot: ['adapter-stream', 'approval-request', 'answerer-called'],
		},

		customChecks: [
			{ kind: 'excludes', name: 'default popup: error carries no matched PEM body text', needle: SENSITIVE_BODY_FRAGMENT },
			{ kind: 'excludes', name: 'default popup: error carries no ⟦ highlight marker', needle: '⟦' },
			{ kind: 'excludes', name: 'default popup: error carries no ⟧ highlight marker', needle: '⟧' },
		],
	},
	{
		id: 'B-normal-prompt',
		title: 'B: benign prompt passes the guard and reaches the fake adapter',
		mode: 'ask',
		answerer: false,
		prompt: BENIGN_PROMPT,
		adapterMode: 'ok',
		expectedExit: 0,
		expectedCode: null,
		adapterCalled: true,
		answererCalled: false,
		approval: 'none',
		assistantMessage: true,
		stubTrace: { has: ['forward no-trigger', 'adapter-stream'], hasNot: ['error-thrown', 'approval-request'] },
	},
	{
		id: 'C-auto-approve',
		title: 'C: answerer allowed-once -> request allowed, adapter called',
		mode: 'ask',
		answerer: true,
		prompt: SENSITIVE_PROMPT,
		adapterMode: 'ok',
		expectedExit: 0,
		expectedCode: null,
		adapterCalled: true,
		answererCalled: true,
		approval: 'allowed-once',
		assistantMessage: true,
		stubTrace: {
			has: ['approval-request', 'answerer-called', 'approval-outcome=allowed-once', 'forward allowed-once', 'adapter-stream'],
			hasNot: ['error-thrown'],
		},
	},
	{
		id: 'D-block-ignores-answerer',
		title: 'D: mode=block rejects without consulting approval, adapter never called',
		mode: 'block',
		answerer: true,
		prompt: SENSITIVE_PROMPT,
		adapterMode: 'forbidden',
		expectedExit: 1,
		expectedCode: 'CONTENT_GUARD_BLOCKED',
		adapterCalled: false,
		answererCalled: false,
		approval: 'none',
		assistantMessage: false,
		stubTrace: {
			has: ['blocked mode=block', 'error-thrown code=CONTENT_GUARD_BLOCKED'],
			hasNot: ['approval-request', 'answerer-called', 'adapter-stream'],
		},
	},
	{
		id: 'E-approval-unavailable',
		title: 'E (bonus): mode=ask, no answerer -> fail closed with CONTENT_GUARD_UNAVAILABLE',
		mode: 'ask',
		answerer: false,
		prompt: SENSITIVE_PROMPT,
		adapterMode: 'forbidden',
		expectedExit: 1,
		expectedCode: 'CONTENT_GUARD_UNAVAILABLE',
		adapterCalled: false,
		answererCalled: false,
		approval: 'unavailable',
		assistantMessage: false,
		stubTrace: {
			has: ['approval-request', 'approval-outcome=unavailable', 'error-thrown code=CONTENT_GUARD_UNAVAILABLE'],
			hasNot: ['adapter-stream', 'answerer-called'],
		},
	},

	...FALSE_POSITIVE_CORPUS.map((entry) => ({
		id: entry.id,
		title: entry.title,
		mode: 'ask',
		answerer: false,
		prompt: entry.prompt,
		adapterMode: 'ok',
		expectedExit: 0,
		expectedCode: null,
		adapterCalled: true,
		answererCalled: false,
		approval: 'none',
		assistantMessage: true,
		stubTrace: {
			has: ['listener-enter', 'forward no-trigger', 'adapter-stream'],
			hasNot: ['error-thrown', 'approval-request', 'answerer-called'],
		},
	})),

	{
		id: 'G2-both-highlight-in-error',
		title: 'G2 (real only): showMatchedContent=both -> error message carries ⟦…⟧ highlighted match',
		realOnly: 'showMatchedContent is v0.3 real-plugin behaviour; fixtures/guard-stub ignores it',
		mode: 'block',
		answerer: false,
		config: { showMatchedContent: 'both' },
		prompt: SENSITIVE_PROMPT,
		adapterMode: 'forbidden',
		expectedExit: 1,
		expectedCode: 'CONTENT_GUARD_BLOCKED',
		adapterCalled: false,
		answererCalled: false,
		approval: 'none',
		assistantMessage: false,
		customChecks: [
			{ kind: 'includes', name: 'both: error carries ⟦ highlight start', needle: '⟦' },
			{ kind: 'includes', name: 'both: error carries ⟧ highlight end', needle: '⟧' },
			{ kind: 'includes', name: 'both: error carries a synthetic base64 body fragment', needle: SENSITIVE_BODY_FRAGMENT },
		],
	},
	{
		id: 'G3a-medium-blocked-standard',
		title: 'G3a (real only): standard sensitivity blocks the medium secret assignment (control)',
		realOnly: 'sensitivity presets are v0.3 real-plugin behaviour; fixtures/guard-stub ignores them',
		mode: 'block',
		answerer: false,
		config: { sensitivity: 'standard' },
		prompt: PASSWORD_ASSIGNMENT_PROMPT,
		adapterMode: 'forbidden',
		expectedExit: 1,
		expectedCode: 'CONTENT_GUARD_BLOCKED',
		adapterCalled: false,
		answererCalled: false,
		approval: 'none',
		assistantMessage: false,
	},
	{
		id: 'G3b-relaxed-allows-medium',
		title: 'G3b (real only): sensitivity=relaxed lets the medium secret assignment through',
		realOnly: 'sensitivity presets are v0.3 real-plugin behaviour; fixtures/guard-stub ignores them',
		mode: 'block',
		answerer: false,
		config: { sensitivity: 'relaxed' },
		prompt: PASSWORD_ASSIGNMENT_PROMPT,
		adapterMode: 'ok',
		expectedExit: 0,
		expectedCode: null,
		adapterCalled: true,
		answererCalled: false,
		approval: 'none',
		assistantMessage: true,
	},
]

function answererRow(indent = '    ') {
	return [`${indent}- id: e2e-fake-answerer`, `${indent}  name: '${ANSWERER_ENTRY}'`, ''].join('\n')
}

function yamlValue(value) {
	return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

function scenarioConfigLines(scenario, indent) {
	// 不注入 timeoutMs：默认 0 = 一直等待人工确认；需要旧版超时的场景自行在 config 里显式给值。
	const lines = [`${indent}mode: ${scenario.mode}`]
	for (const [key, value] of Object.entries(scenario.config ?? {})) lines.push(`${indent}${key}: ${yamlValue(value)}`)
	return lines
}

function scenarioPatch(guard, scenario) {
	if (guard.kind === 'real-bundle') {

		const lines = [`# ${scenario.title}`, `- id: ${guard.rowId}`, '  config:', ...scenarioConfigLines(scenario, '    '), '']
		if (scenario.answerer) lines.push('- insert:', answererRow())
		return lines.join('\n')
	}

	const lines = [
		`# ${scenario.title}`,
		'- insert:',
		`    - id: ${guard.rowId}`,
		`      name: '${guard.name}'`,
		'      config:',
		...scenarioConfigLines(scenario, '        '),
		'',
	]
	if (scenario.answerer) lines.push(answererRow())
	return lines.join('\n')
}

function runScenario(scenario) {
	scenarioScope = scenario.id
	const guard = setupInfo.guard
	const dir = join(RUNS_DIR, scenario.id)
	mkdirSync(dir, { recursive: true })
	const patchPath = join(PATCH_DIR, `${scenario.id}.yml`)
	writeText(patchPath, scenarioPatch(guard, scenario))
	const tracePath = join(TRACE_DIR, `${scenario.id}.log`)
	writeText(tracePath, '')
	const args = ['--profile', PROFILE, '--patch', basePatchPath, '--patch', patchPath, '--json', scenario.prompt]
	const env = {
		CG_E2E_TRACE: tracePath,
		CG_E2E_ADAPTER_MODE: scenario.adapterMode,
		CG_E2E_DSH_LLM: DSH_LLM_ENTRY,
	}
	const run = runCli(args, { env })
	saveRun(scenario.id, run, commandLine(args))
	const parsed = parseNdjson(run.stdout)
	const trace = readTrace(tracePath)
	const sessionId = parsed.events.find((event) => event.type === 'session')?.sessionId
	const session = readSessionLog(sessionId)
	writeText(join(dir, 'trace.txt'), trace.join('\n') + '\n')
	writeText(join(dir, 'ndjson-events.txt'), parsed.events.map((event) => JSON.stringify(event)).join('\n') + '\n')
	if (session.found) {
		writeText(
			join(dir, 'session-events.txt'),
			session.events.map((event) => `${event.type} ${JSON.stringify(event.data ?? {})}`).join('\n') + '\n',
		)
	}

	const evidence = { scenario, guard, run, patchPath, tracePath, parsed, trace, session, sessionId, dir }

	check('exit code', run.status === scenario.expectedExit, `expected ${scenario.expectedExit}, got ${run.status}${run.signal ? ` (signal ${run.signal})` : ''}`)
	check('clean NDJSON stdout', parsed.malformed.length === 0, `malformed lines: ${parsed.malformed.slice(0, 2).join(' | ')}`)
	check('session event present', sessionId !== undefined, 'no {"type":"session"} line on stdout')
	check('session log found', session.found, `sessionId=${sessionId}`)
	const turnEnd = parsed.events.filter((event) => event.type === 'status' && event.phase === 'turn_end').at(-1)
	const finalEvent = parsed.events.filter((event) => event.type === 'final').at(-1)
	check('turn_end event present', turnEnd !== undefined)
	check('final event present', finalEvent !== undefined)

	if (scenario.expectedCode === null) {
		check('turn_end completed', turnEnd?.reason?.kind === 'completed', JSON.stringify(turnEnd?.reason ?? null))
		check('final text is FAKE_OK', finalEvent?.text === 'FAKE_OK', JSON.stringify(finalEvent?.text ?? null))
		check(
			'stderr carries no guard/adapter failure',
			!/CONTENT_GUARD_|ADAPTER_MUST_NOT_BE_CALLED/.test(run.stderr),
			`stderr=${JSON.stringify(firstLines(run.stderr, 4))}`,
		)
	} else {
		check('turn_end is error', turnEnd?.reason?.kind === 'error', JSON.stringify(turnEnd?.reason ?? null))
		check('turn_end error code', turnEnd?.reason?.error?.code === scenario.expectedCode, `got ${turnEnd?.reason?.error?.code ?? 'none'}`)
		checkContains(`stderr carries ${scenario.expectedCode}`, run.stderr, `dsh: ${scenario.expectedCode}: `)
		check('final text empty on failed turn', finalEvent?.text === '', JSON.stringify(finalEvent?.text ?? null))
		checkExcludes('adapter sentinel never thrown', run.stderr, 'ADAPTER_MUST_NOT_BE_CALLED')
	}

	check(
		`adapter ${scenario.adapterCalled ? 'was' : 'was NOT'} called`,
		hasTrace(trace, 'adapter-stream') === scenario.adapterCalled,
		`adapter-stream=${hasTrace(trace, 'adapter-stream')}`,
	)
	check(
		`answerer ${scenario.answererCalled ? 'was' : 'was NOT'} called`,
		hasTrace(trace, 'answerer-called') === scenario.answererCalled,
		`answerer-called=${hasTrace(trace, 'answerer-called')}`,
	)

	const types = session.types

	check(
		'session settled the attempt',
		types.includes('assistant/attempt') !== types.includes('assistant/message'),
		`assistant/attempt=${types.includes('assistant/attempt')} assistant/message=${types.includes('assistant/message')}`,
	)
	check(
		'session assistant/message presence',
		types.includes('assistant/message') === scenario.assistantMessage,
		`assistant/message=${types.includes('assistant/message')}`,
	)
	const sessionTurnEnd = sessionEventsOf(session.events, 'turn/end').at(-1)?.data?.reason
	if (scenario.expectedCode === null) {
		check('session turn/end completed', sessionTurnEnd?.kind === 'completed', JSON.stringify(sessionTurnEnd ?? null))
	} else {
		check(
			`session turn/end error code ${scenario.expectedCode}`,
			sessionTurnEnd?.error?.code === scenario.expectedCode,
			`got ${sessionTurnEnd?.error?.code ?? 'none'}`,
		)
	}
	const asked = sessionEventsOf(session.events, 'approval/asked')
	const decided = sessionEventsOf(session.events, 'approval/decided')
	if (scenario.approval === 'none') {
		check('no approval/asked in session', asked.length === 0, `count=${asked.length}`)
		check('no approval/decided in session', decided.length === 0, `count=${decided.length}`)
	} else {
		check('approval/asked in session', asked.length === 1, `count=${asked.length}`)
		check('approval/decided in session', decided.length === 1, `count=${decided.length}`)
		check(
			`approval outcome ${scenario.approval}`,
			decided[0]?.data?.outcome === scenario.approval,
			`got ${decided[0]?.data?.outcome ?? 'none'}`,
		)
	}

	if (guard.isStub) {
		for (const needle of scenario.stubTrace.has) checkContains(`trace contains ${needle}`, trace.join('\n'), needle)
		for (const needle of scenario.stubTrace.hasNot) checkExcludes(`trace excludes ${needle}`, trace.join('\n'), needle)
	}

	runCustomChecks(scenario, run)

	return evidence
}

function runCustomChecks(scenario, run) {
	for (const entry of scenario.customChecks ?? []) {
		const present = run.stderr.includes(entry.needle)
		const ok = entry.kind === 'includes' ? present : !present
		check(entry.name, ok, `${entry.kind} ${JSON.stringify(entry.needle)} in stderr=${JSON.stringify(firstLines(run.stderr, 2))}`)
	}
}

function printSetup(runnableCount, skippedCount) {
	console.log(`dsh-content-guard E2E  (dsh ${setupInfo.dshVersion})`)
	console.log(`  install : ${setupInfo.dshInstall}`)
	console.log(`  isolated: ${BASE}`)
	console.log(`  guard   : ${setupInfo.guard.kind} (row id=${setupInfo.guard.rowId})`)
	console.log(
		`  scenarios: ${runnableCount} run${skippedCount === 0 ? '' : ` + ${skippedCount} real-plugin-only skipped (stub mode)`}`,
	)
	console.log('')
}

function printScenario(evidence, index, total) {
	const { scenario, run } = evidence
	console.log(`[${index}/${total}] ${scenario.title}`)
	console.log(`      cmd     : ${commandLine(run.args)}`)
	console.log(`      exit    : ${run.status}${run.signal ? ` (signal ${run.signal})` : ''}  (${run.durationMs} ms)`)
	const stderrLine = run.stderr
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)[0]
	if (stderrLine !== undefined) console.log(`      stderr  : ${stderrLine}`)
	console.log(`      trace   : ${evidence.trace.join(' ; ') || '(empty)'}`)
	console.log(`      session : ${evidence.session.found ? `${evidence.session.path} (${evidence.session.types.length} events)` : 'NOT FOUND'}`)
	console.log('')
}

function printSummary(skipped = []) {
	const failed = checks.filter((entry) => !entry.ok)
	const byScenario = new Map()
	for (const entry of checks) {
		if (!byScenario.has(entry.scenario)) byScenario.set(entry.scenario, [])
		byScenario.get(entry.scenario).push(entry)
	}
	console.log('===============================================================')
	for (const [scope, entries] of byScenario) {
		const bad = entries.filter((entry) => !entry.ok)
		const status = bad.length === 0 ? 'PASS' : 'FAIL'
		console.log(`${status}  ${scope}  (${entries.length - bad.length}/${entries.length} checks)`)
		for (const entry of bad) console.log(`      ✗ ${entry.name}: ${entry.detail}`)
	}
	if (skipped.length > 0) {
		console.log('---------------------------------------------------------------')
		for (const { scenario, reason } of skipped) console.log(`SKIP  ${scenario.id}  (${reason})`)
	}
	console.log('===============================================================')
	console.log(`artifacts: ${BASE}`)
	if (failed.length === 0) {
		const skipNote = skipped.length === 0 ? '' : `, ${skipped.length} real-plugin-only scenario(s) skipped`
		console.log(`RESULT: PASS — ${checks.length} checks across ${byScenario.size} scopes${skipNote}`)
		return true
	}
	console.log(`RESULT: FAIL — ${failed.length}/${checks.length} checks failed`)
	return false
}

function main() {
	setup()

	const skipped = []
	const runnable = []
	for (const scenario of SCENARIOS) {
		if (scenario.realOnly !== undefined && setupInfo.guard.isStub) skipped.push({ scenario, reason: scenario.realOnly })
		else runnable.push(scenario)
	}
	printSetup(runnable.length, skipped.length)
	const evidenceList = []
	runnable.forEach((scenario, index) => {
		const evidence = runScenario(scenario)
		evidenceList.push(evidence)
		printScenario(evidence, index + 1, runnable.length)
	})
	const ok = printSummary(skipped)
	if (removeArtifacts && ok) rmSync(BASE, { recursive: true, force: true })
	process.exit(ok ? 0 : 1)
}

main()
