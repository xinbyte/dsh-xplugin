import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const here = import.meta.dirname
const CLIENT_PATH = join(here, '../lib/client.js')
const PACKAGE_JSON_PATH = join(here, '../package.json')
const source = await readFile(CLIENT_PATH, 'utf8')

let capturedDefinition
globalThis.window = {
	__ModuleLoader__: {
		load(definition) { capturedDefinition = definition },
	},
}
await import(`${pathToFileURL(CLIENT_PATH).href}?client-test=${Date.now()}`)

let effectSink = []
const fakeReact = {
	createElement(type, props, ...children) {
		const list = children.length > 0
			? children
			: Array.isArray(props?.children)
				? props.children
				: props?.children == null ? [] : [props.children]
		return { type, props: props ?? {}, children: list }
	},
	useRef(initial) { return { current: initial } },
	useEffect(callback) { effectSink.push(callback) },
}

const required = []
const clientRequire = (name) => {
	required.push(name)
	if (name === 'react') return fakeReact
	throw new Error(`client.js 不得 require ${JSON.stringify(name)}`)
}

assert.ok(capturedDefinition !== undefined, 'client 模块应通过 window.__ModuleLoader__.load 注册')
assert.equal(capturedDefinition.id, 'dsh-ssh-key-guard', 'client 模块 id 应为包名')
const client = capturedDefinition.factory(clientRequire)
const test = client.__test

// ---------------------------------------------------------------------------
// Module boundary: only React, and no Harness Client package anywhere.
// ---------------------------------------------------------------------------

assert.deepEqual(required, ['react'], 'client 工厂只应 require react')
assert.ok(!source.includes('dsh-client-ui-primitives'), 'client.js 不得引用 dsh-client-ui-primitives')
assert.ok(!source.includes('@deepseek-ai/'), 'client.js 不得引用任何 @deepseek-ai 包')
const requiredInSource = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((match) => match[1])
assert.deepEqual(requiredInSource, ['react'], 'client.js 源码中只应有 require("react")')
assert.deepEqual(client.inject, ['slots', 'locale', 'configForms'], 'client 需要 slots / locale / configForms 服务')
assert.equal(typeof client.apply, 'function', 'client 应导出 apply')
assert.equal(typeof test.BundleConfig, 'function', '应导出配置页组件')
assert.equal(typeof test.ConfigFormModel, 'function', '应导出自有表单模型')
assert.equal(typeof test.STYLES, 'string', '应导出自有样式文本')

// ---------------------------------------------------------------------------
// Locale dictionaries: every key the page uses exists in both languages.
// ---------------------------------------------------------------------------

const REQUIRED_LOCALE_KEYS = [
	'title',
	'intro',
	'commandsLabel',
	'commandsHint',
	'flagLabel',
	'flagHint',
	'flagPlaceholder',
	'invalidFlag',
	'overridden',
	'reset',
	'unavailable',
	'readOnly',
	'saveFailed',
	'save',
	'saving',
	'command_ssh',
	'command_scp',
	'command_sftp',
]
for (const key of REQUIRED_LOCALE_KEYS) {
	assert.equal(typeof test.zh[key], 'string', `zh locale 缺少 ${key}`)
	assert.ok(test.zh[key].length > 0, `zh locale ${key} 不应为空`)
	assert.equal(typeof test.en[key], 'string', `en locale 缺少 ${key}`)
	assert.ok(test.en[key].length > 0, `en locale ${key} 不应为空`)
}
assert.deepEqual(Object.keys(test.zh).sort(), Object.keys(test.en).sort(), '中英文案键必须一致')
assert.notEqual(test.zh.save, test.en.save, 'en 文案不应仍是中文')

const allUsedKeys = new Set()
const renderedKeys = new Set()

// ---------------------------------------------------------------------------
// Node harness: a real in-memory configForms scope with revisioned mutate.
// ---------------------------------------------------------------------------

function applyOps(scope, ops) {
	const snapshot = scope.getSnapshot()
	const value = { ...(snapshot.value ?? {}) }
	const user = { ...(snapshot.user ?? {}) }
	for (const op of ops) {
		const field = op.path[0]
		if (op.op === 'set') {
			value[field] = op.value
			user[field] = op.value
		} else {
			delete user[field]
			if (snapshot.base !== null && snapshot.base !== undefined && Object.hasOwn(snapshot.base, field)) {
				value[field] = snapshot.base[field]
			} else {
				delete value[field]
			}
		}
	}
	scope.setSnapshot({ ...snapshot, value, user, revision: (snapshot.revision ?? 0) + 1 })
}

function createScope(overrides = {}) {
	let snapshot = {
		status: 'ready',
		value: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
		base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
		user: {},
		writable: true,
		revision: 10,
		...overrides,
	}
	const listeners = new Set()
	const mutateCalls = []
	let mutateImpl = async (ops) => {
		applyOps(scope, ops)
		return true
	}
	const scope = {
		getSnapshot: () => snapshot,
		subscribe(listener) {
			listeners.add(listener)
			return () => { listeners.delete(listener) }
		},
		mutate(ops, revision) {
			mutateCalls.push({ ops: structuredClone(ops), revision })
			return mutateImpl(ops, revision)
		},
		setSnapshot(next) {
			snapshot = next
			for (const listener of [...listeners]) listener()
		},
		setMutate(next) { mutateImpl = next },
		mutateCalls,
		get listenerCount() { return listeners.size },
	}
	return scope
}

function applyClient(scope, { active = 'zh' } = {}) {
	const registrations = []
	const injections = []
	const localeRegistrations = []
	const served = []
	const formGets = []
	const effects = []
	const ctx = {
		locale: {
			bind(ns) {
				assert.equal(ns, test.NS)
				return (key) => {
					allUsedKeys.add(key)
					return test[active][key] ?? `__MISSING__${key}`
				}
			},
			register(ns, dictionaries) {
				localeRegistrations.push({ ns, dictionaries })
				return () => {}
			},
		},
		configForms: {
			get(id) {
				formGets.push(id)
				return scope
			},
			whileServed(namespaces, register) {
				served.push([...namespaces])
				return register(new Set(namespaces))
			},
		},
		slots: {
			inject(name, callback) {
				injections.push({ name, dispose: callback() })
				return () => {}
			},
			register(options, component) {
				const entry = { options, component }
				registrations.push(entry)
				return () => {}
			},
		},
		effect(callback, label) {
			const dispose = callback()
			effects.push({ label, dispose })
			return () => {}
		},
	}
	client.apply(ctx)
	return {
		ctx,
		registrations,
		injections,
		localeRegistrations,
		served,
		formGets,
		effects,
		slot: registrations.find((entry) => entry.options?.name === 'plugins.bundle.config'),
	}
}

function flatten(node, output = []) {
	if (node === null || node === undefined || typeof node !== 'object') return output
	if (Array.isArray(node)) {
		for (const child of node) flatten(child, output)
		return output
	}
	output.push(node)
	for (const child of node.children ?? []) flatten(child, output)
	return output
}

function textOf(node) {
	if (typeof node === 'string' || typeof node === 'number') return String(node)
	if (Array.isArray(node)) return node.map(textOf).join('')
	if (node === null || node === undefined || typeof node !== 'object') return ''
	return (node.children ?? []).map(textOf).join('')
}

function renderTree(props) {
	effectSink = []
	const tree = test.BundleConfig(props)
	const cleanups = effectSink.map((callback) => callback())
	return { tree, nodes: flatten(tree), cleanups }
}

function buttonByText(nodes, label) {
	return nodes.find((node) => node.type === 'button' && textOf(node) === label)
}

function mount(scope, active = 'zh') {
	const harness = applyClient(scope, { active })
	const face = harness.slot.options.inject()
	const used = new Set()
	const dict = test[active]
	const baseProps = {
		t: (key) => {
			used.add(key)
			allUsedKeys.add(key)
			renderedKeys.add(key)
			const value = dict[key]
			assert.equal(typeof value, 'string', `${active} locale 缺少 key ${key}`)
			return value
		},
		useGuardConfig: (selector) => selector(face.hooks.guardConfig.getSnapshot()),
		edit: face.edit,
		resetField: face.resetField,
		save: face.save,
		retryLatest: face.retryLatest,
		discard: face.discard,
	}
	return {
		harness,
		face,
		used,
		props: baseProps,
		snapshot: () => face.hooks.guardConfig.getSnapshot(),
		render: (overrides = {}) => renderTree({ ...baseProps, ...overrides }),
	}
}

// ---------------------------------------------------------------------------
// apply(): registration, slot, locale and injected face.
// ---------------------------------------------------------------------------

{
	const scope = createScope()
	const harness = applyClient(scope)
	assert.deepEqual(harness.formGets, ['ssh-key-guard'], '应读取宿主行 ssh-key-guard 的共享配置表单')
	assert.deepEqual(harness.served, [['ssh-key-guard']], '应等待宿主开始提供该配置命名空间')
	assert.equal(harness.localeRegistrations.length, 1, '应注册一次 locale 字典')
	assert.equal(harness.localeRegistrations[0].ns, test.NS)
	assert.deepEqual(
		Object.keys(harness.localeRegistrations[0].dictionaries).sort(),
		['en', 'zh'],
		'中英文案都要注册',
	)
	assert.deepEqual(harness.effects.map((effect) => effect.label), [
		'ssh-key-guard: copy',
		'ssh-key-guard: form subscription',
		'ssh-key-guard: plugin page configuration',
	], '副作用都应受 ctx.effect 管理')
	assert.equal(harness.injections.length, 1)
	assert.equal(harness.injections[0].name, 'plugins.bundle.config')

	const slot = harness.slot
	assert.ok(slot !== undefined, '应注册 plugins.bundle.config 槽位')
	assert.equal(slot.options.name, 'plugins.bundle.config')
	assert.equal(slot.options.key, 'dsh-ssh-key-guard', '插件详情页槽位 key 应为 bundle 包名')
	assert.equal(slot.options.key, test.PACKAGE_ID)
	assert.equal(slot.options.locale, test.NS)
	assert.equal(slot.component, test.BundleConfig)
	assert.equal(typeof slot.options.label, 'function')
	assert.equal(slot.options.label(), test.zh.title, '页面标题应接入 locale')
	assert.equal(
		applyClient(createScope(), { active: 'en' }).slot.options.label(),
		test.en.title,
		'en 页面标题应接入英文 locale',
	)

	const face = slot.options.inject()
	assert.equal(face.hooks.guardConfig, slot.options.inject().hooks.guardConfig, '表单快照源应跨 inject 稳定')
	assert.equal(typeof face.hooks.guardConfig.getSnapshot, 'function')
	assert.equal(typeof face.hooks.guardConfig.subscribe, 'function')
	for (const action of ['edit', 'resetField', 'save', 'discard']) {
		assert.equal(typeof face[action], 'function', `注入面应带 ${action} 动作`)
	}

	let snapshot = face.hooks.guardConfig.getSnapshot()
	assert.deepEqual(
		{
			available: snapshot.available,
			writable: snapshot.writable,
			dirty: snapshot.dirty,
			invalid: snapshot.invalid,
			saving: snapshot.saving,
			failed: snapshot.failed,
		},
		{ available: true, writable: true, dirty: false, invalid: false, saving: false, failed: false },
		'初始表单状态应为可用、可写、未修改',
	)
	assert.deepEqual(snapshot.allowedCommands, { text: 'ssh, scp', overridden: false, invalid: false })
	assert.deepEqual(snapshot.forceConfigPath, { text: '', overridden: false, invalid: false })

	assert.equal(scope.listenerCount, 1, '表单模型应订阅配置 scope')
	harness.effects[1].dispose()
	assert.equal(scope.listenerCount, 0, '释放表单订阅后应取消 scope 订阅')
}

// ---------------------------------------------------------------------------
// Staging, ops, revision fence, success/failure, reset and discard.
// ---------------------------------------------------------------------------

{
	const scope = createScope({ revision: 10 })
	const m = mount(scope)
	m.face.edit('allowedCommands', 'ssh, scp, sftp')
	m.face.edit('forceConfigPath', '/opt/ssh/config')
	let snapshot = m.snapshot()
	assert.equal(snapshot.dirty, true)
	assert.equal(snapshot.invalid, false)
	assert.deepEqual(snapshot.allowedCommands, { text: 'ssh, scp, sftp', overridden: true, invalid: false })
	assert.deepEqual(snapshot.forceConfigPath, { text: '/opt/ssh/config', overridden: true, invalid: false })

	// The Host moves on before the user saves: the save stays fenced at the revision
	// the drafts were staged against instead of silently overwriting the new state.
	scope.setSnapshot({ ...scope.getSnapshot(), revision: 11 })
	await m.face.save()
	assert.deepEqual(scope.mutateCalls, [
		{
			ops: [
				{ op: 'set', path: ['allowedCommands'], value: ['ssh', 'scp', 'sftp'] },
				{ op: 'set', path: ['forceConfigPath'], value: '/opt/ssh/config' },
			],
			revision: 10,
		},
	], '保存应按暂存顺序生成 set ops，并使用首次编辑时的 revision')
	snapshot = m.snapshot()
	assert.equal(snapshot.dirty, false)
	assert.equal(snapshot.failed, false)
	assert.equal(snapshot.saving, false)
	assert.deepEqual(snapshot.allowedCommands, { text: 'ssh, scp, sftp', overridden: true, invalid: false })
	assert.deepEqual(snapshot.forceConfigPath, { text: '/opt/ssh/config', overridden: true, invalid: false })
}

{
	const scope = createScope({
		revision: 5,
		value: { allowedCommands: ['ssh'], forceConfigPath: '/old/config' },
		base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '/base/config' },
		user: { forceConfigPath: '/old/config' },
	})
	const m = mount(scope)
	m.face.resetField('forceConfigPath')
	let snapshot = m.snapshot()
	assert.equal(snapshot.dirty, true)
	assert.deepEqual(
		snapshot.forceConfigPath,
		{ text: '/base/config', overridden: false, invalid: false },
		'恢复默认应回填组合层值并清除覆盖标记',
	)
	await m.face.save()
	assert.deepEqual(scope.mutateCalls, [
		{ ops: [{ op: 'unset', path: ['forceConfigPath'] }], revision: 5 },
	], '恢复默认已有覆盖的字段应生成 unset op')
	snapshot = m.snapshot()
	assert.equal(snapshot.dirty, false)
	assert.deepEqual(snapshot.forceConfigPath, { text: '/base/config', overridden: false, invalid: false })
}

{
	const scope = createScope({
		revision: 7,
		value: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '/old/config' },
		base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '' },
		user: { forceConfigPath: '/old/config' },
	})
	const m = mount(scope)
	m.face.edit('forceConfigPath', '')
	await m.face.save()
	assert.deepEqual(scope.mutateCalls, [
		{ ops: [{ op: 'unset', path: ['forceConfigPath'] }], revision: 7 },
	], '清空已有覆盖的 -F 路径应生成 unset op')
	assert.equal(m.snapshot().dirty, false)
}

{
	const scope = createScope({ revision: 3 })
	const m = mount(scope)
	m.face.resetField('forceConfigPath')
	assert.equal(m.snapshot().dirty, false, '恢复未覆盖字段的默认值不应产生修改')
	await m.face.save()
	assert.equal(scope.mutateCalls.length, 0, '无实际变更时保存不应写入')
	assert.deepEqual(m.snapshot().forceConfigPath, { text: '', overridden: false, invalid: false })
}

{
	const scope = createScope({ revision: 9 })
	const m = mount(scope)
	m.face.edit('forceConfigPath', 'relative/config')
	let snapshot = m.snapshot()
	assert.equal(snapshot.dirty, true)
	assert.equal(snapshot.invalid, true)
	assert.deepEqual(snapshot.forceConfigPath, { text: 'relative/config', overridden: false, invalid: true })
	await m.face.save()
	assert.equal(scope.mutateCalls.length, 0, '非法 -F 路径应阻止保存')

	const scope2 = createScope({ revision: 2 })
	const m2 = mount(scope2)
	m2.face.edit('allowedCommands', 'rsync')
	snapshot = m2.snapshot()
	assert.equal(snapshot.dirty, true)
	assert.equal(snapshot.invalid, true)
	assert.deepEqual(snapshot.allowedCommands, { text: 'rsync', overridden: false, invalid: true })
	await m2.face.save()
	assert.equal(scope2.mutateCalls.length, 0, '空的/未知命令列表应阻止保存')
	m2.face.discard()
	snapshot = m2.snapshot()
	assert.equal(snapshot.dirty, false)
	assert.equal(snapshot.invalid, false)
	assert.deepEqual(snapshot.allowedCommands, { text: 'ssh, scp', overridden: false, invalid: false })
}

{
	const scope = createScope({ revision: 4 })
	const m = mount(scope)
	scope.setMutate(async () => false)
	m.face.edit('forceConfigPath', '/new/config')
	await m.face.save()
	assert.equal(scope.mutateCalls.length, 1)
	assert.equal(scope.mutateCalls[0].revision, 4)
	let snapshot = m.snapshot()
	assert.equal(snapshot.failed, true, '宿主拒绝保存应显示失败状态')
	assert.equal(snapshot.saving, false)
	assert.equal(snapshot.dirty, true, '保存失败应保留暂存草稿')
	assert.deepEqual(snapshot.forceConfigPath, { text: '/new/config', overridden: true, invalid: false })

	scope.setMutate(async (ops) => {
		applyOps(scope, ops)
		return true
	})
	await m.face.save()
	assert.equal(scope.mutateCalls.length, 2)
	assert.equal(scope.mutateCalls[1].revision, 4, '重试仍应使用原 revision 围栏')
	snapshot = m.snapshot()
	assert.equal(snapshot.failed, false)
	assert.equal(snapshot.dirty, false)
}

{
	const scope = createScope({ revision: 6 })
	const m = mount(scope)
	scope.setMutate(async () => { throw new Error('transport down') })
	m.face.edit('forceConfigPath', '/x')
	await m.face.save()
	const snapshot = m.snapshot()
	assert.equal(snapshot.failed, true, '传输异常应显示失败状态而不是抛出')
	assert.equal(snapshot.saving, false)
	assert.equal(snapshot.dirty, true)
}

{
	const scope = createScope({ revision: 2 })
	const m = mount(scope)
	let settle
	scope.setMutate(() => new Promise((resolve) => { settle = resolve }))
	m.face.edit('forceConfigPath', '/x')
	const pending = m.face.save()
	let snapshot = m.snapshot()
	assert.equal(snapshot.saving, true, '保存中应设置 saving 状态')
	assert.equal(snapshot.failed, false)
	let { nodes } = m.render()
	let save = buttonByText(nodes, test.zh.saving)
	assert.ok(save !== undefined, '保存中按钮应显示 saving 文案')
	assert.equal(save.props.disabled, true, '保存中应禁用保存按钮')
	const root = nodes.find((node) => node.props.className === 'ssh-key-guard-form')
	assert.equal(root.props['aria-busy'], true)
	settle(true)
	await pending
	snapshot = m.snapshot()
	assert.equal(snapshot.saving, false)
	assert.equal(snapshot.failed, false)
	assert.equal(snapshot.dirty, false)
	nodes = m.render().nodes
	save = buttonByText(nodes, test.zh.save)
	assert.equal(save.props.disabled, true, '保存成功后无未保存修改，保存按钮应禁用')
}

// ---------------------------------------------------------------------------
// Read-only / unavailable rendering and save guards.
// ---------------------------------------------------------------------------

{
	const scope = createScope({ writable: false, revision: 8 })
	const m = mount(scope)
	const snapshot = m.snapshot()
	assert.equal(snapshot.writable, false)
	assert.equal(snapshot.available, true)
	const { nodes } = m.render()
	const notice = nodes.find((node) => node.props.role === 'status' && textOf(node) === test.zh.readOnly)
	assert.ok(notice !== undefined, '只读层应显示 readOnly 提示')
	const inputs = nodes.filter((node) => node.type === 'input')
	assert.equal(inputs.length, 4, '应渲染 3 个复选框与 1 个路径输入')
	assert.ok(inputs.every((input) => input.props.disabled === true), '只读时所有输入应禁用')
	const save = buttonByText(nodes, test.zh.save)
	assert.ok(save !== undefined)
	assert.equal(save.props.disabled, true, '只读时保存按钮应禁用')

	// Even a direct staged edit must not write against a read-only layer.
	m.face.edit('forceConfigPath', '/x')
	assert.equal(m.snapshot().dirty, true)
	await m.face.save()
	assert.equal(scope.mutateCalls.length, 0, '只读层上保存不应调用 mutate')
	assert.equal(m.snapshot().failed, false)
}

for (const status of ['loading', 'unavailable']) {
	const scope = createScope({ status, writable: false })
	const m = mount(scope)
	assert.equal(m.snapshot().available, false, `status=${status} 时表单不可用`)
	const { nodes } = m.render()
	const notice = nodes.find((node) => node.props.role === 'status' && textOf(node) === test.zh.unavailable)
	assert.ok(notice !== undefined, `status=${status} 时应显示 unavailable 提示`)
	assert.equal(nodes.filter((node) => node.type === 'input').length, 0, '不可用时不应渲染控件')
	assert.equal(nodes.filter((node) => node.type === 'button').length, 0, '不可用时不应渲染按钮')
	assert.ok(nodes.some((node) => node.type === 'style'), '样式随组件渲染')
}

// ---------------------------------------------------------------------------
// Rendered controls, theme tokens and accessibility.
// ---------------------------------------------------------------------------

{
	const scope = createScope({ revision: 10 })
	const m = mount(scope)
	const { nodes } = m.render()
	const styleNode = nodes.find((node) => node.type === 'style')
	assert.ok(styleNode !== undefined)
	const css = styleNode.props.dangerouslySetInnerHTML.__html
	assert.equal(css, test.STYLES)
	assert.ok(css.includes('.ssh-key-guard-form'))
	assert.ok(css.includes('var(--dsw-alias-label-primary)'))
	assert.ok(css.includes('var(--dsw-alias-state-error-primary)'))
	assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), '样式不应包含字面颜色')
	const tokens = [...css.matchAll(/var\((--[a-zA-Z0-9-]+)/g)].map((match) => match[1])
	assert.ok(tokens.length > 0)
	assert.ok(
		tokens.every((token) => token.startsWith('--dsw-alias-')),
		`样式只应使用 --dsw-alias-* 主题变量：${tokens.join(', ')}`,
	)

	assert.ok(nodes.some((node) => textOf(node) === test.zh.intro), '应渲染 intro 文案')
	const checkboxes = nodes.filter((node) => node.type === 'input' && node.props.type === 'checkbox')
	assert.equal(checkboxes.length, 3, '应有 ssh / scp / sftp 三个复选框')
	assert.deepEqual(checkboxes.map((input) => input.props.checked), [true, true, false], '默认勾选 ssh 与 scp')
	assert.ok(checkboxes.every((input) => input.props.disabled === false))

	const labels = nodes.filter((node) => node.type === 'label')
	assert.equal(labels.length, 4, '3 个复选框与 1 个路径输入都应有 label')
	assert.ok(
		checkboxes.every((input) => labels.some((label) => flatten(label).includes(input))),
		'复选框应包在 label 中，具备可访问名称',
	)
	const group = nodes.find((node) => node.props.role === 'group')
	assert.equal(group.props['aria-labelledby'], 'ssh-key-guard-allowed-commands-label')
	const groupLabel = nodes.find((node) => node.props.id === 'ssh-key-guard-allowed-commands-label')
	assert.equal(textOf(groupLabel), test.zh.commandsLabel, '命令组应关联本地化标题')

	const flagInput = nodes.find((node) => node.type === 'input' && node.props.id === 'ssh-key-guard-force-config-path')
	assert.ok(flagInput !== undefined)
	assert.equal(flagInput.props.type, 'text')
	assert.equal(flagInput.props.value, '')
	assert.equal(flagInput.props.placeholder, test.zh.flagPlaceholder)
	assert.equal(flagInput.props['aria-invalid'], undefined)
	assert.equal(flagInput.props['aria-describedby'], 'ssh-key-guard-force-config-path-message')
	const flagLabel = labels.find((label) => label.props.htmlFor === 'ssh-key-guard-force-config-path')
	assert.ok(flagLabel !== undefined)
	assert.equal(textOf(flagLabel), test.zh.flagLabel)
	assert.ok(nodes.some((node) => textOf(node) === test.zh.flagHint), '应渲染 -F 路径提示')
	assert.equal(
		nodes.some((node) => node.type === 'button' && node.props.className === 'ssh-key-guard-reset'),
		false,
		'未覆盖时不显示恢复默认按钮',
	)
	const initialSave = buttonByText(nodes, test.zh.save)
	assert.ok(initialSave !== undefined)
	assert.equal(initialSave.props.disabled, true, '未修改时保存按钮应禁用')
	assert.equal(nodes.some((node) => node.props.role === 'alert'), false)

	// Toggle sftp through the rendered checkbox -> staged in the form model.
	checkboxes[2].props.onChange()
	let snapshot = m.snapshot()
	assert.equal(snapshot.dirty, true)
	assert.deepEqual(snapshot.allowedCommands, { text: 'ssh, scp, sftp', overridden: true, invalid: false })
	let second = m.render().nodes
	let boxes = second.filter((node) => node.type === 'input' && node.props.type === 'checkbox')
	assert.deepEqual(boxes.map((input) => input.props.checked), [true, true, true])
	assert.equal(buttonByText(second, test.zh.save).props.disabled, false, '有未保存修改时保存按钮应可用')

	// Edit the -F path through the rendered input: override tag and reset appear.
	flagInput.props.onChange({ target: { value: '/opt/ssh/config' } })
	snapshot = m.snapshot()
	assert.deepEqual(snapshot.forceConfigPath, { text: '/opt/ssh/config', overridden: true, invalid: false })
	const third = m.render().nodes
	assert.ok(third.some((node) => node.type === 'span' && textOf(node) === test.zh.overridden), '覆盖后应显示已覆盖标记')
	const reset = third.find((node) => node.type === 'button' && node.props.className === 'ssh-key-guard-reset')
	assert.ok(reset !== undefined, '覆盖后应显示恢复默认按钮')
	assert.equal(textOf(reset), test.zh.reset)
	assert.equal(reset.props.disabled, false)
	reset.props.onClick()
	snapshot = m.snapshot()
	assert.deepEqual(
		snapshot.forceConfigPath,
		{ text: '', overridden: false, invalid: false },
		'点击恢复默认应暂存清空值',
	)
}

{
	// Invalid draft: aria-invalid, described invalid message as alert, save blocked.
	const scope = createScope({ revision: 9 })
	const m = mount(scope)
	m.face.edit('forceConfigPath', 'relative/config')
	const { nodes } = m.render()
	const flagInput = nodes.find((node) => node.type === 'input' && node.props.id === 'ssh-key-guard-force-config-path')
	assert.equal(flagInput.props['aria-invalid'], true, '非法草稿应标记 aria-invalid')
	const message = nodes.find((node) => node.props.id === 'ssh-key-guard-force-config-path-message')
	assert.equal(textOf(message), test.zh.invalidFlag)
	assert.equal(message.props.role, 'alert', '非法提示应作为 alert 宣告')
	assert.equal(message.props.className, 'ssh-key-guard-invalid')
	assert.equal(buttonByText(nodes, test.zh.save).props.disabled, true, '非法草稿应阻止保存')
}

{
	// Failed save: localized failure message and save re-enabled for retry.
	const scope = createScope({ revision: 4 })
	const m = mount(scope)
	scope.setMutate(async () => false)
	m.face.edit('forceConfigPath', '/new/config')
	await m.face.save()
	const { nodes } = m.render()
	const failed = nodes.find((node) => node.props.role === 'alert' && textOf(node) === test.zh.saveFailed)
	assert.ok(failed !== undefined, '保存失败应显示 saveFailed 文案')
	assert.equal(failed.props.className, 'ssh-key-guard-failed')
	assert.equal(buttonByText(nodes, test.zh.save).props.disabled, false, '保存失败后应允许重试')
}

{
	// English locale renders the English copy, not raw keys.
	const scope = createScope({ revision: 1 })
	const m = mount(scope, 'en')
	const { nodes } = m.render()
	assert.ok(nodes.some((node) => textOf(node) === test.en.intro), 'en 应渲染英文 intro')
	assert.ok(nodes.some((node) => textOf(node) === test.en.commandsLabel), 'en 应渲染英文命令标题')
	assert.ok(buttonByText(nodes, test.en.save) !== undefined, 'en 应渲染英文保存按钮')
	assert.ok([...m.used].every((key) => Object.hasOwn(test.en, key)), 'en 渲染不得出现缺失 key')
}

{
	// Unmounting the page discards staged edits, matching the Host settings pages.
	const scope = createScope({ revision: 10 })
	const m = mount(scope)
	m.face.edit('forceConfigPath', '/x')
	assert.equal(m.snapshot().dirty, true)
	const discarded = []
	const { cleanups } = m.render({
		discard: () => {
			discarded.push(true)
			m.face.discard()
		},
	})
	assert.equal(cleanups.length, 1, '组件应注册卸载清理')
	cleanups[0]()
	assert.deepEqual(discarded, [true], '卸载清理应调用 discard')
	assert.equal(m.snapshot().dirty, false)
	assert.deepEqual(m.snapshot().forceConfigPath, { text: '', overridden: false, invalid: false })
}

// ---------------------------------------------------------------------------
// Locale coverage across every rendered state + npm test wiring.
// ---------------------------------------------------------------------------

for (const key of REQUIRED_LOCALE_KEYS) {
	assert.ok(allUsedKeys.has(key), `locale key ${key} 应在页面渲染/注册流程中被使用`)
}
assert.ok(allUsedKeys.has('title'), 'title 应被槽位标题使用')
assert.ok(renderedKeys.size > 0)
assert.equal(
	[...renderedKeys].filter((key) => !Object.hasOwn(test.zh, key) || !Object.hasOwn(test.en, key)).length,
	0,
	'渲染使用的所有 key 都应存在于 zh/en 字典',
)

const pkg = JSON.parse(await readFile(PACKAGE_JSON_PATH, 'utf8'))
assert.equal(typeof pkg.scripts?.test, 'string')
assert.ok(pkg.scripts.test.includes('test/verify.mjs'), 'npm test 应运行 verify.mjs')
assert.ok(pkg.scripts.test.includes('test/client.test.mjs'), 'npm test 应运行 client.test.mjs')

// ---------------------------------------------------------------------------
// NEW-4: ConfigFormModel races, saving disabled, no-op baseline reset, clear vs unset, retryLatest, path regex.
// ---------------------------------------------------------------------------

assert.equal(test.isValidFlagPath('/etc/ssh/ssh_config'), true)
assert.equal(test.isValidFlagPath('/tmp/../etc/passwd'), false, '不允许 .. 路径穿越')
assert.equal(test.isValidFlagPath('/tmp/a\x00b'), false, '不允许控制字符')
assert.equal(test.isValidFlagPath('/tmp/a;b'), false, '不允许非法字符')

{
	// saving 中禁用输入控件，且保存成功后不清空在途期间修改的新草稿
	const scope = createScope({ revision: 10 })
	const m = mount(scope)
	let settle
	scope.setMutate((ops) => new Promise((resolve) => {
		settle = () => {
			applyOps(scope, ops)
			resolve(true)
		}
	}))
	m.face.edit('forceConfigPath', '/first/cfg')
	const pending = m.face.save()
	const during = m.render().nodes
	const inputDuring = during.find((n) => n.type === 'input' && n.props.type === 'text')
	assert.equal(inputDuring.props.disabled, true, 'saving 期间应禁用文本框')
	// 在途期间用户继续修改
	m.face.edit('forceConfigPath', '/second/cfg')
	settle()
	await pending
	assert.equal(m.snapshot().dirty, true, '在途修改的草稿不应被旧保存成功清空')
	assert.equal(m.snapshot().forceConfigPath.text, '/second/cfg')
}

{
	// no-op 改回原值后应重置 baseline
	const scope = createScope({ revision: 1 })
	const m = mount(scope)
	m.face.edit('forceConfigPath', '/temp/cfg')
	m.face.edit('forceConfigPath', '')
	assert.equal(m.snapshot().dirty, false)
	// 宿主推进 revision 后再编辑，应以新 revision 为 baseline
	scope.setSnapshot({ ...scope.getSnapshot(), revision: 9 })
	m.face.edit('forceConfigPath', '/fresh/cfg')
	await m.face.save()
	assert.equal(scope.mutateCalls.at(-1).revision, 9, 'no-op 回退后应重置 baseline')
}

{
	// base 非空时清空输入应发 set: ""（而不是 unset 回退到 base）
	const scope = createScope({
		revision: 3,
		base: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '/base/cfg' },
		value: { allowedCommands: ['ssh', 'scp'], forceConfigPath: '/base/cfg' },
		user: {},
	})
	const m = mount(scope)
	m.face.edit('forceConfigPath', '')
	await m.face.save()
	assert.deepEqual(scope.mutateCalls[0].ops, [{ op: 'set', path: ['forceConfigPath'], value: '' }])
}

{
	// retryLatest() 在冲突失败后使用当前最新 revision 重试，且失败态 UI 渲染 retryLatest 按钮
	const scope = createScope({ revision: 4 })
	const m = mount(scope)
	scope.setMutate(async () => false)
	m.face.edit('forceConfigPath', '/conflict/cfg')
	await m.face.save()
	assert.equal(m.snapshot().failed, true)
	const { nodes } = m.render()
	const retryBtn = buttonByText(nodes, test.zh.retryLatest)
	assert.ok(retryBtn !== undefined, '保存失败时应渲染 retryLatest 按钮')
	scope.setSnapshot({ ...scope.getSnapshot(), revision: 12 })
	scope.setMutate(async (ops) => {
		applyOps(scope, ops)
		return true
	})
	await m.face.retryLatest()
	assert.equal(scope.mutateCalls.at(-1).revision, 12, 'retryLatest 应使用最新 revision')
	assert.equal(m.snapshot().failed, false)
	assert.equal(m.snapshot().dirty, false)
}

console.log('PASS  client: no-primitives, slot+key, ops+revision, save/discard/readonly/error, a11y, zh/en locale')
