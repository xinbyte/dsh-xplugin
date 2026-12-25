import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse as parsePath, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'
import { createAgentLinkManager, defaultAgentLinkPath } from './agent-probe.js'

export const name = 'ssh-key-guard'

export const inject = ['systemPrompt', 'skills']

const SECTION_NAME = 'security:ssh-key-guard'

const SECTION_ORDER = 10150
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_RULES_PATH = join(PACKAGE_DIR, 'rules.md')

const SKILL_NAME = 'ssh-agent-discovery'
const SKILL_PATH = join(PACKAGE_DIR, 'skills', `${SKILL_NAME}.md`)
const SKILL_DESCRIPTION =
	'扫描本机正在运行的 ssh-agent 与 gpg-agent（enable-ssh-support）的 SSH socket，验证并提取可用的 socket 路径（SSH_AUTH_SOCK），不要直接依赖可能失效的环境变量。当 SSH_AUTH_SOCK 为空、失效或 SSH 报 Permission denied (publickey) 时使用。'
const SKILL_WHEN_TO_USE =
	'需要 ssh / scp / sftp / git 通过 ssh-agent 或 gpg-agent 的 SSH socket 认证，而环境变量 SSH_AUTH_SOCK 为空、已失效或不确定时；或远程访问报 Permission denied (publickey)。'
const DEFAULT_SSH_CONFIG_PATH = join(homedir(), '.ssh', 'config')
const MAX_ALIASES = 64
const MAX_INCLUDE_DEPTH = 8
const MAX_INCLUDE_FILES = 64
const MAX_GLOB_CANDIDATES = 1024
const FILE_CACHE_LIMIT = 128

const SUPPORTED_COMMANDS = ['ssh', 'scp', 'sftp']

const DEFAULT_COMMANDS = ['ssh', 'scp']

const FORCE_CONFIG_PATH_PATTERN = /^(|\/[A-Za-z0-9._/-]+)$/
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

const CONFIG_KEYS = ['rulesPath', 'sshConfigPath', 'forceConfigPath', 'allowedCommands']

export const Config = z.object({
	rulesPath: z.string().default(''),
	sshConfigPath: z.string().default(''),
	forceConfigPath: z
		.string()
		.pattern(FORCE_CONFIG_PATH_PATTERN)
		.default('')
		.volatile(),
	allowedCommands: z
		.array(z.union(['ssh', 'scp', 'sftp']))
		.min(1)
		.default([...DEFAULT_COMMANDS])
		.volatile(),
})

function readVolatile(value) {
	if (value === undefined || value === null) return undefined
	if (typeof value === 'object' && typeof value.get === 'function') {
		const snapshot = value.get()
		return snapshot === undefined ? undefined : snapshot
	}
	return value
}

function normalizeConfig(config = {}) {
	if (config === null || config === undefined) config = {}
	if (typeof config !== 'object' || Array.isArray(config)) {
		throw new Error('ssh-key-guard: 配置必须是一个对象')
	}
	for (const key of Object.keys(config)) {
		if (!CONFIG_KEYS.includes(key)) {
			throw new Error(`ssh-key-guard: 未知配置项 ${key}（可用：${CONFIG_KEYS.join('、')}）`)
		}
	}
	const rawSshConfigPath = readVolatile(config.sshConfigPath)
	const explicitSshConfigPath = typeof rawSshConfigPath === 'string' && rawSshConfigPath.trim() !== ''
	const settings = {
		rulesPath: normalizeFilePath(config.rulesPath, DEFAULT_RULES_PATH, 'rulesPath', PACKAGE_DIR),
		sshConfigPath: normalizeSshConfigPath(config.sshConfigPath, DEFAULT_SSH_CONFIG_PATH),
		explicitSshConfigPath,
		forceConfigPath: config.forceConfigPath,
		allowedCommands: config.allowedCommands,
	}

	readLiveSettings(settings)
	return settings
}

export function readLiveSettings(settings) {
	return {
		commands: normalizeCommands(readVolatile(settings.allowedCommands)),
		forceConfigPath: normalizeForceConfigPath(readVolatile(settings.forceConfigPath)),
	}
}

function normalizeFilePath(value, fallback, key, baseDir = PACKAGE_DIR) {
	if (value === undefined || value === null) return fallback
	const plain = readVolatile(value)
	if (plain === undefined || plain === null) return fallback
	if (typeof plain !== 'string') throw new Error(`ssh-key-guard: ${key} 必须是字符串`)
	const trimmed = plain.trim()
	return trimmed === '' ? fallback : resolve(baseDir, trimmed)
}

function normalizeSshConfigPath(value, fallback) {
	if (value === undefined || value === null) return fallback
	const plain = readVolatile(value)
	if (plain === undefined || plain === null) return fallback
	if (typeof plain !== 'string') throw new Error('ssh-key-guard: sshConfigPath 必须是字符串')
	const trimmed = plain.trim()
	if (trimmed === '') return fallback
	const home = resolveHome() ?? homedir()
	if (trimmed === '~') return home
	if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) return join(home, trimmed.slice(2))
	return isAbsolute(trimmed) ? trimmed : resolve(home, trimmed)
}

function hasParentTraversal(filePath) {
	return filePath.split('/').includes('..')
}

function normalizeForceConfigPath(value) {
	if (value === undefined || value === null) return ''
	if (typeof value !== 'string') throw new Error('ssh-key-guard: forceConfigPath 必须是字符串')
	const trimmed = value.trim()
	if (trimmed === '') return ''
	if (CONTROL_CHAR_RE.test(trimmed)) {
		throw new Error('ssh-key-guard: forceConfigPath 不能包含控制字符')
	}
	if (!isAbsolute(trimmed)) {
		throw new Error('ssh-key-guard: forceConfigPath 必须是绝对路径（不允许 `~` 展开、相对路径、变量或拼接）')
	}
	if (!FORCE_CONFIG_PATH_PATTERN.test(trimmed) || hasParentTraversal(trimmed)) {
		throw new Error('ssh-key-guard: forceConfigPath 不能包含 `..`、`~`、`$`、反引号、花括号、空白或非法字符（仅允许 /A-Za-z0-9._-）')
	}
	return trimmed
}

function normalizeCommands(value) {
	if (value === undefined || value === null) return [...DEFAULT_COMMANDS]
	if (!Array.isArray(value)) throw new Error('ssh-key-guard: allowedCommands 必须是字符串数组')
	const commands = []
	for (const item of value) {
		if (typeof item !== 'string') throw new Error('ssh-key-guard: allowedCommands 的每一项都必须是字符串')
		const command = item.trim().toLowerCase()
		if (!SUPPORTED_COMMANDS.includes(command)) {
			throw new Error(`ssh-key-guard: 不支持的命令 ${item}（可选：${SUPPORTED_COMMANDS.join('、')}）`)
		}
		if (!commands.includes(command)) commands.push(command)
	}
	if (commands.length === 0) throw new Error('ssh-key-guard: allowedCommands 至少要包含一个命令')
	return commands
}

export function apply(ctx, config = {}) {
	const settings = normalizeConfig(config)
	const agentLink = createAgentLinkManager({ linkPath: defaultAgentLinkPath() })
	ctx.effect(
		() =>
			ctx.systemPrompt.section({
				name: SECTION_NAME,
				order: SECTION_ORDER,

				interpolate: false,
				text: () => renderRules(settings, agentLink),
			}),
		'ssh-key-guard.section()',
	)
	ctx.effect(
		() => {
			agentLink.refresh().catch(() => {})
			const disposeSkill = registerAgentSkill(ctx)
			return () => {
				disposeSkill?.()
				agentLink.dispose()
			}
		},
		'ssh-key-guard: ssh-agent skill',
	)
}

function registerAgentSkill(ctx) {
	let content
	try {
		content = readFileSync(SKILL_PATH, 'utf8')
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error)
		ctx.logger?.warn?.(`ssh-key-guard: 无法读取 ssh-agent skill（${SKILL_PATH}）：${reason}`)
		return () => {}
	}
	return ctx.skills.register({
		name: SKILL_NAME,
		description: SKILL_DESCRIPTION,
		whenToUse: SKILL_WHEN_TO_USE,
		content,
		source: 'runtime',
	})
}

function effectiveSshConfigPath(settings, live) {
	if (settings.explicitSshConfigPath) return settings.sshConfigPath
	return live.forceConfigPath || DEFAULT_SSH_CONFIG_PATH
}

function renderRules(settings, agentLink) {
	let live
	try {
		live = readLiveSettings(settings)
	} catch (error) {
		return invalidConfigRules(error)
	}
	const sshConfigPath = effectiveSshConfigPath(settings, live)
	const template = readCachedText(settings.rulesPath)
	const inspection = inspectSshConfig(sshConfigPath)
	const agentSnapshot = live.forceConfigPath !== '' && agentLink ? agentLink.getSnapshot() : null
	if (template === null) {
		return fallbackRules(settings, live, inspection, agentSnapshot)
	}
	const replacements = {
		'{{COMMANDS}}': formatCommands(live.commands),
		'{{COMMAND_EXAMPLES}}': commandExamples(live.commands),
		'{{FORCE_CONFIG_NOTE}}': forceConfigNote(live.forceConfigPath, live.commands),
		'{{SSH_AGENT_NOTE}}': sshAgentNote(live.forceConfigPath, inspection, agentSnapshot),
		'{{SSH_CONFIG_PATH}}': formatCodeSpan(sshConfigPath),
		'{{ALIASES}}': aliasTable(sshConfigPath, live.commands, inspection.aliases),
	}

	// 单遍替换：配置/路径值里出现的 {{...}} 保持字面量，不会被已替换内容再次展开。
	return template.replace(/\{\{([A-Z0-9_]+)\}\}/g, (match, key) => {
		const value = replacements[`{{${key}}}`]
		return value === undefined ? match : value
	})
}

function fallbackRules(settings, live, inspection, agentSnapshot) {
	const flagNote = live.forceConfigPath === '' ? '（`-F` 一律禁止）' : `（\`-F\` 只允许 ${formatCodeSpan(live.forceConfigPath)}）`
	const linkHint = agentSnapshot?.linkPath || defaultAgentLinkPath()
	const agentNote =
		live.forceConfigPath === ''
			? ''
			: inspection?.hasIdentityAgent
				? `\n- 认证走 ssh-agent / gpg-agent（\`ssh_config\` 已配置全局一致的 \`IdentityAgent ${sanitizeInlineText(inspection.identityAgent)}\`，可直接远程访问；失败时再加载 \`ssh-agent-discovery\` skill 排查）。`
				: agentSnapshot?.status === 'error'
					? `\n- 插件维护固定 ssh-agent 软链失败（${sanitizeInlineText(agentSnapshot.error || 'unknown error')}），请加载 \`ssh-agent-discovery\` skill 查找可用的 \`SSH_AUTH_SOCK\`。不要读取/导出私钥，不要执行 \`ssh-add\`（\`ssh-add -l >/dev/null 2>&1\` 探测例外）。`
					: `\n- 认证走 ssh-agent / gpg-agent：优先使用插件维护的固定 socket 软链 ${formatCodeSpan(`SSH_AUTH_SOCK=${linkHint}`)}（与远程命令放在同一次 bash 调用中；gpg-agent 需开启 \`enable-ssh-support\`）；失败时再加载 \`ssh-agent-discovery\` skill 排查。不要读取/导出私钥，不要执行 \`ssh-add\`（\`ssh-add -l >/dev/null 2>&1\` 探测例外）。`
	return `# 安全规则缺失（fail-safe）

SSH 密钥安全规则文件当前不可读（${formatCodeSpan(settings.rulesPath)}）。在规则恢复前：

- 禁止读取 \`~/.ssh\` 下的任何文件，禁止把密钥内容写入任何位置；
- 除 ${formatCommands(live.commands)} 访问「授权主机」表中的别名外，禁止任何远程访问${flagNote}；无法确认别名时停止；${agentNote}
- 停止并向用户报告「SSH 安全规则文件缺失」。
`
}

function invalidConfigRules(error) {
	const reason = sanitizeInlineText(error instanceof Error ? error.message : String(error))
	return `# 安全规则：SSH 密钥与远程访问（插件配置无效，fail-closed）

当前 dsh-ssh-key-guard 的配置无效，已按最严格策略处理：**禁止任何远程访问**。

- 原因：${reason}
- 修复：在插件配置中重新设置 \`allowedCommands\`（ssh/scp/sftp 的非空子集）与
  \`forceConfigPath\`（留空 = 禁止 \`-F\`，非空 = 绝对路径），保存后立即生效。
- 在修复前：禁止读取 \`~/.ssh\` 下的任何文件；禁止任何远程访问；遇到需要远程访问的任务，
  停止并请用户修复插件配置。
`
}

function formatCommands(commands) {
	return commands.map((command) => `\`${command}\``).join(' / ')
}

function commandExamples(commands) {
	const lines = {
		ssh: '- `ssh <别名> <远程命令>`',
		scp: '- `scp <本地路径> <别名>:<远程路径>`，或反向 `scp <别名>:<远程路径> <本地路径>`',
		sftp: '- `sftp <别名>`',
	}
	return commands.map((command) => lines[command]).join('\n')
}

function forceConfigNote(forceConfigPath, commands) {
	if (forceConfigPath === '') {
		return `本插件未配置 \`-F\` 路径：\`-F\`（以及其它指定配置文件/身份文件的参数）一律禁止；${formatCommands(commands)} 使用默认配置。`
	}
	const safePath = sanitizeInlineText(forceConfigPath)
	return [
		`\`-F\` 参数**只允许**这一个固定字面量：${formatCodeSpan(safePath)}，且只能出现在别名之前（可与上面任一命令组合）。`,
		'禁止写成其它路径、`~` 展开、相对路径、变量/拼接/命令替换。',
		`本会话的**每次**远程访问都必须带上 ${formatCodeSpan(`-F ${safePath}`)}，不要省略、也不要换成其它配置文件：`,
		...commands.map((command) => `- ${forceConfigExample(command, safePath)}`),
	].join('\n')
}

function forceConfigExample(command, forceConfigPath) {
	if (command === 'ssh') return formatCodeSpan(`ssh -F ${forceConfigPath} <别名> <远程命令>`)
	if (command === 'scp') return `${formatCodeSpan(`scp -F ${forceConfigPath} <本地路径> <别名>:<远程路径>`)}（或反向）`
	if (command === 'sftp') return formatCodeSpan(`sftp -F ${forceConfigPath} <别名>`)
	return formatCodeSpan(`${command} -F ${forceConfigPath} ...`)
}

function sshAgentNote(forceConfigPath, inspection, agentSnapshot) {
	if (forceConfigPath === '') return ''
	const statusLines = []
	if (agentSnapshot?.status === 'idle') {
		statusLines.push('- 当前检测到的 ssh-agent / gpg-agent 暂无已加载身份，如认证失败请用户在其终端执行 `ssh-add`（gpg-agent 需开启 `enable-ssh-support` 并加载对应密钥）。')
	} else if (agentSnapshot?.status === 'missing') {
		statusLines.push('- 当前未检测到活跃的 ssh-agent / gpg-agent（SSH socket），如认证失败请用户在其终端执行 `eval $(ssh-agent) && ssh-add`，或启动带 `enable-ssh-support` 的 gpg-agent。')
	}
	if ((agentSnapshot?.candidateCount ?? 0) > 1) {
		statusLines.push(`- 检测到 ${agentSnapshot.candidateCount} 个活跃 ssh-agent / gpg-agent，若目标主机认证失败请加载 \`ssh-agent-discovery\` skill 排查对应 socket。`)
	}
	const statusSuffix = statusLines.length > 0 ? `\n${statusLines.join('\n')}` : ''

	if (inspection?.hasIdentityAgent === true) {
		return [
			`远程认证由 \`ssh_config\` 的 \`IdentityAgent\`（${formatCodeSpan(inspection.identityAgent)}）全局托管：无需设置 \`SSH_AUTH_SOCK\`，直接执行 \`-F\` 命令即可。`,
			'禁止读取/导出私钥，禁止 `-i` / `-o IdentityFile=` 或其它 `ssh-add` 子命令；认证失败时再加载 `ssh-agent-discovery` skill 排查。',
		].join('\n') + statusSuffix
	}
	if (agentSnapshot?.status === 'error') {
		return [
			`插件维护固定 ssh-agent 软链失败（${sanitizeInlineText(agentSnapshot.error || 'unknown error')}），请勿依赖 ${formatCodeSpan(agentSnapshot.linkPath || defaultAgentLinkPath())}。`,
			'请先加载 `ssh-agent-discovery` skill 查找可用的 `SSH_AUTH_SOCK`，再将其与远程命令放在同一次 `bash` 调用中执行。',
			'禁止读取/导出私钥，禁止 `-i` / `-o IdentityFile=` 或其它 `ssh-add` 子命令（仅允许 `ssh-add -l >/dev/null 2>&1` 探测退出码）。',
		].join('\n') + statusSuffix
	}
	const linkPath = agentSnapshot?.linkPath || defaultAgentLinkPath()
	const kindLine =
		agentSnapshot?.agentKind === 'gpg-agent'
			? [`当前固定软链指向 gpg-agent（enable-ssh-support）提供的 SSH socket。`]
			: []
	return [
		`远程认证使用插件自动维护的固定 ssh-agent 软链：${formatCodeSpan(linkPath)}（该路径在 ssh-agent 重启后保持不变；不修改宿主 \`process.env\`）。`,
		...kindLine,
		'该软链遵循 OpenSSH ssh-agent 协议，自动探测 ssh-agent 与 gpg-agent 的 `S.gpg-agent.ssh` socket 并优先选择已加载身份的 agent。',
		`每次 \`bash\` 调用都是新 shell：在远程命令前直接加 ${formatCodeSpan(`SSH_AUTH_SOCK=${linkPath}`)}（同一次调用内执行），不需要再手动扫描进程。`,
		'禁止读取/导出私钥，禁止 `-i` / `-o IdentityFile=` 或其它 `ssh-add` 子命令（仅允许 `ssh-add -l >/dev/null 2>&1` 探测退出码）；仅当固定软链认证失败时再加载 `ssh-agent-discovery` skill 应急排查。',
	].join('\n') + statusSuffix
}

function aliasTable(sshConfigPath, commands, precomputedAliases) {
	const aliases = Array.isArray(precomputedAliases) ? precomputedAliases : discoverAliases(sshConfigPath)
	const allowed = commands.join(' / ')
	if (aliases.length === 0) {
		return `_（${formatCodeSpan(sshConfigPath)} 中当前没有可用别名：任何远程访问都必须先停止并请用户授权。）_`
	}
	return ['| 别名 | 允许操作 |', '|---|---|', ...aliases.map((alias) => `| ${formatAliasCell(alias)} | ${allowed} |`)].join('\n')
}

// 把任意值压成单行纯文本，避免换行/控制字符破坏提示词结构。
function sanitizeInlineText(value) {
	return String(value)
		.replace(/[\r\n\t\u0085\u2028\u2029]+/g, ' ')
		.replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
}

// 动态选择反引号围栏，值里含反引号时也不会提前闭合行内代码。
function formatCodeSpan(value, { table = false } = {}) {
	let text = sanitizeInlineText(value)
	if (table) text = text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|')
	let fenceLength = 1
	for (const run of text.match(/`+/g) ?? []) {
		fenceLength = Math.max(fenceLength, run.length + 1)
	}
	const fence = '`'.repeat(fenceLength)
	const padded =
		text.startsWith('`') || text.endsWith('`') || text.startsWith(' ') || text.endsWith(' ')
	return padded ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

function formatAliasCell(alias) {
	return formatCodeSpan(alias, { table: true })
}

function compareStrings(a, b) {
	return a < b ? -1 : a > b ? 1 : 0
}

// 基于 stat 签名（mtime/ctime/size/inode）缓存文件文本。每次读取前都会重新 stat：
// 内容变化自动失效，文件被删除/不可读时立即回退（不返回过期缓存）。
// 某些文件系统的时间戳粒度约 1ms，最近修改的文件不信任签名，直接重读以覆盖同一毫秒内的等长覆写。
const RAPID_EDIT_WINDOW_MS = 2000
const fileTextCache = new Map()
const sshAliasFileCache = new Map()

function statSignature(stat) {
	return `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`
}

function lruSet(map, key, value, limit) {
	if (map.has(key)) map.delete(key)
	map.set(key, value)
	while (map.size > limit) {
		const oldest = map.keys().next()
		if (oldest.done) break
		map.delete(oldest.value)
	}
}

function readCachedText(filePath) {
	let stat
	try {
		stat = statSync(filePath)
	} catch {
		fileTextCache.delete(filePath)
		return null
	}
	if (!stat.isFile()) {
		fileTextCache.delete(filePath)
		return null
	}
	const signature = statSignature(stat)
	const cached = fileTextCache.get(filePath)
	const recentlyModified = Date.now() - stat.mtimeMs < RAPID_EDIT_WINDOW_MS
	if (cached !== undefined && cached.signature === signature && !recentlyModified) {
		lruSet(fileTextCache, filePath, cached, FILE_CACHE_LIMIT)
		return cached.content
	}
	let content
	try {
		content = readFileSync(filePath, 'utf8')
	} catch {
		fileTextCache.delete(filePath)
		return null
	}
	lruSet(fileTextCache, filePath, { signature, content }, FILE_CACHE_LIMIT)
	return content
}

function stripUnquotedComment(raw) {
	let quote = null
	for (let i = 0; i < raw.length; i += 1) {
		const char = raw[i]
		if (quote !== null) {
			if (char === '\\' && quote === '"' && i + 1 < raw.length) {
				i += 1
				continue
			}
			if (char === quote) quote = null
			continue
		}
		if (char === '"' || char === "'") {
			quote = char
			continue
		}
		if (char === '#') return raw.slice(0, i)
	}
	return raw
}

function parseDirective(line) {
	const match = /^([A-Za-z][A-Za-z0-9]*)(?:\s*=\s*|\s+)(.+)$/.exec(line)
	if (match === null) return null
	return { key: match[1].toLowerCase(), value: match[2].trim() }
}

function extractMatchHosts(value) {
	const args = splitQuotedArgs(value)
	const hosts = []
	for (let i = 0; i < args.length; i += 1) {
		const raw = args[i]
		const token = raw.toLowerCase()
		let patternSpec = null
		if (token === 'host' && i + 1 < args.length) {
			patternSpec = args[i + 1]
			i += 1
		} else if (token.startsWith('host=') && raw.length > 5) {
			patternSpec = raw.slice(5)
		}
		if (patternSpec !== null) {
			const patterns = patternSpec.split(',')
			for (const part of patterns) {
				const trimmed = part.trim()
				if (trimmed === '' || /[*?!]/.test(trimmed)) continue
				hosts.push(trimmed)
			}
		}
	}
	return hosts
}

function readParsedSshFile(filePath) {
	let stat
	try {
		stat = statSync(filePath)
	} catch {
		sshAliasFileCache.delete(filePath)
		return null
	}
	if (!stat.isFile()) {
		sshAliasFileCache.delete(filePath)
		return null
	}
	const signature = statSignature(stat)
	const cached = sshAliasFileCache.get(filePath)
	const recentlyModified = Date.now() - stat.mtimeMs < RAPID_EDIT_WINDOW_MS
	if (cached !== undefined && cached.signature === signature && !recentlyModified) {
		lruSet(sshAliasFileCache, filePath, cached, FILE_CACHE_LIMIT)
		return cached
	}
	let text
	try {
		text = readFileSync(filePath, 'utf8')
	} catch {
		sshAliasFileCache.delete(filePath)
		return null
	}
	const aliases = []
	const includes = []
	let globalIdentityAgent = null
	const scopedIdentityAgents = []
	let scopeKind = 'global'
	let scopeHosts = []
	const hardening = {
		batchMode: false,
		identitiesOnly: false,
		forwardAgentNo: false,
		clearAllForwardings: false,
		permitLocalCommandNo: false,
	}
	for (const raw of text.split(/\r?\n/)) {
		const line = stripUnquotedComment(raw).trim()
		if (line === '') continue
		const directive = parseDirective(line)
		if (directive === null) continue
		const { key, value } = directive
		if (key === 'include') {
			for (const pattern of splitQuotedArgs(value)) includes.push(pattern)
			continue
		}
		if (key === 'host') {
			const tokens = splitQuotedArgs(value).filter((token) => token !== '')
			const literalHosts = tokens.filter((token) => !/[*?!]/.test(token))
			for (const token of literalHosts) aliases.push(token)
			scopeKind = tokens.some((token) => token === '*') ? 'wildcard' : 'host'
			scopeHosts = literalHosts
			continue
		}
		if (key === 'match') {
			const hosts = extractMatchHosts(value)
			for (const host of hosts) aliases.push(host)
			const matchTokens = splitQuotedArgs(value).map((token) => token.toLowerCase())
			scopeKind = matchTokens.length === 1 && matchTokens[0] === 'all' ? 'wildcard' : 'host'
			scopeHosts = hosts
			continue
		}
		if (key === 'identityagent') {
			const first = splitQuotedArgs(value)[0] ?? ''
			if (first !== '') {
				if (scopeKind === 'global' || scopeKind === 'wildcard') {
					if (globalIdentityAgent === null) globalIdentityAgent = first
				} else {
					scopedIdentityAgents.push({ hosts: [...scopeHosts], value: first })
				}
			}
			continue
		}
		const lowerVal = (splitQuotedArgs(value)[0] ?? value).toLowerCase()
		if (key === 'batchmode' && lowerVal === 'yes') hardening.batchMode = true
		else if (key === 'identitiesonly' && lowerVal === 'yes') hardening.identitiesOnly = true
		else if (key === 'forwardagent' && lowerVal === 'no') hardening.forwardAgentNo = true
		else if (key === 'clearallforwardings' && lowerVal === 'yes') hardening.clearAllForwardings = true
		else if (key === 'permitlocalcommand' && lowerVal === 'no') hardening.permitLocalCommandNo = true
	}
	const parsed = { signature, aliases, includes, globalIdentityAgent, scopedIdentityAgents, hardening }
	lruSet(sshAliasFileCache, filePath, parsed, FILE_CACHE_LIMIT)
	return parsed
}

function pathExists(filePath) {
	try {
		statSync(filePath)
		return true
	} catch {
		return false
	}
}

function isRegularFile(filePath) {
	try {
		return statSync(filePath).isFile()
	} catch {
		return false
	}
}

export function inspectSshConfig(sshConfigPath) {
	const empty = {
		aliases: [],
		hasIdentityAgent: false,
		identityAgent: null,
		hardening: {
			batchMode: false,
			identitiesOnly: false,
			forwardAgentNo: false,
			clearAllForwardings: false,
			permitLocalCommandNo: false,
		},
	}
	if (typeof sshConfigPath !== 'string' || sshConfigPath === '') return empty
	const aliases = new Set()
	const visited = new Set()
	let processedFiles = 0
	let globalIdentityAgent = null
	const perAliasIdentityAgent = new Map()
	let hasUnattributedScopedEntry = false
	const hardening = { ...empty.hardening }

	const visit = (filePath, depth) => {
		if (depth > MAX_INCLUDE_DEPTH || processedFiles >= MAX_INCLUDE_FILES) return
		let canonical
		try {
			canonical = realpathSync(filePath)
		} catch {
			return
		}
		if (visited.has(canonical)) return
		visited.add(canonical)
		processedFiles += 1
		const parsed = readParsedSshFile(canonical)
		if (parsed === null) return
		for (const alias of parsed.aliases) aliases.add(alias)
		if (globalIdentityAgent === null && typeof parsed.globalIdentityAgent === 'string' && parsed.globalIdentityAgent !== '') {
			globalIdentityAgent = parsed.globalIdentityAgent
		}
		for (const entry of parsed.scopedIdentityAgents ?? []) {
			if (!Array.isArray(entry.hosts) || entry.hosts.length === 0) {
				hasUnattributedScopedEntry = true
				continue
			}
			for (const host of entry.hosts) {
				if (!perAliasIdentityAgent.has(host)) perAliasIdentityAgent.set(host, entry.value)
			}
		}
		if (parsed.hardening) {
			hardening.batchMode ||= parsed.hardening.batchMode
			hardening.identitiesOnly ||= parsed.hardening.identitiesOnly
			hardening.forwardAgentNo ||= parsed.hardening.forwardAgentNo
			hardening.clearAllForwardings ||= parsed.hardening.clearAllForwardings
			hardening.permitLocalCommandNo ||= parsed.hardening.permitLocalCommandNo
		}
		if (depth >= MAX_INCLUDE_DEPTH) return
		for (const pattern of parsed.includes) {
			if (processedFiles >= MAX_INCLUDE_FILES) break
			for (const target of expandIncludePattern(pattern, dirname(filePath))) {
				if (processedFiles >= MAX_INCLUDE_FILES) break
				visit(target, depth + 1)
			}
		}
	}

	visit(sshConfigPath, 0)
	const sortedAliases = [...aliases].sort(compareStrings).slice(0, MAX_ALIASES)

	// 仅当全局 IdentityAgent 生效且无任何局部覆盖为 none/不同值，或所有已发现别名一致指向同一非 none socket 时，才视为全局托管。
	let resolvedAgent = null
	if (globalIdentityAgent !== null && globalIdentityAgent.toLowerCase() !== 'none') {
		let consistent = !hasUnattributedScopedEntry
		for (const [, value] of perAliasIdentityAgent) {
			if (value.toLowerCase() === 'none' || value !== globalIdentityAgent) {
				consistent = false
				break
			}
		}
		if (consistent) resolvedAgent = globalIdentityAgent
	} else if (globalIdentityAgent === null && !hasUnattributedScopedEntry && sortedAliases.length > 0) {
		const values = sortedAliases.map((alias) => perAliasIdentityAgent.get(alias) ?? null)
		const first = values[0]
		if (first !== null && first.toLowerCase() !== 'none' && values.every((v) => v === first)) {
			resolvedAgent = first
		}
	}

	const hasIdentityAgent = resolvedAgent !== null
	return {
		aliases: sortedAliases,
		hasIdentityAgent,
		identityAgent: hasIdentityAgent ? resolvedAgent : null,
		hardening,
	}
}

export function discoverAliases(sshConfigPath) {
	return inspectSshConfig(sshConfigPath).aliases
}

function splitQuotedArgs(value) {
	const args = []
	let current = ''
	let quote = null
	let inToken = false
	for (let index = 0; index < value.length; index += 1) {
		const char = value[index]
		if (quote !== null) {
			if (char === quote) {
				quote = null
			} else if (char === '\\' && quote === '"' && index + 1 < value.length) {
				index += 1
				current += value[index]
			} else {
				current += char
			}
			continue
		}
		if (char === '"' || char === "'") {
			quote = char
			inToken = true
		} else if (/\s/.test(char)) {
			if (inToken) {
				if (current !== '') args.push(current)
				current = ''
				inToken = false
			}
		} else {
			current += char
			inToken = true
		}
	}
	// 未闭合引号视为无效 token，直接丢弃避免误授权截断别名。
	if (quote !== null) return args
	if (inToken && current !== '') args.push(current)
	return args
}

function expandIncludePattern(pattern, baseDir) {
	if (pattern === '') return []
	let value = pattern
	if (value === '~') {
		const home = resolveHome()
		if (home === null) return []
		value = home
	} else if (value.startsWith('~/') || value.startsWith('~\\')) {
		const home = resolveHome()
		if (home === null) return []
		value = join(home, value.slice(2))
	} else if (value.startsWith('~')) {
		// `~user` 需要查询系统账户，插件不做这种展开，直接忽略该 Include。
		return []
	}
	const absolute = isAbsolute(value) ? value : resolve(baseDir, value)
	if (!hasGlobMagic(absolute)) return isRegularFile(absolute) ? [absolute] : []
	return expandGlob(absolute)
}

function resolveHome() {
	try {
		return homedir()
	} catch {
		return null
	}
}

function hasGlobMagic(value) {
	return /[*?\[]/.test(value)
}

function expandGlob(pattern) {
	const root = parsePath(pattern).root
	const segments = pattern
		.slice(root.length)
		.split(/[\\/]+/)
		.filter((segment) => segment !== '')
	let candidates = [root]
	for (const segment of segments) {
		const next = []
		const magic = hasGlobMagic(segment)
		let matcher = null
		if (magic) {
			try {
				matcher = globSegmentRegExp(segment)
			} catch {
				return []
			}
		}
		for (const base of candidates) {
			if (next.length >= MAX_GLOB_CANDIDATES) break
			if (!magic) {
				const candidate = join(base, segment)
				if (pathExists(candidate)) next.push(candidate)
				continue
			}
			let names
			try {
				names = readdirSync(base)
			} catch {
				continue
			}
			names.sort(compareStrings)
			const allowDot = segment.startsWith('.')
			for (const name of names) {
				if (next.length >= MAX_GLOB_CANDIDATES) break
				if (name.startsWith('.') && !allowDot) continue
				if (matcher.test(name)) next.push(join(base, name))
			}
		}
		if (next.length === 0) return []
		candidates = next
	}
	return candidates.filter(isRegularFile).sort(compareStrings)
}

// 仅支持 OpenSSH Include 常见的单段通配：*、?、[abc]/[a-z]/[!abc]；不跨 `/`。
function globSegmentRegExp(segment) {
	let source = '^'
	for (let index = 0; index < segment.length; index += 1) {
		const char = segment[index]
		if (char === '*') {
			source += '.*'
			continue
		}
		if (char === '?') {
			source += '.'
			continue
		}
		if (char === '[') {
			const end = segment.indexOf(']', index + 1)
			if (end === -1) {
				source += '\\['
				continue
			}
			let content = segment.slice(index + 1, end)
			let negated = false
			if (content.startsWith('!') || content.startsWith('^')) {
				negated = true
				content = content.slice(1)
			}
			if (content === '') {
				source += '\\[\\]'
				index = end
				continue
			}
			const escaped = content
				.replace(/\\/g, '\\\\')
				.replace(/\]/g, '\\]')
				.replace(/\[/g, '\\[')
				.replace(/\^/g, '\\^')
			source += `[${negated ? '^' : ''}${escaped}]`
			index = end
			continue
		}
		source += char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
	}
	source += '$'
	return new RegExp(source)
}
