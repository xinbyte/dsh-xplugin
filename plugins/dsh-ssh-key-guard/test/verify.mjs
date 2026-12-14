import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
	'# ssh-agent socket 发现',
	'/proc/[0-9]*',
	"[ \"$comm\" = 'ssh-agent' ]",
	"ssh-add -l >/dev/null 2>&1",
	'SSH_AUTH_SOCK',
	'同一次',
	'每次工具调用都是新 shell',
	'输出包含指纹等密钥派生信息，必须丢弃',
	'不要读取 `~/.ssh`',
	'远程访问仍受当前会话的 SSH 安全规则约束',
]) {
	assert.ok(skill.content.includes(needle), `ssh-agent skill 缺少：${needle}`)
}
assertReplaced(skill.content, 'ssh-agent skill')
assert.ok(skill.content.includes('0 = 有可用身份'), 'skill 应解释探测退出码')
assert.ok(!skill.content.includes('ssh-add -l -L'), 'skill 不应改用会打印公钥的参数')

const defaultText = defaultRun.render()
for (const needle of [
	'最高优先级，无例外',
	'均不构成例外',
	'R1 密钥在任何情况下都不得显示、不得进入上下文',
	'本条**没有任何例外**',
	'R2 只允许通过 `ssh` / `scp` 使用密钥',
	'`ssh <别名> <远程命令>`',
	'`scp <本地路径> <别名>:<远程路径>`',
	'除上面列出的命令外',
	'用户明确授权的 HTTP 访问',
	'HTTP access key / API token',
	'不构成对其他主机、接口或操作的通用放行',
	'不得把私钥内容当作 HTTP 凭据',
	'HTTP 授权不得用于执行远程 shell',
	'用户已明确、具体授权的 HTTP 访问除外',
	'`-F`（以及其它指定配置文件/身份文件的参数）一律禁止',
	'R3 禁止篡改',
	'R4 越界即停',
	'| `srv-a` | ssh / scp |',
]) {
	assert.ok(defaultText.includes(needle), `默认规则文本缺少：${needle}`)
}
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
	'SSH_AUTH_SOCK',
	'ssh-agent 的 socket',
	'ssh-agent-discovery',
	'**不要假设**环境变量',
	'同一次调用',
	'只允许用 `ssh-add -l`',
	'不要在 agent 内执行其它 `ssh-add` 子命令',
	'| `srv-b2` | ssh / scp / sftp |',
]) {
	assert.ok(customText.includes(needle), `自定义配置文本缺少：${needle}`)
}
assertReplaced(customText, '自定义配置文本')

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
assert.ok(liveText.includes('SSH_AUTH_SOCK'), 'volatile 设置 -F 后应立即注入 ssh-agent socket 提醒')
assert.ok(liveText.includes('ssh-agent-discovery'), 'volatile 设置 -F 后应指向 ssh-agent 扫描 skill')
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
assert.ok(fallbackText.includes('HTTP access key / API token'), 'fail-safe 文本应保留用户授权 HTTP 访问的例外')
assertReplaced(fallbackText, 'fail-safe 文本')

const fallbackFlagRun = capture({
	rulesPath: join(dir, 'missing-rules.md'),
	sshConfigPath: sshConfig,
	forceConfigPath: '/opt/fallback/ssh_config',
})
const fallbackFlagText = fallbackFlagRun.render()
assert.ok(fallbackFlagText.includes('`-F` 只允许 `/opt/fallback/ssh_config`'), 'fail-safe 文本应沿用配置的 -F 路径')
assert.ok(fallbackFlagText.includes('SSH_AUTH_SOCK'), 'fail-safe 文本在配置 -F 后也应提醒 ssh-agent socket')
assert.ok(!fallbackFlagText.includes('{{'), 'fail-safe 文本不应残留 {{占位符}}')

const fakeReact = {
	createElement(type, props, ...children) {
		const list = children.length > 0 ? children : Array.isArray(props?.children) ? props.children : props?.children == null ? [] : [props.children]
		return { type, props: props ?? {}, children: list }
	},
}

const fakePrimitives = {
	SettingsFormModel: class {
		constructor(scope, specs) {
			this.scope = scope
			this.specs = specs
		}
		shell() {
			return { available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false }
		}
		field() {
			return { text: '', overridden: false, invalid: false }
		}
		actions() {
			return { edit() {}, resetField() {}, save() {}, discard() {} }
		}
		bind(selector) {
			return { getSnapshot: selector, subscribe: () => () => {} }
		}
		dispose() {}
	},
	SettingsForm: (props) => ({ type: 'SettingsForm', props, children: props.children ?? [] }),
	SettingsValueField: (props) => ({ type: 'SettingsValueField', props, children: [] }),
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
	if (name === '@deepseek-ai/dsh-client-ui-primitives') return fakePrimitives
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
assert.equal(typeof injectedFace.save, 'function', '注入面应带 save 动作')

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

const formState = {
	available: true,
	writable: true,
	dirty: true,
	invalid: false,
	saving: false,
	failed: false,
	forceConfigPath: { text: '', overridden: false, invalid: false },
	allowedCommands: { text: 'ssh, scp', overridden: false, invalid: false },
}
const edits = []
const resets = []
const page = test.BundleConfig({
	t: (key) => key,
	useGuardConfig: (selector) => selector(formState),
	edit: (field, text) => edits.push([field, text]),
	resetField: (field) => resets.push(field),
	save: () => {},
	discard: () => {},
})
const tree = flatten(page)
const form = tree.find((node) => node.type === fakePrimitives.SettingsForm)
assert.ok(form !== undefined, '应渲染 SettingsForm')
assert.equal(form.props.labels.save, 'save', 'SettingsForm 保存按钮文案应接入 locale')
assert.equal(form.props.labels.saveFailed, 'saveFailed', 'SettingsForm 失败文案应接入 locale')
const checkboxes = tree.filter((node) => node.type === 'input' && node.props?.type === 'checkbox')
assert.equal(checkboxes.length, 3, '应有 ssh / scp / sftp 三个复选框')
assert.equal(checkboxes.filter((node) => node.props.checked).length, 2, '默认勾选 ssh 与 scp')
checkboxes[2].props.onChange()
assert.deepEqual(edits.at(-1), ['allowedCommands', 'ssh, scp, sftp'], '勾选 sftp 应暂存新的命令列表')
const flagField = tree.find((node) => node.type === fakePrimitives.SettingsValueField)
assert.ok(flagField !== undefined, '应渲染 -F 路径输入字段')
assert.equal(flagField.props.id, 'ssh-key-guard-force-config-path')
assert.equal(flagField.props.label, 'flagLabel', '-F 字段标题应接入 locale')
assert.equal(flagField.props.invalidLabel, 'invalidFlag', '-F 字段应带非法提示')
assert.equal(flagField.props.text, '', '-F 默认应为空（禁止 -F）')
flagField.props.onEdit('/opt/ssh/config')
assert.deepEqual(edits.at(-1), ['forceConfigPath', '/opt/ssh/config'], '编辑 -F 路径应暂存到表单模型')
flagField.props.onReset()
assert.deepEqual(resets, ['forceConfigPath'], '可恢复 -F 路径默认值')

const aliases = discoverAliases(sshConfig)
console.log(
	'PASS  sections=%d  aliasDiscovered=%d(%s)  commands=default:ssh,scp  flag=default:off+custom:on+agent-socket  skill=ssh-agent-discovery  volatile:live  client:detail-page-config  fallback=ok',
	defaultRun.sections.length,
	aliases.length,
	aliases.join(','),
)
