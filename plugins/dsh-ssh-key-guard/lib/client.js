window.__ModuleLoader__.load({
	id: 'dsh-ssh-key-guard',
	factory: (require) => {
		var module = { exports: {} }
		var exports = module.exports
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

		const React = require('react')
		const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
		const h = React.createElement

		const PACKAGE_ID = 'dsh-ssh-key-guard'

		const ENTRY_ID = 'ssh-key-guard'

		const NS = 'ssh-key-guard-config'

		const SUPPORTED_COMMANDS = ['ssh', 'scp', 'sftp']

		const FLAG_PATH_PATTERN = /^(?:\/[^\s~$`{}]*)$/

		const zh = {
			title: 'SSH 密钥安全规则',
			intro: '纯提示词插件：把规则表注入系统提示词。以下两项在插件页即可修改，保存后立即生效（无需重启）。',
			commandsLabel: '允许的远程访问命令',
			commandsHint: '至少保留一项；默认仅 ssh、scp。',
			flagLabel: '允许的 -F 固定路径',
			flagHint: '留空 = 禁止 -F；非空必须是绝对路径，例如 /data/dsh/home/.ssh/config。配置后注入的规则会提醒 Agent 每次远程访问都带该 -F 路径，并提示先加载 ssh-agent-discovery skill 扫描正在运行的 ssh-agent、提取可用的 socket（SSH_AUTH_SOCK），而不是直接依赖环境变量。',
			flagPlaceholder: '留空 = 禁止 -F',
			invalidFlag: '必须是绝对路径，且不能包含 ~、$、反引号、花括号或空白字符',
			overridden: '已覆盖',
			reset: '恢复默认',
			unavailable: '当前无法编辑配置（插件未启用，或宿主未提供设置服务）',
			readOnly: '当前配置层只读',
			saveFailed: '保存失败：配置未通过校验，或被更高优先级的配置层覆盖',
			save: '保存',
			saving: '保存中…',
			command_ssh: 'ssh（远程执行）',
			command_scp: 'scp（复制文件）',
			command_sftp: 'sftp（文件传输）',
		}

		const en = {
			title: 'SSH key safety rules',
			intro: 'Prompt-only plugin: injects the rule text into the system prompt. Edit both fields here; saving applies immediately — no restart needed.',
			commandsLabel: 'Allowed remote-access commands',
			commandsHint: 'Keep at least one; the default is ssh and scp only.',
			flagLabel: 'Allowed -F config path',
			flagHint: 'Empty disables -F. A non-empty value must be an absolute path, e.g. /data/dsh/home/.ssh/config. When set, the injected rules remind the Agent to pass that -F path on every remote access and to load the ssh-agent-discovery skill first: it scans running ssh-agent processes and extracts a usable socket (SSH_AUTH_SOCK) instead of relying on the environment variable.',
			flagPlaceholder: 'Empty = -F disabled',
			invalidFlag: 'Must be an absolute path without ~, $, backticks, curly braces, or whitespace',
			overridden: 'Overridden',
			reset: 'Reset',
			unavailable: 'Configuration is not editable (plugin disabled or no settings service on the Host)',
			readOnly: 'The current configuration layer is read-only',
			saveFailed: 'Save failed: validation rejected the value, or a higher-priority layer overrides it',
			save: 'Save',
			saving: 'Saving…',
			command_ssh: 'ssh (remote shell)',
			command_scp: 'scp (copy files)',
			command_sftp: 'sftp (file transfer)',
		}

		function commandSet(text) {
			const parts = String(text ?? '').split(/[\s,]+/).filter(Boolean)
			return new Set(SUPPORTED_COMMANDS.filter((command) => parts.includes(command)))
		}

		function toggleCommand(text, command) {
			const set = commandSet(text)
			if (set.has(command)) {
				if (set.size <= 1) return SUPPORTED_COMMANDS.filter((item) => set.has(item)).join(', ')
				set.delete(command)
			} else {
				set.add(command)
			}
			return SUPPORTED_COMMANDS.filter((item) => set.has(item)).join(', ')
		}

		function isValidFlagPath(value) {
			const trimmed = typeof value === 'string' ? value.trim() : ''
			return trimmed === '' || FLAG_PATH_PATTERN.test(trimmed)
		}

		function formLabels(t) {
			return {
				unavailable: t('unavailable'),
				readOnly: t('readOnly'),
				saveFailed: t('saveFailed'),
				save: t('save'),
				saving: t('saving'),
			}
		}

		const FIELD_SPECS = [
			{
				field: 'allowedCommands',
				format: (value) =>
					Array.isArray(value) ? SUPPORTED_COMMANDS.filter((command) => value.includes(command)).join(', ') : '',
				parse: (text) => {
					const set = commandSet(text)
					if (set.size === 0) return undefined
					return { kind: 'set', value: SUPPORTED_COMMANDS.filter((command) => set.has(command)) }
				},
			},
			{
				field: 'forceConfigPath',
				format: (value) => (typeof value === 'string' ? value : ''),
				parse: (text) => {
					const trimmed = String(text ?? '').trim()
					if (trimmed === '') return { kind: 'clear' }
					if (!isValidFlagPath(trimmed)) return undefined
					return { kind: 'set', value: trimmed }
				},
			},
		]

		const styles = {
			intro: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', lineHeight: '18px', margin: '0 0 12px' },
			field: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '14px' },
			label: { color: 'var(--dsw-alias-label-primary)', fontSize: '13px', fontWeight: 500 },
			checks: { display: 'flex', flexWrap: 'wrap', gap: '8px 16px' },
			check: { display: 'inline-flex', alignItems: 'center', gap: '6px', color: 'var(--dsw-alias-label-primary)', fontSize: '13px', cursor: 'pointer' },
			hint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px', lineHeight: '18px', margin: 0 },
		}

		function BundleConfig(props) {
			const { t } = props
			const state = props.useGuardConfig((snapshot) => snapshot)
			const disabled = state.writable !== true
			const selected = commandSet(state.allowedCommands.text)

			return h(
				primitives.SettingsForm,
				{
					state,
					labels: formLabels(t),
					onSave: props.save,
					onDiscard: props.discard,
					children: [
						h('p', { key: 'intro', style: styles.intro }, t('intro')),
						h(
							'div',
							{ key: 'commands', style: styles.field },
							h('span', { style: styles.label }, t('commandsLabel')),
							h(
								'div',
								{ style: styles.checks },
								SUPPORTED_COMMANDS.map((command) =>
									h(
										'label',
										{ key: command, style: styles.check },
										h('input', {
											type: 'checkbox',
											checked: selected.has(command),
											disabled,
											onChange: () => props.edit('allowedCommands', toggleCommand(state.allowedCommands.text, command)),
										}),
										t(`command_${command}`),
									),
								),
							),
							h('p', { style: styles.hint }, t('commandsHint')),
						),
						h(primitives.SettingsValueField, {
							key: 'forceConfigPath',
							id: 'ssh-key-guard-force-config-path',
							label: t('flagLabel'),
							hint: t('flagHint'),
							placeholder: t('flagPlaceholder'),
							overriddenLabel: t('overridden'),
							resetLabel: t('reset'),
							invalidLabel: t('invalidFlag'),
							disabled,
							...state.forceConfigPath,
							onEdit: (text) => props.edit('forceConfigPath', text),
							onReset: () => props.resetField('forceConfigPath'),
						}),
					],
				},
			)
		}

		const inject = ['slots', 'locale', 'configForms']

		function apply(ctx) {
			const t = ctx.locale.bind(NS)
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ssh-key-guard: copy')

			const form = new primitives.SettingsFormModel(ctx.configForms.get(ENTRY_ID), FIELD_SPECS)
			const store = form.bind(() => ({
				...form.shell(),
				forceConfigPath: form.field('forceConfigPath'),
				allowedCommands: form.field('allowedCommands'),
			}))
			ctx.effect(() => () => form.dispose(), 'ssh-key-guard: form subscription')

			ctx.effect(
				() =>
					ctx.configForms.whileServed([ENTRY_ID], () =>
						ctx.slots.inject('plugins.bundle.config', () =>
							ctx.slots.register(
								{
									name: 'plugins.bundle.config',
									key: PACKAGE_ID,
									locale: NS,
									label: () => t('title'),
									inject: () => ({ hooks: { guardConfig: store }, ...form.actions() }),
								},
								BundleConfig,
							),
						),
					),
				'ssh-key-guard: plugin page configuration',
			)
		}

		exports.inject = inject
		exports.apply = apply
		exports.__test = {
			PACKAGE_ID,
			ENTRY_ID,
			NS,
			SUPPORTED_COMMANDS,
			commandSet,
			toggleCommand,
			isValidFlagPath,
			FIELD_SPECS,
			BundleConfig,
			zh,
			en,
		}
		return module.exports
	},
})
