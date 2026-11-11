import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import z from '@deepseek-ai/schemastery'

export const name = 'ssh-key-guard'

export const inject = ['systemPrompt']

const SECTION_NAME = 'security:ssh-key-guard'

const SECTION_ORDER = 10150
const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_RULES_PATH = join(PACKAGE_DIR, 'rules.md')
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
			: '\n- 认证走 ssh-agent 的 socket（`SSH_AUTH_SOCK`）；不要读取、复制、粘贴或导出任何私钥。'
	return `# 安全规则缺失（fail-safe）

SSH 密钥安全规则文件当前不可读（\`${settings.rulesPath}\`）。在规则恢复前：

- 禁止读取 \`~/.ssh\` 下的任何文件，禁止把密钥内容写入任何位置；
- 除 ${formatCommands(live.commands)} 访问「授权主机」表中的别名外，禁止任何远程访问${flagNote}；无法确认别名时停止；${agentNote}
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
		'远程认证可使用 ssh-agent 的 socket（环境变量 `SSH_AUTH_SOCK`，若宿主环境提供了它）：',
		'`-F` 只指定 SSH 配置文件，不改变认证方式；不要读取、复制、粘贴、导出任何私钥或证书内容，',
		'也不要用 `-i` / `-o IdentityFile=` 代替。',
		'可用 `test -n "$SSH_AUTH_SOCK"` 确认 socket 是否存在；认证失败时停止，',
		'并请用户在其自己的终端处理（例如 `ssh-add`），不要在 agent 内执行 `ssh-add`、`ssh-keygen` 或读取密钥文件。',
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
