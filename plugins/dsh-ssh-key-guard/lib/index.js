import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'

export const name = 'ssh-key-guard'

export const inject = ['systemPrompt', 'skills']

const SECTION_NAME = 'security:ssh-key-guard'

const SECTION_ORDER = 10150
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_RULES_PATH = join(PACKAGE_DIR, 'rules.md')

const SKILL_NAME = 'ssh-agent-discovery'
const SKILL_PATH = join(PACKAGE_DIR, 'skills', `${SKILL_NAME}.md`)
const SKILL_DESCRIPTION =
	'扫描本机正在运行的 ssh-agent，验证并提取可用的 socket 路径（SSH_AUTH_SOCK），不要直接依赖可能失效的环境变量。当 SSH_AUTH_SOCK 为空、失效或 SSH 报 Permission denied (publickey) 时使用。'
const SKILL_WHEN_TO_USE =
	'需要 ssh / scp / sftp / git 通过 ssh-agent 认证，而环境变量 SSH_AUTH_SOCK 为空、已失效或不确定时；或远程访问报 Permission denied (publickey)。'
const DEFAULT_SSH_CONFIG_PATH = join(homedir(), '.ssh', 'config')
const MAX_ALIASES = 64

const SUPPORTED_COMMANDS = ['ssh', 'scp', 'sftp']

const DEFAULT_COMMANDS = ['ssh', 'scp']

const FORCE_CONFIG_PATH_PATTERN = /^(|\/[^\s~$`{}]*)$/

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
	const settings = {
		rulesPath: normalizeFilePath(config.rulesPath, DEFAULT_RULES_PATH, 'rulesPath'),
		sshConfigPath: normalizeFilePath(config.sshConfigPath, DEFAULT_SSH_CONFIG_PATH, 'sshConfigPath'),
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

function normalizeFilePath(value, fallback, key) {
	if (value === undefined || value === null) return fallback
	const plain = readVolatile(value)
	if (plain === undefined || plain === null) return fallback
	if (typeof plain !== 'string') throw new Error(`ssh-key-guard: ${key} 必须是字符串`)
	const trimmed = plain.trim()
	return trimmed === '' ? fallback : resolve(PACKAGE_DIR, trimmed)
}

function normalizeForceConfigPath(value) {
	if (value === undefined || value === null) return ''
	if (typeof value !== 'string') throw new Error('ssh-key-guard: forceConfigPath 必须是字符串')
	const trimmed = value.trim()
	if (trimmed === '') return ''
	if (!isAbsolute(trimmed)) {
		throw new Error('ssh-key-guard: forceConfigPath 必须是绝对路径（不允许 `~` 展开、相对路径、变量或拼接）')
	}
	if (!FORCE_CONFIG_PATH_PATTERN.test(trimmed)) {
		throw new Error('ssh-key-guard: forceConfigPath 不能包含 `~`、`$`、反引号、花括号或空白字符')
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
	ctx.effect(
		() =>
			ctx.systemPrompt.section({
				name: SECTION_NAME,
				order: SECTION_ORDER,

				interpolate: false,
				text: () => renderRules(settings),
			}),
		'ssh-key-guard.section()',
	)
	ctx.effect(
		() => registerAgentSkill(ctx),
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

function renderRules(settings) {
	let live
	try {
		live = readLiveSettings(settings)
	} catch (error) {
		return invalidConfigRules(error)
	}
	let template
	try {
		template = readFileSync(settings.rulesPath, 'utf8')
	} catch {
		return fallbackRules(settings, live)
	}
	const replacements = {
		'{{COMMANDS}}': formatCommands(live.commands),
		'{{COMMAND_EXAMPLES}}': commandExamples(live.commands),
		'{{FORCE_CONFIG_NOTE}}': forceConfigNote(live.forceConfigPath, live.commands),
		'{{SSH_AGENT_NOTE}}': sshAgentNote(live.forceConfigPath),
		'{{SSH_CONFIG_PATH}}': `\`${settings.sshConfigPath}\``,
		'{{ALIASES}}': aliasTable(settings.sshConfigPath, live.commands),
	}

	let text = template
	for (const [placeholder, value] of Object.entries(replacements)) {
		text = text.replaceAll(placeholder, () => value)
	}
	return text
}

function fallbackRules(settings, live) {
	const flagNote = live.forceConfigPath === '' ? '（`-F` 一律禁止）' : `（\`-F\` 只允许 \`${live.forceConfigPath}\`）`
	const agentNote =
		live.forceConfigPath === ''
			? ''
			: '\n- 认证走 ssh-agent：不要假设 `SSH_AUTH_SOCK` 已设置或仍然有效；先加载 `ssh-agent-discovery` skill 扫描正在运行的 ssh-agent 并提取 socket；同一次 bash 调用内用 `SSH_AUTH_SOCK=<路径>` 执行远程命令；不要读取/导出私钥，不要执行 `ssh-add`（`ssh-add -l` 探测例外，输出必须丢弃）。'
	return `# 安全规则缺失（fail-safe）

SSH 密钥安全规则文件当前不可读（\`${settings.rulesPath}\`）。在规则恢复前：

- 禁止读取 \`~/.ssh\` 下的任何文件，禁止把密钥内容写入任何位置；
- 除 ${formatCommands(live.commands)} 访问「授权主机」表中的别名外，禁止任何远程访问${flagNote}；无法确认别名时停止；${agentNote}
- 用户明确、具体授权时，可按 R2 例外使用 HTTP access key / API token 访问指定服务；不得读取/传递 \`~/.ssh\`、私钥或证书，不得把私钥当作 HTTP 凭据；\`ssh\` / \`scp\` / \`sftp\` 的授权主机与 \`-F\` 限制不变。
- 停止并向用户报告「SSH 安全规则文件缺失」。
`
}

function invalidConfigRules(error) {
	const reason = error instanceof Error ? error.message : String(error)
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
	return [
		`\`-F\` 参数**只允许**这一个固定字面量：\`${forceConfigPath}\`，且只能出现在别名之前（可与上面任一命令组合）。`,
		'禁止写成其它路径、`~` 展开、相对路径、变量/拼接/命令替换。',
		`本会话的**每次**远程访问都必须带上 \`-F ${forceConfigPath}\`，不要省略、也不要换成其它配置文件：`,
		...commands.map((command) => `- ${forceConfigExample(command, forceConfigPath)}`),
	].join('\n')
}

function forceConfigExample(command, forceConfigPath) {
	if (command === 'ssh') return `\`ssh -F ${forceConfigPath} <别名> <远程命令>\``
	if (command === 'scp') return `\`scp -F ${forceConfigPath} <本地路径> <别名>:<远程路径>\`（或反向）`
	if (command === 'sftp') return `\`sftp -F ${forceConfigPath} <别名>\``
	return `\`${command} -F ${forceConfigPath} ...\``
}

function sshAgentNote(forceConfigPath) {
	if (forceConfigPath === '') return ''
	return [
		'远程认证使用 ssh-agent 的 socket：**不要假设**环境变量 `SSH_AUTH_SOCK` 已设置或仍然有效。',
		'需要认证时，先加载 `ssh-agent-discovery` skill，按其中的脚本扫描本机正在运行的 ssh-agent，验证并提取可用的 socket 路径。',
		'每次 `bash` 调用都是新 shell：把 socket 与远程命令放在同一次调用里，或在命令前显式加 `SSH_AUTH_SOCK=<路径>`；单独 `export` 不会跨调用保留。',
		'只允许用 `ssh-add -l`（输出丢弃、只看退出码）探测 socket；不要读取、复制、粘贴或导出任何私钥或证书内容，也不要用 `-i` / `-o IdentityFile=` 代替。',
		'不要在 agent 内执行其它 `ssh-add` 子命令、`ssh-keygen` 或读取密钥文件；找不到可用 socket 或认证失败时停止，并请用户在其自己的终端处理（例如 `eval $(ssh-agent) && ssh-add`）。',
	].join('\n')
}

function aliasTable(sshConfigPath, commands) {
	const aliases = discoverAliases(sshConfigPath)
	const allowed = commands.join(' / ')
	if (aliases.length === 0) {
		return `_（\`${sshConfigPath}\` 中当前没有可用别名：任何远程访问都必须先停止并请用户授权。）_`
	}
	return ['| 别名 | 允许操作 |', '|---|---|', ...aliases.map((alias) => `| \`${alias}\` | ${allowed} |`)].join('\n')
}

export function discoverAliases(sshConfigPath) {
	let text
	try {
		text = readFileSync(sshConfigPath, 'utf8')
	} catch {
		return []
	}
	const seen = new Set()
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.split('#')[0].trim()
		if (line === '') continue
		const match = /^Host\s+(.+)$/i.exec(line)
		if (match === null) continue
		for (const token of match[1].split(/\s+/)) {
			if (token === '' || /[*?!]/.test(token)) continue
			if (seen.size >= MAX_ALIASES) return [...seen]
			seen.add(token)
		}
	}
	return [...seen]
}
