import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Config, apply, discoverAliases, inject, readLiveSettings } from '../lib/index.js'

const dir = mkdtempSync(join(tmpdir(), 'ssh-key-guard-'))
const sshConfig = join(dir, 'config')
writeFileSync(
	sshConfig,
	[
		'# 测试用 ssh_config',
		'Host srv-a',
		'  HostName 10.0.0.11',
		'  User deploy',
		'',
		'Host srv-b srv-b2',
		'  HostName 10.0.0.12',
		'',
		'Host *',
		'  BatchMode yes',
		'',
		'Host wild-*',
		'  User nobody',
		'',
	].join('\n'),
)

function capture(config) {
	const sections = []
	const disposals = []
	const skills = []
	const ctx = {
		systemPrompt: {
			section(section) {
				sections.push(section)
				return () => {}
			},
		},
		skills: {
			register(skill) {
				skills.push(skill)
				return () => {}
			},
		},
		effect(callback, label) {
			const dispose = callback()
			disposals.push({ label, dispose })
			return () => {}
		},
	}
	apply(ctx, config)
	return {
		sections,
		disposals,
		skills,
		section: sections.at(-1),
		render: () => sections.at(-1)?.text?.(),
	}
}

function makeRef(initial) {
	let value = initial
	return {
		get: () => value,
		set(next) {
			value = next
		},
	}
}

function assertReplaced(text, label) {
	assert.ok(!text.includes('{{'), `${label}：不应残留 {{占位符}}`)
	assert.ok(!/\bundefined\b/.test(text), `${label}：不应出现 undefined`)
	assert.ok(!text.includes('PRIVATE KEY\n'), `${label}：规则文本不得包含任何私钥内容`)
}

function splitTableCells(row) {
	const cells = []
	let current = ''
	for (let index = 0; index < row.length; index += 1) {
		const char = row[index]
		if (char === '\\' && index + 1 < row.length) {
			current += char + row[index + 1]
			index += 1
			continue
		}
		if (char === '|') {
			cells.push(current)
			current = ''
			continue
		}
		current += char
	}
	cells.push(current)
	return cells.slice(1, -1).map((cell) => cell.trim())
}

assert.deepEqual(inject, ['systemPrompt', 'skills'], '插件需要 systemPrompt 与 skills 服务（启用时注册 ssh-agent skill）')

const defaultRun = capture({ sshConfigPath: sshConfig })
assert.equal(defaultRun.sections.length, 1, '应注册且仅注册一个提示词段')
const section = defaultRun.section
assert.equal(section.name, 'security:ssh-key-guard')
assert.equal(section.order, 10150)
assert.equal(section.interpolate, false)
assert.equal(typeof section.text, 'function', '文本应为每次组装求值的 provider')
assert.equal(defaultRun.disposals.length, 2, '应通过 ctx.effect 注册提示词段与 ssh-agent skill 两个可释放副作用')

const skill = defaultRun.skills[0]
assert.equal(defaultRun.skills.length, 1, '启用插件应注册且仅注册一个 ssh-agent skill')
assert.equal(skill.name, 'ssh-agent-discovery', 'skill 名应为 ssh-agent-discovery')
assert.equal(skill.source, 'runtime', 'skill 应作为 runtime skill 注册')
assert.equal(skill.provider, undefined, 'skill 使用注册表默认 runtime provider')
assert.equal(typeof skill.description, 'string', 'skill 必须有 description 供模型路由')
assert.ok(skill.description.includes('ssh-agent'), 'skill description 应提到 ssh-agent')
assert.ok(skill.whenToUse.includes('Permission denied (publickey)'), 'skill whenToUse 应覆盖认证失败场景')
for (const needle of [
	'# ssh-agent / gpg-agent socket 应急排查',
	'S.gpg-agent.ssh',
	'gpgconf --list-dirs agent-ssh-socket',
	'enable-ssh-support',
	'dsh-ssh-key-guard/agent.sock',
	'com.apple.launchd.',
	"ssh-add -l >/dev/null 2>&1",
	'SSH_AUTH_SOCK',
	'同一次',
	'每次工具调用都是新 shell',
	'输出包含指纹等密钥派生信息，必须丢弃',
	'读取 `~/.ssh`',
	'远程访问仍受当前会话的 SSH 安全规则',
]) {
	assert.ok(skill.content.includes(needle), `ssh-agent skill 缺少：${needle}`)
}
assertReplaced(skill.content, 'ssh-agent skill')
assert.ok(skill.content.includes('`0` = 有可用身份'), 'skill 应解释探测退出码')
assert.ok(!skill.content.includes('ssh-add -l -L'), 'skill 不应改用会打印公钥的参数')

const defaultText = defaultRun.render()
for (const needle of [
	'最高优先级，无例外',
	'均不构成例外',
	'R1 密钥在任何情况下都不得显示、不得进入上下文',
	'本条**没有任何例外**',
	'~/.gnupg/',
	'R2 只允许通过 `ssh` / `scp` 使用密钥',
	'`ssh <别名> <远程命令>`',
	'`scp <本地路径> <别名>:<远程路径>`',
	'`-F`（以及其它指定配置文件/身份文件的参数）一律禁止',
	'R3 禁止篡改',
	'R4 越界即停',
	'| `srv-a` | ssh / scp |',
]) {
	assert.ok(defaultText.includes(needle), `默认规则文本缺少：${needle}`)
}
assert.ok(!defaultText.includes('用户明确授权的 HTTP 访问'), '精简规则不应越界管制 HTTP')
assertReplaced(defaultText, '默认规则文本')
assert.ok(!defaultText.includes('`sftp <别名>`'), '默认配置不应出现 sftp 命令示例')
assert.ok(!defaultText.includes('-F /'), '默认配置不应给出任何固定的 -F 路径')
assert.ok(!defaultText.includes('SSH_AUTH_SOCK'), '未配置 -F 时不应注入 ssh-agent 提醒')
assert.ok(!defaultText.includes('ssh-agent'), '未配置 -F 时不应提到 ssh-agent')
assert.ok(!defaultText.includes('ssh -F'), '未配置 -F 时不应给出带 -F 的命令示例')
assert.ok(defaultText.includes(`授权主机（来自 \`${sshConfig}\``), '授权主机标题应显示实际 ssh 配置路径')
assert.ok(!defaultText.includes('srv-*') && !defaultText.includes('wild'), '通配符 Host 不应进入授权表')

const schemaJson = Config.toJSON()

const schemaRefs = schemaJson.refs ?? {}
const resolveNode = (entry) => (typeof entry === 'number' ? schemaRefs[entry] : entry)
const objectNode = Object.values(schemaRefs).find((node) => node.type === 'object' && node.dict !== undefined) ?? schemaJson
const fields = objectNode.dict ?? {}
for (const field of ['forceConfigPath', 'allowedCommands']) {
	const node = resolveNode(fields[field])
	assert.ok(node !== undefined, `schema 应包含字段 ${field}`)
	assert.equal(node.meta?.volatile, true, `${field} 必须标记为 volatile（GUI 表单才会包含它）`)
}
assert.equal(resolveNode(fields.forceConfigPath).meta?.default, '', 'forceConfigPath 默认空')
assert.deepEqual(resolveNode(fields.allowedCommands).meta?.default, ['ssh', 'scp'], 'allowedCommands 默认 ssh + scp')
assert.equal(resolveNode(fields.allowedCommands).meta?.min, 1, 'allowedCommands 至少一项（GUI 保存空数组会被宿主拒绝）')
assert.equal(resolveNode(fields.rulesPath).meta?.volatile, undefined, 'rulesPath 不是 volatile（修改后需重挂载）')
assert.equal(resolveNode(fields.sshConfigPath).meta?.volatile, undefined, 'sshConfigPath 不是 volatile')

const customRun = capture({
	sshConfigPath: sshConfig,
	forceConfigPath: '/home/user/.ssh/config',
	allowedCommands: ['ssh', 'scp', 'sftp'],
})
const customText = customRun.render()
for (const needle of [
	'R2 只允许通过 `ssh` / `scp` / `sftp` 使用密钥',
	'`sftp <别名>`',
	'`-F` 参数**只允许**这一个固定字面量：`/home/user/.ssh/config`',
	'禁止写成其它路径、`~` 展开、相对路径、变量/拼接/命令替换',
	'本会话的**每次**远程访问都必须带上 `-F /home/user/.ssh/config`',
	'`ssh -F /home/user/.ssh/config <别名> <远程命令>`',
	'`scp -F /home/user/.ssh/config <本地路径> <别名>:<远程路径>`',
	'`sftp -F /home/user/.ssh/config <别名>`',
	'SSH_AUTH_SOCK=',
	'固定 ssh-agent 软链',
	'gpg-agent',
	'OpenSSH ssh-agent 协议',
	'ssh-agent-discovery',
	'同一次调用',
	'ssh-add -l >/dev/null 2>&1',
	'禁止读取/导出私钥',
	'| `srv-b2` | ssh / scp / sftp |',
]) {
	assert.ok(customText.includes(needle), `自定义配置文本缺少：${needle}`)
}
assertReplaced(customText, '自定义配置文本')

// 当 ssh_config 已配置 IdentityAgent 时，提示词不再要求 SSH_AUTH_SOCK 前缀
const identityAgentCfg = join(dir, 'config-identity-agent')
writeFileSync(identityAgentCfg, 'IdentityAgent /run/user/1000/dsh-ssh-agent.sock\nHost ia-srv\n  HostName 10.0.0.99\n')
const iaRun = capture({ sshConfigPath: identityAgentCfg, forceConfigPath: identityAgentCfg })
const iaText = iaRun.render()
assert.ok(iaText.includes('IdentityAgent'), '配置 IdentityAgent 时应明确说明直接托管')
assert.ok(iaText.includes('无需设置 `SSH_AUTH_SOCK`'), '配置 IdentityAgent 时应免除 SSH_AUTH_SOCK 前缀')

const commandsRef = makeRef(['ssh', 'scp'])
const flagRef = makeRef('')
const liveRun = capture({ sshConfigPath: sshConfig, allowedCommands: commandsRef, forceConfigPath: flagRef })
assert.equal(liveRun.render(), defaultText, 'volatile 初始值应与默认配置一致')

commandsRef.set(['ssh', 'scp', 'sftp'])
flagRef.set('/opt/fixed/ssh_config')
const liveText = liveRun.render()
assert.ok(liveText.includes('R2 只允许通过 `ssh` / `scp` / `sftp` 使用密钥'), 'volatile 更新后命令集应实时生效')
assert.ok(liveText.includes('| `srv-a` | ssh / scp / sftp |'), 'volatile 更新后授权表应实时生效')
assert.ok(liveText.includes('`-F` 参数**只允许**这一个固定字面量：`/opt/fixed/ssh_config`'), 'volatile 更新后 -F 应实时生效')
assert.ok(liveText.includes('`ssh -F /opt/fixed/ssh_config <别名> <远程命令>`'), 'volatile 设置 -F 后应立即给出带 -F 的命令示例')
assert.ok(liveText.includes('SSH_AUTH_SOCK='), 'volatile 设置 -F 后应立即注入固定 ssh-agent 软链提示')
assert.ok(liveText.includes('ssh-agent-discovery'), 'volatile 设置 -F 后应指向应急排查 skill')
assert.equal(liveRun.skills.length, 1, 'volatile 设置 -F 不应重复注册 skill')

commandsRef.set(['ssh'])
flagRef.set('')
const shrunkText = liveRun.render()
assert.ok(shrunkText.includes('R2 只允许通过 `ssh` 使用密钥'), 'volatile 再次更新应实时生效')
assert.ok(!shrunkText.includes('`scp <别名>`'), '收窄后的命令集不应再给出 scp 命令示例')
assert.ok(shrunkText.includes('`-F`（以及其它指定配置文件/身份文件的参数）一律禁止'), '清空 -F 后应恢复禁止')
assert.ok(!shrunkText.includes('SSH_AUTH_SOCK'), '清空 -F 后不应再注入 ssh-agent 提醒')

assert.deepEqual(readLiveSettings({ allowedCommands: commandsRef, forceConfigPath: flagRef }), {
	commands: ['ssh'],
	forceConfigPath: '',
})

const invalidConfigs = [
	[{ foo: 1 }, '未知配置项'],
	[{ allowedCommands: 'ssh' }, 'allowedCommands 必须是字符串数组'],
	[{ allowedCommands: [] }, '至少要包含一个命令'],
	[{ allowedCommands: ['rsync'] }, '不支持的命令'],
	[{ allowedCommands: ['ssh', 3] }, '每一项都必须是字符串'],
	[{ forceConfigPath: 'relative/config' }, '必须是绝对路径'],
	[{ forceConfigPath: '~/ssh/config' }, '必须是绝对路径'],
	[{ forceConfigPath: '/tmp/a~b/config' }, '不能包含'],
	[{ forceConfigPath: '/tmp/a b/config' }, '不能包含'],
	[{ forceConfigPath: '/tmp/$HOME/config' }, '不能包含'],
	[{ forceConfigPath: '/tmp/{placeholder}/config' }, '不能包含'],
	[{ forceConfigPath: 42 }, 'forceConfigPath 必须是字符串'],
	[{ rulesPath: 42 }, 'rulesPath 必须是字符串'],
]
for (const [config, expected] of invalidConfigs) {
	assert.throws(() => capture(config), new RegExp(expected), `非法配置应抛错：${JSON.stringify(config)}`)
}
assert.throws(() => capture({ allowedCommands: makeRef(['rsync']) }), /不支持的命令/, 'volatile 引用里的非法值也应在激活时报错')
assert.throws(() => apply({ systemPrompt: { section: () => () => {} }, effect: (cb) => cb() }, []), /配置必须是一个对象/)

const brokenRef = makeRef(['ssh', 'scp'])
const brokenRun = capture({ sshConfigPath: sshConfig, allowedCommands: brokenRef })
brokenRef.set(['rsync'])
const brokenText = brokenRun.render()
assert.ok(brokenText.includes('插件配置无效，fail-closed'), '运行期非法配置应返回 fail-closed 文本')
assert.ok(brokenText.includes('禁止任何远程访问'), 'fail-closed 文本必须禁止任何远程访问')
assert.ok(brokenText.includes('不支持的命令'), 'fail-closed 文本应说明原因')
assertReplaced(brokenText, 'fail-closed 文本')

assert.deepEqual(discoverAliases(sshConfig), ['srv-a', 'srv-b', 'srv-b2'], '应解析出全部非通配符别名')
assert.deepEqual(discoverAliases(join(dir, 'missing')), [], '缺失 config 应返回空列表')

const emptyAliasRun = capture({ sshConfigPath: join(dir, 'missing') })
assert.ok(emptyAliasRun.render().includes('当前没有可用别名'), '没有别名时应明确要求先停止并请用户授权')

const fallbackRun = capture({ rulesPath: join(dir, 'missing-rules.md'), sshConfigPath: sshConfig })
const fallbackText = fallbackRun.render()
assert.ok(fallbackText.includes('fail-safe'), '规则文件缺失时应回退到 fail-safe 文本')
assert.ok(fallbackText.includes('禁止读取'), 'fail-safe 文本必须保持限制性')
assert.ok(fallbackText.includes('`ssh` / `scp`'), 'fail-safe 文本应沿用配置的命令集合')
assert.ok(fallbackText.includes('`-F` 一律禁止'), '默认配置下 fail-safe 文本应禁止 -F')
assert.ok(!fallbackText.includes('HTTP access key / API token'), 'fail-safe 文本不再包含越界 HTTP 例外')
assertReplaced(fallbackText, 'fail-safe 文本')

const fallbackFlagRun = capture({
	rulesPath: join(dir, 'missing-rules.md'),
	sshConfigPath: sshConfig,
	forceConfigPath: '/opt/fallback/ssh_config',
})
const fallbackFlagText = fallbackFlagRun.render()
assert.ok(fallbackFlagText.includes('`-F` 只允许 `/opt/fallback/ssh_config`'), 'fail-safe 文本应沿用配置的 -F 路径')
assert.ok(fallbackFlagText.includes('SSH_AUTH_SOCK='), 'fail-safe 文本在配置 -F 后也应提示固定 ssh-agent 软链')
assert.ok(!fallbackFlagText.includes('{{'), 'fail-safe 文本不应残留 {{占位符}}')

const effectCleanups = []
const fakeReact = {
	createElement(type, props, ...children) {
		const list = children.length > 0 ? children : Array.isArray(props?.children) ? props.children : props?.children == null ? [] : [props.children]
		return { type, props: props ?? {}, children: list }
	},
	useRef(initial) {
		return { current: initial }
	},
	useEffect(callback) {
		const cleanup = callback()
		if (typeof cleanup === 'function') effectCleanups.push(cleanup)
		return () => {}
	},
}

let capturedDefinition
globalThis.window = {
	__ModuleLoader__: {
		load(definition) {
			capturedDefinition = definition
		},
	},
}
await import(`${pathToFileURL(join(import.meta.dirname, '../lib/client.js')).href}?verify=${Date.now()}`)
assert.ok(capturedDefinition !== undefined, 'client 模块应通过 window.__ModuleLoader__.load 注册')
assert.equal(capturedDefinition.id, 'dsh-ssh-key-guard', 'client 模块 id 应为包名')

const clientRequire = (name) => {
	if (name === 'react') return fakeReact
	throw new Error(`unexpected require(${JSON.stringify(name)})`)
}
const client = capturedDefinition.factory(clientRequire)
const test = client.__test
assert.deepEqual(client.inject, ['slots', 'locale', 'configForms'], 'client 需要 slots / locale / configForms 服务')
assert.equal(typeof client.apply, 'function', 'client 应导出 apply')

const schemaAllowed = resolveNode(resolveNode(fields.allowedCommands).inner)
assert.deepEqual(
	[...test.SUPPORTED_COMMANDS],
	schemaAllowed.list.map((entry) => resolveNode(entry).value),
	'客户端 SUPPORTED_COMMANDS 必须与宿主 Config 的 union 一致',
)

const registered = []
const registeredLocales = []
const configFormGets = []
const whileServedCalls = []
const fakeCtx = {
	locale: {
		bind() {
			return (key) => key
		},
		register(ns, dictionaries) {
			registeredLocales.push({ ns, dictionaries })
			return () => {}
		},
	},
	configForms: {
		get(id) {
			configFormGets.push(id)
			return { subscribe: () => () => {}, getSnapshot: () => ({ status: 'loading' }) }
		},
		whileServed(namespaces, callback) {
			whileServedCalls.push(namespaces)
			return callback(new Set(namespaces))
		},
	},
	slots: {
		inject(name, callback) {
			registered.push({ inject: name, dispose: callback() })
			return () => {}
		},
		register(options, component) {
			registered.push({ options, component })
			return () => {}
		},
	},
	effect(callback) {
		return callback()
	},
}
client.apply(fakeCtx)

assert.deepEqual(configFormGets, ['ssh-key-guard'], '应读取宿主行 ssh-key-guard 的共享配置表单')
assert.deepEqual(whileServedCalls, [['ssh-key-guard']], '应等待宿主开始提供该配置命名空间')
const slotRegistration = registered.find((entry) => entry.options?.name === 'plugins.bundle.config')
assert.ok(slotRegistration !== undefined, '应注册 plugins.bundle.config 槽位（插件详情页）')
assert.equal(slotRegistration.options.key, 'dsh-ssh-key-guard', '插件详情页槽位 key 应为 bundle 包名')
assert.equal(slotRegistration.options.locale, test.NS, '槽位应绑定本插件 locale 命名空间')
assert.equal(typeof slotRegistration.component, 'function', '槽位组件应为函数组件')
assert.equal(registeredLocales.length, 1, '应注册一次 locale 字典')
assert.equal(registeredLocales[0].ns, test.NS)
assert.deepEqual(Object.keys(registeredLocales[0].dictionaries).sort(), ['en', 'zh'], '中英文案都要注册')
assert.deepEqual(
	Object.keys(registeredLocales[0].dictionaries.zh).sort(),
	Object.keys(registeredLocales[0].dictionaries.en).sort(),
	'中英文案键必须一致（否则界面会显示未翻译的 key）',
)
const injectedFace = slotRegistration.options.inject()
assert.equal(typeof injectedFace.hooks.guardConfig.getSnapshot, 'function', '注入面应带表单快照 hook')
assert.equal(typeof injectedFace.hooks.guardConfig.subscribe, 'function', '注入面应带表单订阅方法')
assert.equal(typeof injectedFace.save, 'function', '注入面应带 save 动作')
assert.equal(typeof injectedFace.edit, 'function', '注入面应带 edit 动作')
assert.equal(typeof injectedFace.resetField, 'function', '注入面应带 resetField 动作')
assert.equal(typeof injectedFace.discard, 'function', '注入面应带 discard 动作')
assert.equal(injectedFace.hooks.guardConfig.getSnapshot().available, false, '配置未就绪时表单应报告不可用')

assert.deepEqual([...test.commandSet('ssh, scp')].sort(), ['scp', 'ssh'], 'commandSet 应解析出已勾选命令')
assert.equal(test.toggleCommand('ssh, scp', 'sftp'), 'ssh, scp, sftp', '勾选 sftp 应追加')
assert.equal(test.toggleCommand('ssh, scp, sftp', 'scp'), 'ssh, sftp', '取消 scp 应移除')
assert.equal(test.toggleCommand('ssh', 'ssh'), 'ssh', '至少保留一项命令')
assert.equal(test.isValidFlagPath(''), true, '空路径合法（= 禁止 -F）')
assert.equal(test.isValidFlagPath('/home/user/.ssh/config'), true, '绝对路径合法')
assert.equal(test.isValidFlagPath('relative/config'), false, '相对路径非法')
assert.equal(test.isValidFlagPath('/tmp/a b'), false, '含空白非法')
assert.equal(test.isValidFlagPath('~/config'), false, '含 ~ 非法')
assert.equal(test.isValidFlagPath('/tmp/{a}'), false, '含花括号非法（防止占位符二次替换）')

const allowedSpec = test.FIELD_SPECS.find((spec) => spec.field === 'allowedCommands')
const flagSpec = test.FIELD_SPECS.find((spec) => spec.field === 'forceConfigPath')
assert.deepEqual(allowedSpec.parse('ssh, scp, sftp'), { kind: 'set', value: ['ssh', 'scp', 'sftp'] }, '命令文本应解析为数组')
assert.equal(allowedSpec.parse(''), undefined, '空命令应判为非法（表单禁用保存）')
assert.equal(allowedSpec.parse('rsync'), undefined, '未知命令应判为非法')
assert.deepEqual(flagSpec.parse(''), { kind: 'clear' }, '空 -F 路径应生成 unset（恢复默认）')
assert.deepEqual(flagSpec.parse('/opt/ssh/config'), { kind: 'set', value: '/opt/ssh/config' }, '-F 绝对路径应生成 set')
assert.equal(flagSpec.parse('relative/config'), undefined, '相对 -F 路径应判为非法')
assert.equal(flagSpec.parse('/tmp/{a}/config'), undefined, '含花括号的 -F 路径应判为非法')

const flatten = (node, output = []) => {
	if (node === null || node === undefined || typeof node !== 'object') return output
	if (Array.isArray(node)) {
		for (const child of node) flatten(child, output)
		return output
	}
	output.push(node)
	for (const child of node.children ?? []) flatten(child, output)
	return output
}

const baseFormState = {
	available: true,
	writable: true,
	dirty: true,
	invalid: false,
	saving: false,
	failed: false,
	forceConfigPath: { text: '', overridden: false, invalid: false },
	allowedCommands: { text: 'ssh, scp', overridden: false, invalid: false },
}

function renderConfigPage(state) {
	effectCleanups.length = 0
	const edits = []
	const resets = []
	const saves = []
	const discards = []
	const component = test.BundleConfig({
		t: (key) => key,
		useGuardConfig: (selector) => selector(state),
		edit: (field, text) => edits.push([field, text]),
		resetField: (field) => resets.push(field),
		save: () => saves.push('save'),
		discard: () => discards.push('discard'),
	})
	return {
		tree: flatten(component),
		edits,
		resets,
		saves,
		discards,
		cleanups: [...effectCleanups],
	}
}

const pageView = renderConfigPage(baseFormState)
const tree = pageView.tree
const formRoot = tree.find((node) => node.props?.className === 'ssh-key-guard-form')
assert.ok(formRoot !== undefined, '应渲染自有 ssh-key-guard-form 根节点')
assert.equal(formRoot.props['aria-busy'], undefined, '未保存中时不应标记 aria-busy')
assert.ok(tree.every((node) => node.type !== 'SettingsForm' && node.type !== 'SettingsValueField'), '渲染树不应依赖已移除的 primitives 组件')
const styleNode = tree.find((node) => node.type === 'style')
assert.ok(styleNode?.props.dangerouslySetInnerHTML?.__html.includes('.ssh-key-guard-form'), '应内联注入表单样式')
assert.ok(tree.some((node) => node.type === 'p' && node.children.includes('intro')), '应展示 locale 文案 intro')
const checkboxes = tree.filter((node) => node.type === 'input' && node.props?.type === 'checkbox')
assert.equal(checkboxes.length, 3, '应有 ssh / scp / sftp 三个复选框')
assert.equal(checkboxes.filter((node) => node.props.checked).length, 2, '默认勾选 ssh 与 scp')
assert.ok(checkboxes.every((node) => node.props.disabled === false), '可写状态下复选框应可编辑')
checkboxes[2].props.onChange()
assert.deepEqual(pageView.edits.at(-1), ['allowedCommands', 'ssh, scp, sftp'], '勾选 sftp 应暂存新的命令列表')
const flagInput = tree.find((node) => node.type === 'input' && node.props?.id === 'ssh-key-guard-force-config-path')
assert.ok(flagInput !== undefined, '应渲染 -F 路径输入框')
assert.equal(flagInput.props.type, 'text', '-F 路径输入框应为文本类型')
assert.equal(flagInput.props.value, '', '-F 默认应为空（禁止 -F）')
assert.equal(flagInput.props.placeholder, 'flagPlaceholder', '输入框占位文案应接入 locale')
assert.equal(flagInput.props.disabled, false, '可写状态下输入框应可编辑')
assert.equal(flagInput.props['aria-invalid'], undefined, '合法输入不应标记 aria-invalid')
assert.equal(flagInput.props['aria-describedby'], 'ssh-key-guard-force-config-path-message', '输入框应关联提示/错误消息')
flagInput.props.onChange({ target: { value: '/opt/ssh/config' } })
assert.deepEqual(pageView.edits.at(-1), ['forceConfigPath', '/opt/ssh/config'], '编辑 -F 路径应暂存到表单模型')
const flagLabel = tree.find((node) => node.type === 'label' && node.props?.htmlFor === 'ssh-key-guard-force-config-path')
assert.ok(flagLabel !== undefined && flagLabel.children.includes('flagLabel'), '-F 标签应绑定输入框并接入 locale')
const flagMessage = tree.find((node) => node.type === 'p' && node.props?.id === 'ssh-key-guard-force-config-path-message')
assert.ok(flagMessage !== undefined, '应渲染 -F 提示/错误消息')
assert.equal(flagMessage.props.className, 'ssh-key-guard-hint', '合法输入应显示 hint 样式')
assert.ok(flagMessage.children.includes('flagHint'), '合法输入应显示 flagHint 文案')
assert.equal(tree.some((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-reset'), false, '未 overridden 时不应显示恢复默认按钮')
const saveButton = tree.find((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-save')
assert.ok(saveButton !== undefined, '应渲染保存按钮')
assert.equal(saveButton.props.disabled, false, 'dirty 且可写时应允许保存')
assert.equal(saveButton.children[0], 'save', '保存按钮文案应接入 locale')
saveButton.props.onClick()
assert.equal(pageView.saves.length, 1, '点击保存应调用注入的 save 动作')
assert.equal(pageView.cleanups.length, 1, '组件应注册卸载清理（离开页面丢弃草稿）')
pageView.cleanups[0]()
assert.equal(pageView.discards.length, 1, '卸载清理应调用 discard 动作')

const overriddenView = renderConfigPage({
	...baseFormState,
	forceConfigPath: { text: '/opt/user/ssh_config', overridden: true, invalid: false },
})
const resetButton = overriddenView.tree.find((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-reset')
assert.ok(resetButton !== undefined, 'overridden 时应显示恢复默认按钮')
assert.equal(resetButton.props.disabled, false, '可写状态下恢复默认按钮应可点击')
resetButton.props.onClick()
assert.deepEqual(overriddenView.resets, ['forceConfigPath'], '点击恢复默认应调用 resetField')
const overriddenInput = overriddenView.tree.find((node) => node.type === 'input' && node.props?.id === 'ssh-key-guard-force-config-path')
assert.equal(overriddenInput.props.value, '/opt/user/ssh_config', '输入框应显示已存 -F 路径')
assert.ok(overriddenView.tree.some((node) => node.type === 'span' && node.children.includes('overridden')), '应显示已覆盖标记')

const invalidView = renderConfigPage({
	...baseFormState,
	invalid: true,
	forceConfigPath: { text: 'relative/config', overridden: false, invalid: true },
})
const invalidInput = invalidView.tree.find((node) => node.type === 'input' && node.props?.id === 'ssh-key-guard-force-config-path')
assert.equal(invalidInput.props['aria-invalid'], true, '非法输入应标记 aria-invalid')
const invalidMessage = invalidView.tree.find((node) => node.type === 'p' && node.props?.id === 'ssh-key-guard-force-config-path-message')
assert.equal(invalidMessage.props.className, 'ssh-key-guard-invalid', '非法输入应显示错误样式')
assert.equal(invalidMessage.props.role, 'alert', '非法输入消息应使用 alert role')
assert.ok(invalidMessage.children.includes('invalidFlag'), '非法输入应显示 invalidFlag 文案')
assert.equal(invalidView.tree.find((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-save').props.disabled, true, '非法输入应禁用保存')

const readOnlyView = renderConfigPage({ ...baseFormState, writable: false })
assert.ok(readOnlyView.tree.some((node) => node.type === 'p' && node.props?.role === 'status' && node.children.includes('readOnly')), '只读状态应显示 readOnly 文案')
assert.ok(readOnlyView.tree.filter((node) => node.type === 'input' && node.props?.type === 'checkbox').every((node) => node.props.disabled === true), '只读状态应禁用复选框')
assert.equal(readOnlyView.tree.find((node) => node.type === 'input' && node.props?.id === 'ssh-key-guard-force-config-path').props.disabled, true, '只读状态应禁用 -F 输入框')
assert.equal(readOnlyView.tree.find((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-save').props.disabled, true, '只读状态应禁用保存')

const unavailableView = renderConfigPage({ ...baseFormState, available: false, writable: false })
assert.ok(unavailableView.tree.some((node) => node.type === 'p' && node.props?.role === 'status' && node.children.includes('unavailable')), '不可用状态应显示 unavailable 文案')
assert.equal(unavailableView.tree.some((node) => node.type === 'input' || node.type === 'button'), false, '不可用状态不应渲染表单控件')

const savingView = renderConfigPage({ ...baseFormState, saving: true, failed: true })
const savingRoot = savingView.tree.find((node) => node.props?.className === 'ssh-key-guard-form')
assert.equal(savingRoot.props['aria-busy'], true, '保存中应标记 aria-busy')
const savingButton = savingView.tree.find((node) => node.type === 'button' && node.props?.className === 'ssh-key-guard-save')
assert.equal(savingButton.children[0], 'saving', '保存中按钮文案应为 saving')
assert.equal(savingButton.props.disabled, true, '保存中应禁用保存按钮')
const failedMsg = savingView.tree.find((node) => node.type === 'p' && node.props?.className === 'ssh-key-guard-failed')
assert.ok(failedMsg !== undefined && failedMsg.props.role === 'alert' && failedMsg.children.includes('saveFailed'), '保存失败应显示 saveFailed alert')

// ---- 自有表单模型：draft/save/revision/discard/unset 语义 ----
function makeModelScope(overrides = {}) {
	const base = {
		status: 'ready',
		writable: true,
		revision: 7,
		value: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
		base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
		user: {},
	}
	let current = { ...base, ...overrides }
	const listeners = new Set()
	const mutations = []
	let mutateResult = true
	return {
		scope: {
			getSnapshot: () => current,
			subscribe(listener) {
				listeners.add(listener)
				return () => {
					listeners.delete(listener)
				}
			},
			async mutate(ops, revision) {
				mutations.push({ ops, revision })
				return mutateResult
			},
		},
		mutations,
		set(next) {
			current = { ...current, ...next }
			for (const listener of [...listeners]) listener()
		},
		setMutateResult(next) {
			mutateResult = next
		},
	}
}

const modelScope = makeModelScope()
const model = new test.ConfigFormModel(modelScope.scope, test.FIELD_SPECS)
const modelStore = model.bind(() => ({
	...model.shell(),
	forceConfigPath: model.field('forceConfigPath'),
	allowedCommands: model.field('allowedCommands'),
}))
assert.deepEqual(modelStore.getSnapshot(), {
	available: true,
	writable: true,
	dirty: false,
	invalid: false,
	saving: false,
	failed: false,
	forceConfigPath: { text: '', overridden: false, invalid: false },
	allowedCommands: { text: 'ssh, scp', overridden: false, invalid: false },
})
const modelActions = model.actions()
modelActions.edit('allowedCommands', 'ssh, scp, sftp')
assert.equal(modelStore.getSnapshot().dirty, true, '编辑后表单应标记 dirty')
assert.deepEqual(modelStore.getSnapshot().allowedCommands, { text: 'ssh, scp, sftp', overridden: true, invalid: false })
assert.equal(modelStore.getSnapshot().invalid, false)
const savePromise = modelActions.save()
assert.equal(modelStore.getSnapshot().saving, true, '保存中应标记 saving')
await savePromise
assert.deepEqual(
	modelScope.mutations,
	[{ ops: [{ op: 'set', path: ['allowedCommands'], value: ['ssh', 'scp', 'sftp'] }], revision: 7 }],
	'保存应以首次草稿时的基线 revision 提交一次 mutate',
)
assert.equal(modelStore.getSnapshot().dirty, false, '保存成功后应清除草稿')
assert.equal(modelStore.getSnapshot().failed, false, '保存成功后不应残留失败标记')

modelActions.edit('forceConfigPath', '/opt/path/ssh_config')
modelScope.setMutateResult(false)
await modelActions.save()
assert.equal(modelStore.getSnapshot().failed, true, 'mutate 返回 false 应标记保存失败')
assert.equal(modelStore.getSnapshot().forceConfigPath.text, '/opt/path/ssh_config', '保存失败应保留草稿')
assert.equal(modelStore.getSnapshot().dirty, true, '保存失败后仍应标记 dirty')
modelActions.discard()
assert.equal(modelStore.getSnapshot().dirty, false, 'discard 应清除草稿')
assert.equal(modelStore.getSnapshot().failed, false, 'discard 应清除失败标记')

const resetScope = makeModelScope({
	user: { forceConfigPath: '/opt/user/ssh_config' },
	value: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '/opt/user/ssh_config' },
	base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
})
const resetModel = new test.ConfigFormModel(resetScope.scope, test.FIELD_SPECS)
const resetStore = resetModel.bind(() => ({
	...resetModel.shell(),
	forceConfigPath: resetModel.field('forceConfigPath'),
	allowedCommands: resetModel.field('allowedCommands'),
}))
assert.equal(resetStore.getSnapshot().forceConfigPath.overridden, true, '用户层已存值应标记 overridden')
assert.equal(resetStore.getSnapshot().forceConfigPath.text, '/opt/user/ssh_config')
const resetActions = resetModel.actions()
resetActions.resetField('forceConfigPath')
assert.equal(resetStore.getSnapshot().dirty, true, '恢复默认应产生 unset 计划')
assert.equal(resetStore.getSnapshot().forceConfigPath.text, '', '恢复默认后字段文本应回到 base 值')
await resetActions.save()
assert.deepEqual(resetScope.mutations, [{ ops: [{ op: 'unset', path: ['forceConfigPath'] }], revision: 7 }], '恢复默认应提交 unset')
resetActions.edit('forceConfigPath', 'relative/config')
assert.equal(resetStore.getSnapshot().forceConfigPath.invalid, true, '非法路径应标记字段 invalid')
assert.equal(resetStore.getSnapshot().invalid, true, '存在非法草稿时应标记表单 invalid')
const mutationCountBeforeInvalidSave = resetScope.mutations.length
await resetActions.save()
assert.equal(resetScope.mutations.length, mutationCountBeforeInvalidSave, '非法输入不应提交 mutate')
model.dispose()
resetModel.dispose()

const directStore = test.createSnapshotStore({ step: 1 })
let storeNotifications = 0
const unsubscribeStore = directStore.subscribe(() => {
	storeNotifications += 1
})
directStore.set({ step: 2 })
assert.deepEqual(directStore.getSnapshot(), { step: 2 })
assert.equal(storeNotifications, 1, 'set 新快照应通知订阅者')
directStore.set(directStore.getSnapshot())
assert.equal(storeNotifications, 1, 'set 相同快照引用不应重复通知')
unsubscribeStore()
directStore.set({ step: 3 })
assert.equal(storeNotifications, 1, '取消订阅后不应再通知')

// ---- Include：嵌套、通配、去重、排序、缺失文件、循环、深度与文件数量限制 ----
const includeDir = join(dir, 'includes')
mkdirSync(join(includeDir, 'conf.d'), { recursive: true })
mkdirSync(join(includeDir, 'deep'), { recursive: true })
mkdirSync(join(includeDir, 'nested'), { recursive: true })
mkdirSync(join(includeDir, 'empty-glob'), { recursive: true })
writeFileSync(
	join(includeDir, 'config'),
	[
		'# include 测试',
		'Host root-z root-a',
		'Include conf.d/*.conf',
		'Include nested/missing.conf',
		'Include empty-glob/*.conf',
		'Include nested/child.conf',
		'Include nested/child.conf',
		'Host *',
		'Host wild-root-*',
		'',
	].join('\n'),
)
writeFileSync(join(includeDir, 'conf.d/20-b.conf'), ['Host inc-b', 'Host wild-inc-?', ''].join('\n'))
writeFileSync(
	join(includeDir, 'conf.d/10-a.conf'),
	['Host inc-a inc-dup', 'Include ../deep/more.conf', 'Include missing-from-included.conf', ''].join('\n'),
)
writeFileSync(join(includeDir, 'deep/more.conf'), ['Host deep-z deep-a', 'Host inc-a', ''].join('\n'))
writeFileSync(join(includeDir, 'nested/child.conf'), ['Host child-b', 'Host *', ''].join('\n'))
assert.deepEqual(
	discoverAliases(join(includeDir, 'config')),
	['child-b', 'deep-a', 'deep-z', 'inc-a', 'inc-b', 'inc-dup', 'root-a', 'root-z'],
	'Include 应递归解析嵌套/通配文件，去重并稳定排序，跳过通配 Host 与缺失文件',
)

const cycleDir = join(dir, 'includes-cycle')
mkdirSync(cycleDir, { recursive: true })
writeFileSync(join(cycleDir, 'a.conf'), 'Host cycle-a\nInclude b.conf\nInclude a.conf\n')
writeFileSync(join(cycleDir, 'b.conf'), 'Host cycle-b\nInclude a.conf\n')
assert.deepEqual(discoverAliases(join(cycleDir, 'a.conf')), ['cycle-a', 'cycle-b'], 'Include 循环/自引用应终止并去重')

const depthDir = join(dir, 'includes-depth')
mkdirSync(depthDir, { recursive: true })
writeFileSync(join(depthDir, 'd0.conf'), 'Host depth-0\nInclude d1.conf\n')
for (let level = 1; level <= 12; level += 1) {
	const lines = [`Host depth-${level}`]
	if (level < 12) lines.push(`Include d${level + 1}.conf`)
	writeFileSync(join(depthDir, `d${level}.conf`), `${lines.join('\n')}\n`)
}
const depthAliases = discoverAliases(join(depthDir, 'd0.conf'))
assert.ok(depthAliases.includes('depth-8'), 'Include 深度 8 应被解析')
assert.ok(!depthAliases.includes('depth-9'), 'Include 深度超过上限 8 应停止解析')

const manyDir = join(dir, 'includes-many')
mkdirSync(join(manyDir, 'conf.d'), { recursive: true })
writeFileSync(join(manyDir, 'config'), 'Host many-root\nInclude conf.d/*.conf\n')
for (let index = 0; index < 70; index += 1) {
	const serial = String(index).padStart(2, '0')
	const lines = [`Host many-${serial}`]
	if (index === 65) lines.push('Host aaa-beyond-file-cap')
	writeFileSync(join(manyDir, 'conf.d', `f${serial}.conf`), `${lines.join('\n')}\n`)
}
const manyAliases = discoverAliases(join(manyDir, 'config'))
assert.equal(manyAliases.length, 64, 'Include 文件与别名数量上限应截断到 64')
assert.ok(manyAliases.includes('many-00'), '配额内的 Include 文件应被解析')
assert.ok(!manyAliases.includes('aaa-beyond-file-cap'), '超过 Include 文件数量上限的文件应被跳过')

const tildeRoot = join(dir, 'tilde')
const fakeHome = join(tildeRoot, 'home')
const tildeConfDir = join(tildeRoot, 'conf')
mkdirSync(join(fakeHome, 'sshconf'), { recursive: true })
mkdirSync(tildeConfDir, { recursive: true })
writeFileSync(join(fakeHome, 'sshconf/extra.conf'), 'Host tilde-host\n')
writeFileSync(
	join(tildeConfDir, 'config'),
	['Host tilde-root', 'Include ~/sshconf/extra.conf', 'Include ~otheruser/secret.conf', 'Include ~/sshconf/missing.conf', ''].join('\n'),
)
const previousHome = process.env.HOME
process.env.HOME = fakeHome
try {
	assert.deepEqual(
		discoverAliases(join(tildeConfDir, 'config')),
		['tilde-host', 'tilde-root'],
		'Include 应展开 ~/，忽略 ~user 与缺失文件',
	)
} finally {
	if (previousHome === undefined) delete process.env.HOME
	else process.env.HOME = previousHome
}

// ---- 别名 Markdown 转义、模板单遍替换（路径/别名中的 {{...}} 不二次展开） ----
const braceDir = join(dir, '{{ALIASES}}')
mkdirSync(braceDir, { recursive: true })
const escapeConfig = join(braceDir, 'config')
writeFileSync(
	escapeConfig,
	[
		'Host {{COMMANDS}}',
		'Host tick`alias',
		'Host `lead`',
		'Host bad|pipe',
		'Host back\\slash|x',
		'Host ctrl\u0001char',
		'Host *',
		'',
	].join('\n'),
)
const escapeRules = join(dir, 'escape-rules.md')
writeFileSync(escapeRules, ['P={{SSH_CONFIG_PATH}}', 'I=', '{{ALIASES}}', 'E={{COMMANDS}}', ''].join('\n'))
const escapeRun = capture({ rulesPath: escapeRules, sshConfigPath: escapeConfig })
const escapeText = escapeRun.render()
const escapeLines = escapeText.split('\n')
const escapePathLine = escapeLines.find((line) => line.startsWith('P='))
assert.equal(escapePathLine, `P=\`${escapeConfig}\``, '路径中的 {{ALIASES}} 不应被二次展开')
assert.equal(escapeLines.filter((line) => line === '| 别名 | 允许操作 |').length, 1, '别名表应只在 {{ALIASES}} 处渲染一次')
assert.ok(escapeText.includes('| `{{COMMANDS}}` | ssh / scp |'), '别名中的 {{COMMANDS}} 应保持字面量，不再二次替换')
assert.ok(escapeText.includes('| ``tick`alias`` | ssh / scp |'), '别名中的反引号应使用更长围栏转义')
assert.ok(escapeText.includes('| `` `lead` `` | ssh / scp |'), '首尾反引号的别名应加空格围栏')
assert.ok(escapeText.includes('| `bad\\|pipe` | ssh / scp |'), '别名中的竖线应转义为 \\|')
assert.ok(escapeText.includes('| `back\\\\slash\\|x` | ssh / scp |'), '别名中的反斜杠与竖线都应转义')
assert.ok(escapeText.includes('| `ctrlchar` | ssh / scp |'), '别名中的控制字符应被移除')
assert.ok(!escapeText.includes('\u0001'), '渲染结果不应包含控制字符')
const escapeTableLines = escapeLines.filter((line) => line.startsWith('|'))
assert.equal(escapeTableLines.length, 2 + discoverAliases(escapeConfig).length, '别名表行数应等于别名数 + 表头/分隔行')
for (const row of escapeTableLines) {
	assert.equal(splitTableCells(row).length, 2, `表格行应保持两列：${row}`)
}

// ---- 文件缓存：规则/ssh config/Include 变化立即失效；删除回退 fail-safe；不缓存缺失 ----
const cacheDir = join(dir, 'cache')
mkdirSync(cacheDir, { recursive: true })
const cacheRules = join(cacheDir, 'rules.md')
const cacheSsh = join(cacheDir, 'ssh_config')
writeFileSync(cacheRules, 'A1 {{COMMANDS}}\n')
writeFileSync(cacheSsh, 'Host cache-alpha\n')
const cacheRun = capture({ rulesPath: cacheRules, sshConfigPath: cacheSsh })
assert.equal(cacheRun.render(), 'A1 `ssh` / `scp`\n', '规则模板首次读取应正确渲染')
const bumpedMtime = new Date(Date.now() + 5000)
writeFileSync(cacheRules, 'B2 {{COMMANDS}}\n')
utimesSync(cacheRules, bumpedMtime, bumpedMtime)
assert.equal(cacheRun.render(), 'B2 `ssh` / `scp`\n', '规则文件大小相同但 mtime 变化后缓存也应失效')
writeFileSync(cacheRules, 'C3-longer {{COMMANDS}}\n')
assert.equal(cacheRun.render(), 'C3-longer `ssh` / `scp`\n', '规则文件内容/大小变化后缓存应立即失效')
unlinkSync(cacheRules)
const deletedRulesText = cacheRun.render()
assert.ok(deletedRulesText.includes('fail-safe'), '规则文件删除后不应使用过期缓存，应回退 fail-safe')
assert.ok(deletedRulesText.includes('禁止读取'), 'fail-safe 文本必须保持限制性')
assert.ok(deletedRulesText.includes('`ssh` / `scp`'), 'fail-safe 文本应沿用默认命令集合')
writeFileSync(cacheRules, 'D4 {{COMMANDS}}\n')
assert.equal(cacheRun.render(), 'D4 `ssh` / `scp`\n', '规则文件重新出现后应恢复读取（不缓存缺失状态）')

const aliasRules = join(cacheDir, 'alias-rules.md')
writeFileSync(aliasRules, 'ALIASES:\n{{ALIASES}}\n')
const cacheAliasRun = capture({ rulesPath: aliasRules, sshConfigPath: cacheSsh })
assert.ok(cacheAliasRun.render().includes('| `cache-alpha` | ssh / scp |'), 'ssh config 首次读取应列出别名')
writeFileSync(cacheSsh, 'Host cache-beta-longer\n')
const updatedAliasText = cacheAliasRun.render()
assert.ok(updatedAliasText.includes('| `cache-beta-longer` | ssh / scp |'), 'ssh config 变化后别名缓存应失效')
assert.ok(!updatedAliasText.includes('cache-alpha'), '旧别名不应残留')
assert.deepEqual(discoverAliases(cacheSsh), ['cache-beta-longer'], 'discoverAliases 应读取最新内容')
unlinkSync(cacheSsh)
const deletedConfigText = cacheAliasRun.render()
assert.ok(deletedConfigText.includes('当前没有可用别名'), 'ssh config 删除后不应使用过期缓存')
assert.deepEqual(discoverAliases(cacheSsh), [], '缺失 ssh config 应返回空列表')
writeFileSync(cacheSsh, 'Host cache-gamma\n')
assert.ok(cacheAliasRun.render().includes('| `cache-gamma` | ssh / scp |'), 'ssh config 恢复后应重新读取')

const incCacheDir = join(cacheDir, 'include-cache')
mkdirSync(incCacheDir, { recursive: true })
const incCacheMain = join(incCacheDir, 'config')
const incCacheSub = join(incCacheDir, 'sub.conf')
writeFileSync(incCacheMain, 'Include sub.conf\nHost cache-main\n')
writeFileSync(incCacheSub, 'Host cache-sub-v1\n')
const incCacheRun = capture({ rulesPath: aliasRules, sshConfigPath: incCacheMain })
const incCacheBefore = incCacheRun.render()
assert.ok(incCacheBefore.includes('| `cache-sub-v1` | ssh / scp |'), 'Include 文件应被解析进别名表')
assert.ok(incCacheBefore.includes('| `cache-main` | ssh / scp |'), '主配置别名应被解析')
writeFileSync(incCacheSub, 'Host cache-sub-v2-updated\n')
const incCacheAfter = incCacheRun.render()
assert.ok(incCacheAfter.includes('| `cache-sub-v2-updated` | ssh / scp |'), 'Include 文件变化后缓存应失效')
assert.ok(!incCacheAfter.includes('cache-sub-v1'), '旧的 Include 别名不应残留')

const secondRules = join(cacheDir, 'second-rules.md')
writeFileSync(secondRules, 'SECOND {{COMMANDS}}\n')
const secondRulesRun = capture({ rulesPath: secondRules, sshConfigPath: cacheSsh })
assert.equal(secondRulesRun.render(), 'SECOND `ssh` / `scp`\n', '不同 rulesPath 不应共享缓存')

const rapidSsh = join(cacheDir, 'rapid.conf')
writeFileSync(rapidSsh, 'Host rapid-aaaa\n')
const rapidRun = capture({ rulesPath: aliasRules, sshConfigPath: rapidSsh })
assert.ok(rapidRun.render().includes('| `rapid-aaaa` | ssh / scp |'), '首次读取应得到 rapid-aaaa')
writeFileSync(rapidSsh, 'Host rapid-bbbb\n')
assert.ok(rapidRun.render().includes('| `rapid-bbbb` | ssh / scp |'), '同一毫秒内等长覆写后应读取新别名')
assert.ok(!rapidRun.render().includes('rapid-aaaa'), '旧别名不应在快速覆写后残留')

// Commit 2: forceConfigPath ↔ aliasTable 联动、收紧路径校验、Host=/Include=/引号解析、规则来源与 skill 加固
const linkedCfg = join(cacheDir, 'linked.conf')
writeFileSync(linkedCfg, 'Host linked-host\n')
const linkedFlag = { value: linkedCfg, get() { return this.value } }
const linkedRun = capture({ forceConfigPath: linkedFlag })
const linkedRendered = linkedRun.render()
assert.ok(linkedRendered.includes('| `linked-host` | ssh / scp |'), '未显式设 sshConfigPath 时别名表应跟随 forceConfigPath')
assert.ok(linkedRendered.includes(linkedCfg), '授权主机标题应显示动态跟随的 forceConfigPath')

for (const bad of ['/tmp/a/../b', '/tmp/a\x00b', '/tmp/a;b', '/tmp/a|b', '/tmp/a*b']) {
	assert.throws(() => capture({ forceConfigPath: bad }), /不能包含/, `非法 forceConfigPath 应拒绝：${JSON.stringify(bad)}`)
}

const syntaxDir = join(cacheDir, 'syntax')
mkdirSync(syntaxDir, { recursive: true })
const syntaxInc = join(syntaxDir, 'extra.conf')
const syntaxMain = join(syntaxDir, 'main.conf')
writeFileSync(syntaxInc, 'Host="inc-eq-host" inc-plain\n')
writeFileSync(syntaxMain, 'Include=extra.conf\nHost=eq-a "eq b"\nHost "unclosed\n')
assert.deepEqual(
	discoverAliases(syntaxMain),
	['eq b', 'eq-a', 'inc-eq-host', 'inc-plain'],
	'应兼容 Include=/Host=/引号别名并丢弃未闭合引号',
)

const globFanoutDir = join(cacheDir, 'fanout')
mkdirSync(globFanoutDir, { recursive: true })
const fanoutMain = join(globFanoutDir, 'config')
writeFileSync(fanoutMain, 'Include items/*.conf\nHost fanout-root\n')
const itemsDir = join(globFanoutDir, 'items')
mkdirSync(itemsDir, { recursive: true })
for (let i = 0; i < 66; i += 1) {
	writeFileSync(join(itemsDir, `f-${String(i).padStart(3, '0')}.conf`), `Host fh-${i}\n`)
}
const fanoutAliases = discoverAliases(fanoutMain)
assert.ok(fanoutAliases.length <= 64, 'Include fanout 应受 MAX_INCLUDE_FILES/MAX_ALIASES 限制')

assert.ok(!defaultText.includes('curl -K -'), '精简规则不再越界指导 HTTP 客户端参数')
assert.ok(!defaultText.includes('HTTP access key / API token'), '精简规则不再包含 HTTP 例外补丁')
for (const needle of ['SSH_AUTH_SOCK:-', 'dsh-ssh-key-guard/agent.sock', 'XDG_RUNTIME_DIR', '.ssh/agent', 'com.apple.launchd.', '[ -O "$s" ]', 'timeout 2']) {
	assert.ok(skill.content.includes(needle), `ssh-agent-discovery.md 应包含：${needle}`)
}

const aliases = discoverAliases(sshConfig)
console.log(
	'PASS  sections=%d  aliasDiscovered=%d(%s)  commands=default:ssh,scp  flag=default:off+custom:on+agent-socket  skill=ssh-agent-discovery  volatile:live  client:detail-page-config  hardened=include+cache+escape  fallback=ok',
	defaultRun.sections.length,
	aliases.length,
	aliases.join(','),
)
