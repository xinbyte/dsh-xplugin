window.__ModuleLoader__.load({
	id: 'dsh-ssh-key-guard',
	factory: (require) => {
		var module = { exports: {} }
		var exports = module.exports
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

		const React = require('react')
		const h = React.createElement

		const PACKAGE_ID = 'dsh-ssh-key-guard'

		const ENTRY_ID = 'ssh-key-guard'

		const NS = 'ssh-key-guard-config'

		const SUPPORTED_COMMANDS = ['ssh', 'scp', 'sftp']

		const FLAG_PATH_PATTERN = /^(?:\/[A-Za-z0-9._/-]+)$/
		const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

		const FORCE_PATH_ID = 'ssh-key-guard-force-config-path'
		const COMMANDS_LABEL_ID = 'ssh-key-guard-allowed-commands-label'
		const COMMANDS_HINT_ID = 'ssh-key-guard-allowed-commands-hint'
		const FLAG_MESSAGE_ID = `${FORCE_PATH_ID}-message`

		const zh = {
			title: 'SSH 密钥安全规则',
			intro: '纯提示词插件：把规则表注入系统提示词。以下两项在插件页即可修改，保存后立即生效（无需重启）。',
			commandsLabel: '允许的远程访问命令',
			commandsHint: '至少保留一项；默认仅 ssh、scp。',
			flagLabel: '允许的 -F 固定路径',
			flagHint: '留空 = 禁止 -F；非空必须是绝对路径，例如 /path/to/.ssh/config。配置后注入的规则会提醒 Agent 每次远程访问都带该 -F 路径，并优先使用插件维护的固定 ssh-agent / gpg-agent SSH socket 软链（或 ssh_config 中配置的 IdentityAgent），认证失败时再加载 ssh-agent-discovery skill 排查。',
			flagPlaceholder: '留空 = 禁止 -F',
			invalidFlag: '必须是绝对路径（仅允许 /A-Za-z0-9._-，且不能含 .. 或控制字符）',
			overridden: '已覆盖',
			reset: '恢复默认',
			unavailable: '当前无法编辑配置（插件未启用，或宿主未提供设置服务）',
			readOnly: '当前配置层只读',
			saveFailed: '保存失败：配置未通过校验，或被更高优先级的配置层覆盖',
			save: '保存',
			saving: '保存中…',
			retryLatest: '按最新配置重试',
			command_ssh: 'ssh（远程执行）',
			command_scp: 'scp（复制文件）',
			command_sftp: 'sftp（文件传输）',
			hardeningSummary: '推荐的 ssh_config 原生加固片段（点击展开）',
			hardeningHint: '添加到专用 ssh_config 顶部，配合 -F 使用，可由 OpenSSH 原生关闭转发与交互卡死：',
			hardeningNote: '若配置了 IdentityAgent 指向固定软链，Agent 将直接无前缀连接（无需 SSH_AUTH_SOCK）。仅在使用 IdentityFile 时开启 IdentitiesOnly yes；纯 agent-only 请保持注释以免拒绝 agent 身份。',
		}

		const en = {
			title: 'SSH key safety rules',
			intro: 'Prompt-only plugin: injects the rule text into the system prompt. Edit both fields here; saving applies immediately — no restart needed.',
			commandsLabel: 'Allowed remote-access commands',
			commandsHint: 'Keep at least one; the default is ssh and scp only.',
			flagLabel: 'Allowed -F config path',
			flagHint: 'Empty disables -F. A non-empty value must be an absolute path, e.g. /path/to/.ssh/config. When set, the injected rules remind the Agent to pass that -F path on every remote access and use the plugin-maintained stable ssh-agent / gpg-agent SSH socket symlink (or IdentityAgent if configured).',
			flagPlaceholder: 'Empty = -F disabled',
			invalidFlag: 'Must be an absolute path using only /A-Za-z0-9._- without .. or control characters',
			overridden: 'Overridden',
			reset: 'Reset',
			unavailable: 'Configuration is not editable (plugin disabled or no settings service on the Host)',
			readOnly: 'The current configuration layer is read-only',
			saveFailed: 'Save failed: validation rejected the value, or a higher-priority layer overrides it',
			save: 'Save',
			saving: 'Saving…',
			retryLatest: 'Retry with latest',
			command_ssh: 'ssh (remote shell)',
			command_scp: 'scp (copy files)',
			command_sftp: 'sftp (file transfer)',
			hardeningSummary: 'Recommended native ssh_config hardening snippet',
			hardeningHint: 'Place at the top of your dedicated ssh_config (used with -F) to disable forwarding and interactive hangs natively in OpenSSH:',
			hardeningNote: 'Setting IdentityAgent to the stable symlink lets the Agent connect with no SSH_AUTH_SOCK prefix. Only enable IdentitiesOnly yes when paired with IdentityFile; leave it commented out for agent-only setups.',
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
			if (trimmed === '') return true
			if (CONTROL_CHAR_RE.test(trimmed)) return false
			if (trimmed.split('/').includes('..')) return false
			return FLAG_PATH_PATTERN.test(trimmed)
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

		/**
		 * Minimal snapshot source understood by the slot renderer's selector hooks:
		 * a stable snapshot plus change listeners. The form model publishes through
		 * it whenever the Host snapshot or a staged draft moves.
		 */
		function createSnapshotStore(initial) {
			let snapshot = initial
			const listeners = new Set()
			return {
				getSnapshot: () => snapshot,
				subscribe(listener) {
					listeners.add(listener)
					return () => { listeners.delete(listener) }
				},
				set(next) {
					if (Object.is(next, snapshot)) return
					snapshot = next
					for (const listener of [...listeners]) listener()
				},
			}
		}

		/**
		 * Self-owned staged form model for the two configuration fields.
		 *
		 * A save is one revision-fenced `scope.mutate(ops, revision)` call built
		 * from the staged edits. The revision is the snapshot the first draft was
		 * staged against (`baseline`), not whatever the Host may have published
		 * since, so a concurrent write is reported as a failed save instead of
		 * being silently overwritten. Successful saves clear only the submitted
		 * drafts that were not modified during the request; refused or rejected
		 * saves keep them so the user can correct, retry, or explicitly call
		 * `retryLatest()` to rebase onto the current snapshot revision.
		 */
		class ConfigFormModel {
			constructor(scope, specs) {
				this.scope = scope
				this.specs = new Map(specs.map((spec) => [spec.field, spec]))
				this.staged = new Map()
				this.listeners = new Set()
				this.baseline = undefined
				this.saving = false
				this.failed = false
				this.unsubscribe = scope.subscribe(() => { this.publish() })
			}

			bind(project) {
				const store = createSnapshotStore(project())
				this.listeners.add(() => { store.set(project()) })
				return store
			}

			shell() {
				const snapshot = this.scope.getSnapshot()
				const plan = this.plan()
				return {
					available: snapshot.status === 'ready',
					writable: snapshot.writable,
					dirty: plan.length > 0,
					invalid: plan.some((item) => item.op === undefined),
					saving: this.saving,
					failed: this.failed,
				}
			}

			field(field) {
				const spec = this.spec(field)
				const staged = this.staged.get(field)
				if (staged === undefined) {
					return { text: spec.format(this.sectionValue(field)), overridden: this.stored(field), invalid: false }
				}
				const write = staged.clear ? { kind: 'clear' } : spec.parse(staged.text)
				return {
					text: staged.text,
					overridden: write?.kind === 'set',
					invalid: write === undefined,
				}
			}

			actions() {
				return {
					edit: (field, text) => { this.stage(field, { text, clear: false }) },
					resetField: (field) => {
						this.stage(field, { text: this.spec(field).format(this.baseValue(field)), clear: true })
					},
					// Returns the settlement promise so a caller can await a save;
					// the slot component ignores the return value.
					save: () => this.save(),
					retryLatest: () => this.retryLatest(),
					discard: () => {
						if (this.staged.size === 0 && !this.failed) return
						this.staged.clear()
						this.baseline = undefined
						this.failed = false
						this.publish()
					},
				}
			}

			async retryLatest() {
				if (this.saving) return
				this.baseline = this.scope.getSnapshot()
				await this.save()
			}

			async save() {
				const plan = this.plan()
				if (
					!plan.length ||
					this.saving ||
					!this.scope.getSnapshot().writable ||
					plan.some((item) => item.op === undefined)
				) return
				const submitted = new Map()
				for (const item of plan) {
					const entry = this.staged.get(item.field)
					if (entry !== undefined) submitted.set(item.field, { text: entry.text, clear: entry.clear })
				}
				this.saving = true
				this.failed = false
				this.publish()
				try {
					const ops = plan.flatMap((item) => (item.op === undefined ? [] : [item.op]))
					const landed = !ops.length || await this.scope.mutate(ops, this.baseline?.revision)
					if (!landed) {
						this.failed = true
						return
					}
					for (const [field, prev] of submitted) {
						const current = this.staged.get(field)
						if (current !== undefined && current.text === prev.text && current.clear === prev.clear) {
							this.staged.delete(field)
						}
					}
					this.baseline = this.staged.size > 0 ? this.scope.getSnapshot() : undefined
					this.failed = false
				} catch (_error) {
					this.failed = true
				} finally {
					this.saving = false
					this.publish()
				}
			}

			dispose() {
				this.unsubscribe()
				this.listeners.clear()
			}

			plan() {
				const plan = []
				for (const [field, staged] of this.staged) {
					const spec = this.spec(field)
					if (staged.clear) {
						if (this.stored(field)) plan.push({ field, op: { op: 'unset', path: [field] } })
						continue
					}
					if (staged.text === spec.format(this.sectionValue(field))) continue
					const write = spec.parse(staged.text)
					if (write === undefined) {
						plan.push({ field })
					} else if (write.kind === 'clear') {
						const baseFormatted = spec.format(this.baseValue(field))
						if (baseFormatted !== '') {
							plan.push({ field, op: { op: 'set', path: [field], value: '' } })
						} else if (this.stored(field)) {
							plan.push({ field, op: { op: 'unset', path: [field] } })
						}
					} else {
						plan.push({ field, op: { op: 'set', path: [field], value: write.value } })
					}
				}
				return plan
			}

			stage(field, edit) {
				const spec = this.spec(field)
				const isNoop = edit.clear
					? !this.stored(field)
					: edit.text === spec.format(this.sectionValue(field))
				if (isNoop) {
					this.staged.delete(field)
					if (this.staged.size === 0 && !this.saving) this.baseline = undefined
					this.failed = false
					this.publish()
					return
				}
				this.baseline ??= this.scope.getSnapshot()
				this.staged.set(field, edit)
				this.failed = false
				this.publish()
			}

			spec(field) {
				const spec = this.specs.get(field)
				if (spec === undefined) throw new Error(`plugin card has no field ${field}`)
				return spec
			}

			sectionValue(field) {
				return (this.scope.getSnapshot().value)?.[field]
			}

			baseValue(field) {
				return (this.scope.getSnapshot().base)?.[field]
			}

			userLayer() {
				return this.scope.getSnapshot().user
			}

			stored(field) {
				const user = this.userLayer()
				return user !== undefined && user !== null && Object.hasOwn(user, field)
			}

			publish() {
				for (const listener of this.listeners) listener()
			}
		}

		// Copied from the Host settings controls' published styles, renamed under
		// this plugin's prefix and using only `--dsw-alias-*` theme tokens so the
		// page follows light/dark themes and spacing changes with the Host.
		const STYLES = `
.ssh-key-guard-form { display: flex; flex-direction: column; }
.ssh-key-guard-readonly, .ssh-key-guard-unavailable { margin: 0 0 12px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.ssh-key-guard-intro { margin: 0 0 12px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.ssh-key-guard-field { display: flex; flex-direction: column; gap: 6px; }
.ssh-key-guard-commands-field { margin-bottom: 14px; }
.ssh-key-guard-flag-field { padding: 12px 0; }
.ssh-key-guard-head { display: flex; align-items: center; gap: 8px; }
.ssh-key-guard-label-group { display: flex; align-items: center; gap: 4px; flex: 1; min-width: 0; }
.ssh-key-guard-label-group > .ssh-key-guard-label { flex: 0 1 auto; }
.ssh-key-guard-label { flex: 1; min-width: 0; color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 1.5; }
.ssh-key-guard-badges { display: inline-flex; align-items: center; gap: 8px; }
.ssh-key-guard-tag { display: inline-flex; align-items: center; border-radius: 999px; padding: 1px 8px; font-size: 11px; line-height: 17px; font-weight: 500; white-space: nowrap; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); }
.ssh-key-guard-checks { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.ssh-key-guard-check { display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; cursor: pointer; }
.ssh-key-guard-check:has(input:disabled) { cursor: default; }
.ssh-key-guard-check input:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.ssh-key-guard-reset { border: none; background: none; padding: 0; font: inherit; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.ssh-key-guard-reset:disabled { cursor: default; }
.ssh-key-guard-reset:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
@media (hover: hover) { .ssh-key-guard-reset:hover:not(:disabled) { color: var(--dsw-alias-label-primary); } }
.ssh-key-guard-input { box-sizing: border-box; height: 34px; padding: 0 12px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: 12px; background: var(--dsw-alias-bg-layer-3); font: inherit; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-primary); }
.ssh-key-guard-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.ssh-key-guard-input:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
.ssh-key-guard-input[aria-invalid='true'] { border-color: var(--dsw-alias-state-error-primary); }
.ssh-key-guard-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.ssh-key-guard-invalid { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }
.ssh-key-guard-footer { display: flex; align-items: center; gap: 8px; padding-top: 16px; }
.ssh-key-guard-failed { flex: 1; min-width: 0; margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-error, var(--dsw-alias-state-error-primary)); }
.ssh-key-guard-save { appearance: none; border: 1px solid transparent; border-radius: 12px; padding: 5px 14px; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
.ssh-key-guard-save:disabled { opacity: 0.4; cursor: default; }
.ssh-key-guard-save:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.ssh-key-guard-retry { appearance: none; border: 1px solid var(--dsw-alias-border-l4); border-radius: 12px; padding: 5px 12px; font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.ssh-key-guard-retry:disabled { opacity: 0.4; cursor: default; }
.ssh-key-guard-retry:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
.ssh-key-guard-details { margin-top: 8px; padding: 8px 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); font-size: 12px; color: var(--dsw-alias-label-secondary); }
.ssh-key-guard-details > summary { cursor: pointer; font-weight: 500; color: var(--dsw-alias-label-primary); outline: none; }
.ssh-key-guard-details > summary:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; border-radius: 4px; }
.ssh-key-guard-pre { margin: 6px 0; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; line-height: 1.5; overflow-x: auto; white-space: pre; }
.ssh-key-guard-note { margin: 4px 0 0; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-tertiary); }
`

		/**
		 * The plugin detail page's configuration form. It stages edits through the
		 * injected form model and writes them only when Save is pressed; leaving the
		 * page drops staged edits, matching the Host settings pages.
		 */
		function BundleConfig(props) {
			const { t } = props
			const state = props.useGuardConfig((snapshot) => snapshot)
			const discard = React.useRef(props.discard)
			discard.current = props.discard
			React.useEffect(() => () => { discard.current?.() }, [])

			const children = [
				h('style', { key: 'styles', dangerouslySetInnerHTML: { __html: STYLES } }),
			]
			if (!state.available) {
				children.push(
					h('p', { key: 'unavailable', className: 'ssh-key-guard-unavailable', role: 'status' }, t('unavailable')),
				)
			} else {
				const disabled = state.writable !== true || state.saving === true
				const selected = commandSet(state.allowedCommands.text)
				const flag = state.forceConfigPath
				const flagMessage = flag.invalid ? t('invalidFlag') : t('flagHint')
				const blocked = !state.dirty || state.invalid || state.saving || !state.writable

				if (!state.writable) {
					children.push(
						h('p', { key: 'readonly', className: 'ssh-key-guard-readonly', role: 'status' }, t('readOnly')),
					)
				}
				children.push(
					h('p', { key: 'intro', className: 'ssh-key-guard-intro' }, t('intro')),
					h(
						'div',
						{ key: 'commands', className: 'ssh-key-guard-field ssh-key-guard-commands-field' },
						h('span', { className: 'ssh-key-guard-label', id: COMMANDS_LABEL_ID }, t('commandsLabel')),
						h(
							'div',
							{
								className: 'ssh-key-guard-checks',
								role: 'group',
								'aria-labelledby': COMMANDS_LABEL_ID,
								'aria-describedby': COMMANDS_HINT_ID,
							},
							SUPPORTED_COMMANDS.map((command) =>
								h(
									'label',
									{ key: command, className: 'ssh-key-guard-check' },
									h('input', {
										type: 'checkbox',
										checked: selected.has(command),
										disabled,
										onChange: () => props.edit(
											'allowedCommands',
											toggleCommand(state.allowedCommands.text, command),
										),
									}),
									t(`command_${command}`),
								),
							),
						),
						h('p', { id: COMMANDS_HINT_ID, className: 'ssh-key-guard-hint' }, t('commandsHint')),
					),
					h(
						'div',
						{ key: 'flag', className: 'ssh-key-guard-field ssh-key-guard-flag-field' },
						h(
							'div',
							{ className: 'ssh-key-guard-head' },
							h(
								'div',
								{ className: 'ssh-key-guard-label-group' },
								h(
									'label',
									{ className: 'ssh-key-guard-label', htmlFor: FORCE_PATH_ID },
									t('flagLabel'),
								),
							),
							flag.overridden
								? h(
									'span',
									{ className: 'ssh-key-guard-badges' },
									h('span', { className: 'ssh-key-guard-tag' }, t('overridden')),
									h(
										'button',
										{
											type: 'button',
											className: 'ssh-key-guard-reset',
											disabled,
											onClick: () => props.resetField('forceConfigPath'),
										},
										t('reset'),
									),
								)
								: null,
						),
						h('input', {
							id: FORCE_PATH_ID,
							className: 'ssh-key-guard-input',
							type: 'text',
							value: flag.text,
							placeholder: t('flagPlaceholder'),
							disabled,
							'aria-invalid': flag.invalid ? true : undefined,
							'aria-describedby': FLAG_MESSAGE_ID,
							onChange: (event) => props.edit('forceConfigPath', event.target.value),
						}),
						h(
							'p',
							{
								id: FLAG_MESSAGE_ID,
								className: flag.invalid ? 'ssh-key-guard-invalid' : 'ssh-key-guard-hint',
								role: flag.invalid ? 'alert' : undefined,
							},
							flagMessage,
						),
						h(
							'details',
							{ className: 'ssh-key-guard-details' },
							h('summary', null, t('hardeningSummary')),
							h('p', { className: 'ssh-key-guard-note' }, t('hardeningHint')),
							h(
								'pre',
								{ className: 'ssh-key-guard-pre' },
								[
									'Host *',
									'  BatchMode yes',
									'  # IdentitiesOnly yes   # 仅在配合 IdentityFile 时启用；纯 ssh-agent 模式请勿开启',
									'  ForwardAgent no',
									'  ClearAllForwardings yes',
									'  PermitLocalCommand no',
									'  # IdentityAgent /run/user/<uid>/dsh-ssh-key-guard/agent.sock',
								].join('\n'),
							),
							h('p', { className: 'ssh-key-guard-note' }, t('hardeningNote')),
						),
					),
					h(
						'div',
						{ key: 'footer', className: 'ssh-key-guard-footer' },
						state.failed
							? h('p', { className: 'ssh-key-guard-failed', role: 'alert' }, t('saveFailed'))
							: null,
						state.failed && typeof props.retryLatest === 'function'
							? h(
								'button',
								{
									type: 'button',
									className: 'ssh-key-guard-retry',
									disabled: blocked,
									onClick: props.retryLatest,
								},
								t('retryLatest'),
							)
							: null,
						h(
							'button',
							{
								type: 'button',
								className: 'ssh-key-guard-save',
								disabled: blocked,
								onClick: props.save,
							},
							state.saving ? t('saving') : t('save'),
						),
					),
				)
			}

			return h(
				'div',
				{
					className: 'ssh-key-guard-form',
					'aria-busy': state.saving ? true : undefined,
				},
				children,
			)
		}

		const inject = ['slots', 'locale', 'configForms']

		function apply(ctx) {
			const t = ctx.locale.bind(NS)
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ssh-key-guard: copy')

			const form = new ConfigFormModel(ctx.configForms.get(ENTRY_ID), FIELD_SPECS)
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
			ConfigFormModel,
			createSnapshotStore,
			BundleConfig,
			STYLES,
			zh,
			en,
		}
		return module.exports
	},
})
