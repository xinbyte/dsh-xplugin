// dsh-npm-registries 的浏览器端：在插件页的「配置」里编辑源地址与优先级。
//
// 表单读写的是该插件行（entry id = npm-registries）的 volatile 配置：
// 保存后不会重启插件，Host 侧的 loader/volatile-update 会立即刷新路由。
window.__ModuleLoader__.load({
	id: 'dsh-npm-registries',
	factory: (require) => {
		const module = { exports: {} }
		const exports = module.exports
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

		const React = require('react')
		const primitives = require('@deepseek-ai/dsh-client-ui-primitives')

		const h = React.createElement
		const NS = 'npmRegistries'
		const ROW_ID = 'npm-registries'
		const ROW_KEY = 'dsh-npm-registries#npm-registries'

		const zh = {
			summary: '自定义源、优先级与匹配规则',
			'priority.title': '优先级',
			'priority.custom': '自定义源优先',
			'priority.official': 'npm 官方源优先',
			'priority.hint': '决定同名包先问哪个源；先问的源返回 404 时才回退到另一个。',
			'registries.title': '自定义源地址',
			'registries.hint': '每行一个 npm registry 地址，按顺序尝试；留空表示不使用自定义源。',
			'registries.invalid': '每一行都必须是 http:// 或 https:// 开头的地址',
			'official.title': 'npm 官方源地址',
			'official.hint': '默认 https://registry.npmjs.org/；通常不需要修改。',
			'official.invalid': '请输入 http:// 或 https:// 开头的地址',
			'match.title': '适用包名（正则）',
			'match.hint': '只有匹配的包才走自定义源；留空使用默认值（@xinb/ 与四个 dsh-* 插件）。',
			'match.invalid': '正则表达式无效',
			'match.placeholder': '^(?:@xinb/|dsh-(?:content-guard|ssh-key-guard|terminal-appearance|npm-registries)$)',
			'enrich.title': '补全 dsh 元数据',
			'enrich.hint': '自定义源缺少 dsh 字段时下载 tarball 补全，插件页才能检查更新。',
			unavailable: '当前 profile 没有提供这个插件的设置，无法在此修改。',
			readOnly: '这个部署把配置设为只读。',
			saveFailed: '保存失败，请重试。',
			save: '保存',
			saving: '保存中…',
		}

		const en = {
			summary: 'Custom registries, priority and match rule',
			'priority.title': 'Priority',
			'priority.custom': 'Custom first',
			'priority.official': 'npm official first',
			'priority.hint': 'Which source a package asks first; a 404 falls back to the other one.',
			'registries.title': 'Custom registry URLs',
			'registries.hint': 'One npm registry URL per line, tried in order; leave empty to disable custom sources.',
			'registries.invalid': 'Every line must start with http:// or https://',
			'official.title': 'npm official registry',
			'official.hint': 'Defaults to https://registry.npmjs.org/; usually unchanged.',
			'official.invalid': 'Enter a URL starting with http:// or https://',
			'match.title': 'Packages using custom sources (regexp)',
			'match.hint': 'Only matching package names use custom sources; empty restores the default (@xinb/ and the four dsh-* plugins).',
			'match.invalid': 'Invalid regular expression',
			'match.placeholder': '^(?:@xinb/|dsh-(?:content-guard|ssh-key-guard|terminal-appearance|npm-registries)$)',
			'enrich.title': 'Backfill dsh metadata',
			'enrich.hint': 'Download the tarball when a custom source omits dsh, so the Plugins page can check updates.',
			unavailable: 'This profile does not serve settings for this plugin.',
			readOnly: 'This deployment stores settings read-only.',
			saveFailed: 'Save failed. Try again.',
			save: 'Save',
			saving: 'Saving…',
		}

		const URL_PATTERN = /^https?:\/\/\S+$/

		function isRegistryUrl(value) {
			return typeof value === 'string' && URL_PATTERN.test(value)
		}

		function parseRegistryList(text) {
			const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
			if (!lines.every(isRegistryUrl)) return undefined
			return { kind: 'set', value: lines }
		}

		function parseRegistryUrl(text) {
			const trimmed = text.trim()
			if (trimmed === '') return { kind: 'clear' }
			return isRegistryUrl(trimmed) ? { kind: 'set', value: trimmed } : undefined
		}

		function parseMatch(text) {
			const trimmed = text.trim()
			if (trimmed === '') return { kind: 'clear' }
			try {
				new RegExp(trimmed)
				return { kind: 'set', value: trimmed }
			} catch {
				return undefined
			}
		}

		/** 把浏览器端字段映射到 Host 配置项；返回 undefined 表示草稿不合法。 */
		function fieldSpecs() {
			return [
				{
					field: 'priority',
					format: (value) => (value === 'official' ? 'official' : 'custom'),
					parse: (text) => (text === 'custom' || text === 'official' ? { kind: 'set', value: text } : undefined),
				},
				{
					field: 'customRegistries',
					format: (value) => (Array.isArray(value) ? value.join('\n') : ''),
					parse: parseRegistryList,
				},
				{
					field: 'officialRegistry',
					format: (value) => (typeof value === 'string' ? value : ''),
					parse: parseRegistryUrl,
				},
				{
					field: 'match',
					format: (value) => (typeof value === 'string' ? value : ''),
					parse: parseMatch,
				},
				{
					field: 'enrich',
					format: (value) => (value === false ? 'false' : 'true'),
					parse: (text) => (text === 'true' || text === 'false' ? { kind: 'set', value: text === 'true' } : undefined),
				},
			]
		}

		/** 一页设置表单：字段草稿由 SettingsFormModel 保存，保存前不写盘。 */
		class RegistrySettingsForm {
			constructor(scope) {
				this.form = new primitives.SettingsFormModel(scope, fieldSpecs())
				this.state = this.form.bind(() => ({
					...this.form.shell(),
					priority: this.form.field('priority'),
					customRegistries: this.form.field('customRegistries'),
					officialRegistry: this.form.field('officialRegistry'),
					match: this.form.field('match'),
					enrich: this.form.field('enrich'),
				}))
			}

			inject() {
				return { hooks: { registryForm: this.state }, ...this.form.actions() }
			}

			dispose() {
				this.form.dispose()
			}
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

		/** 一行字段：标题、控件、说明；invalid 时说明换成错误提示。 */
		function Field(props) {
			return h(
				'div',
				{ className: 'dnr_field' },
				h('label', { className: 'dnr_label', htmlFor: props.htmlFor }, props.label),
				props.children,
				h(
					'p',
					{ className: props.invalid ? 'dnr_error' : 'dnr_hint' },
					props.invalid ? props.invalidText : props.hint,
				),
			)
		}

		function NpmRegistriesSettings(props) {
			const { t } = props
			if (props.view === 'summary') return t('summary')
			const state = props.useRegistryForm((value) => value)
			const id = React.useId()
			const disabled = !state.writable || state.saving

			return h(
				primitives.SettingsForm,
				{
					labels: formLabels(t),
					state,
					onSave: props.save,
					onDiscard: props.discard,
				},
				h(
					'div',
					{ className: 'dnr_form' },
					h(
						Field,
						{
							label: t('priority.title'),
							hint: t('priority.hint'),
							htmlFor: `${id}-priority`,
							invalid: state.priority.invalid,
							invalidText: t('priority.hint'),
						},
						h(
							'select',
							{
								id: `${id}-priority`,
								className: 'dnr_select',
								value: state.priority.text,
								disabled,
								onChange: (event) => { props.edit('priority', event.target.value) },
							},
							h('option', { value: 'custom' }, t('priority.custom')),
							h('option', { value: 'official' }, t('priority.official')),
						),
					),
					h(
						Field,
						{
							label: t('registries.title'),
							hint: t('registries.hint'),
							htmlFor: `${id}-registries`,
							invalid: state.customRegistries.invalid,
							invalidText: t('registries.invalid'),
						},
						h('textarea', {
							id: `${id}-registries`,
							className: 'dnr_textarea',
							rows: 3,
							spellCheck: false,
							value: state.customRegistries.text,
							disabled,
							onChange: (event) => { props.edit('customRegistries', event.target.value) },
						}),
					),
					h(
						Field,
						{
							label: t('official.title'),
							hint: t('official.hint'),
							htmlFor: `${id}-official`,
							invalid: state.officialRegistry.invalid,
							invalidText: t('official.invalid'),
						},
						h('input', {
							id: `${id}-official`,
							className: 'dnr_input',
							type: 'text',
							spellCheck: false,
							value: state.officialRegistry.text,
							disabled,
							onChange: (event) => { props.edit('officialRegistry', event.target.value) },
						}),
					),
					h(
						Field,
						{
							label: t('match.title'),
							hint: t('match.hint'),
							htmlFor: `${id}-match`,
							invalid: state.match.invalid,
							invalidText: t('match.invalid'),
						},
						h('input', {
							id: `${id}-match`,
							className: 'dnr_input dnr_mono',
							type: 'text',
							spellCheck: false,
							placeholder: t('match.placeholder'),
							value: state.match.text,
							disabled,
							onChange: (event) => { props.edit('match', event.target.value) },
						}),
					),
					h(
						'div',
						{ className: 'dnr_field dnr_switchRow' },
						h(
							'div',
							{ className: 'dnr_switchText' },
							h('span', { className: 'dnr_label' }, t('enrich.title')),
							h('p', { className: 'dnr_hint' }, t('enrich.hint')),
						),
						h(primitives.Switch, {
							checked: state.enrich.text === 'true',
							disabled,
							label: t('enrich.title'),
							onChange: (next) => { props.edit('enrich', next ? 'true' : 'false') },
						}),
					),
				),
			)
		}

		const FORM_CSS = `
.dnr_form{display:flex;flex-direction:column;gap:18px;padding-top:4px}
.dnr_field{display:flex;flex-direction:column;gap:6px;min-width:0}
.dnr_label{color:var(--dsw-alias-label-primary);font-size:13px;font-weight:500;line-height:20px}
.dnr_hint,.dnr_error{margin:0;font-size:12px;line-height:18px}
.dnr_hint{color:var(--dsw-alias-label-tertiary)}
.dnr_error{color:var(--dsw-alias-state-error-primary,var(--dsw-alias-label-secondary))}
.dnr_input,.dnr_select,.dnr_textarea{box-sizing:border-box;width:100%;max-width:560px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;outline:none;padding:0 8px}
.dnr_input,.dnr_select{height:32px}
.dnr_textarea{padding:6px 8px;resize:vertical;min-height:64px;line-height:1.5}
.dnr_input:focus-visible,.dnr_select:focus-visible,.dnr_textarea:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dnr_input:disabled,.dnr_select:disabled,.dnr_textarea:disabled{opacity:.6;cursor:not-allowed}
.dnr_mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.dnr_switchRow{flex-direction:row;align-items:center;justify-content:space-between;gap:24px}
.dnr_switchText{display:flex;flex-direction:column;gap:4px;min-width:0}
`

		function injectStyle(name, css) {
			if (typeof document === 'undefined') return
			const tagId = `dsh-npm-registries/${name}`
			if (document.querySelector(`style[data-plugin-css=${JSON.stringify(tagId)}]`) !== null) return
			const tag = document.createElement('style')
			tag.dataset.plugin = 'dsh-npm-registries'
			tag.dataset.pluginCss = tagId
			tag.textContent = css
			document.head.appendChild(tag)
		}

		const inject = ['slots', 'locale', 'configForms']

		/**
		 * 同一个表单注册到两处：
		 * - plugins.bundle.config：插件包详情页顶部，打开包就能看到；
		 * - plugins.row.config：npm-registries 行详情，点行上的「配置」进入。
		 */
		function registerConfigSlots(ctx, form) {
			const slots = [
				{ name: 'plugins.bundle.config', key: 'dsh-npm-registries', label: 'bundle' },
				{ name: 'plugins.row.config', key: ROW_KEY, label: 'row' },
			]
			for (const { name, key, label } of slots) {
				ctx.effect(
					() =>
						ctx.slots.inject(name, () =>
							ctx.slots.register(
								{ name, key, locale: NS, inject: () => form.inject() },
								NpmRegistriesSettings,
							),
						),
					`npm-registries: ${label} config page`,
				)
			}
		}

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'npm-registries: copy')
			injectStyle('form.css', FORM_CSS)

			const scope = ctx.configForms.get(ROW_ID)
			const form = new RegistrySettingsForm(scope)
			ctx.effect(() => () => form.dispose(), 'npm-registries: settings form')
			registerConfigSlots(ctx, form)
		}

		exports.inject = inject
		exports.apply = apply
		exports.__test = { NpmRegistriesSettings, fieldSpecs, parseRegistryList, parseRegistryUrl, parseMatch, isRegistryUrl }
		return module.exports
	},
})
