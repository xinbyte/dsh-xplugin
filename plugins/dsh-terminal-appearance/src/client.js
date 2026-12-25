window.__ModuleLoader__.load({
	id: 'dsh-terminal-appearance',
	factory: (require) => {
		var module = { exports: {} }
		var exports = module.exports
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

		const React = require('react')

		const h = React.createElement

		const PACKAGE_ID = 'dsh-terminal-appearance'

		const TAB_KIND = 'terminal'

		const NS = 'terminalAppearance'

		const STORAGE_KEY = 'dsh.terminalAppearance.v1'

		const NERD_FONT_FAMILY = 'DSH Nerd Font Symbols'

		const NERD_FONT_URL = '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2?v=__NERD_FONT_HASH__'

		const FALLBACK_FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

		const NERD_FONT_SAMPLE = '\uE0B0 \uF015 \uE718 \uF121 \uF17C \uE5FF \uF10B \uE70F'

		const ANSI_KEYS = [
			'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
			'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue',
			'brightMagenta', 'brightCyan', 'brightWhite',
		]

		const COLOR_SCHEMES = __COLOR_SCHEMES__
		const SCHEME_BY_ID = new Map(COLOR_SCHEMES.map((scheme) => [scheme.id, scheme]))

		const NERD_FONT_UNICODE_RANGE = 'U+E000-E00A, U+E0A0-E0C8, U+E0CA, U+E0CC-E0D7, U+E200-E2A9, U+E300-E3E3, U+E5FA-E6B7, U+E700-E8EF, U+EA60-EC1E, U+ED00-EFCE, U+F000-F2FF, U+F300-F381, U+F400-F533, U+F0001-F1AF0'

		const TERMINAL_CSS = `
@font-face{font-family:"${NERD_FONT_FAMILY}";src:url("${NERD_FONT_URL}") format("woff2");font-weight:normal;font-style:normal;font-display:swap;unicode-range:${NERD_FONT_UNICODE_RANGE}}
.dta_root{box-sizing:border-box;height:100%;min-height:0;color:var(--dsw-alias-label-primary);flex-direction:column;flex:1;padding-top:8px;font-size:13px;display:flex}
.dta_screenWrap{position:relative;min-width:0;min-height:0;flex:1;display:flex;flex-direction:column}
.dta_screen{min-width:0;min-height:0;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);flex:1;padding:8px;overflow:hidden}
.dta_screen .xterm{height:100%}
.dta_screen .xterm-viewport{background:var(--dta-terminal-bg,var(--dsw-alias-bg-base))}
.dta_searchBar{position:absolute;top:8px;right:12px;z-index:10;display:flex;align-items:center;gap:4px;padding:4px 6px;border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-2);box-shadow:0 4px 12px rgba(0,0,0,.22)}
.dta_searchInput{width:150px;height:24px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;outline:none}
.dta_searchInput:focus-visible{border-color:var(--dsw-alias-state-business-primary)}
.dta_searchCount{font-size:11px;color:var(--dsw-alias-label-tertiary);padding:0 4px;white-space:nowrap}
.dta_searchBtn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;padding:2px 5px;border-radius:var(--dsw-radius-sm);font:inherit;font-size:12px;line-height:1}
.dta_searchBtn:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.dta_status{background:var(--dsw-alias-bg-l2);flex-wrap:wrap;align-items:center;gap:8px;padding:5px 12px;display:flex}
.dta_error{overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-l2);margin:0;padding:10px 12px}
.dta_empty{text-align:center;flex-direction:column;flex:1;justify-content:center;align-items:center;gap:16px;min-height:0;padding:24px;display:flex;overflow:auto}
.dta_emptyMessage{overflow-wrap:anywhere;max-width:28ch;margin:0;line-height:1.6}
.dta_actionIcon{display:flex}
.dta_screen .xterm-cursor{opacity:1}
.dta_screen .xterm .xterm-rows .xterm-cursor.xterm-cursor-block{background-color:var(--terminal-cursor);color:var(--terminal-cursor-accent)}
.dta_screen .xterm .xterm-rows .xterm-cursor.xterm-cursor-block:not(.xterm-cursor-blink){background-color:var(--terminal-cursor)!important;color:var(--terminal-cursor-accent)!important}
.dta_screen .xterm .xterm-rows .xterm-cursor.xterm-cursor-outline{outline-color:var(--terminal-cursor)}
.dta_screen .xterm .xterm-rows .xterm-cursor.xterm-cursor-bar{box-shadow:1px 0 0 var(--terminal-cursor) inset}
.dta_screen .xterm .xterm-rows .xterm-cursor.xterm-cursor-underline{border-bottom-color:var(--terminal-cursor)}
.dta_screen .xterm .xterm-rows.xterm-focus .xterm-cursor.xterm-cursor-block.xterm-cursor-blink{animation:1s step-end infinite dta_terminal-cursor-blink}
@keyframes dta_terminal-cursor-blink{0%{background-color:var(--terminal-cursor);color:var(--terminal-cursor-accent)}50%{background-color:var(--terminal-cursor-cell-background);color:var(--terminal-cursor-cell-foreground)}}
.dta_settingsRow{border-bottom:.5px solid var(--dsw-alias-border-l2);align-items:flex-start;gap:24px;padding:16px 0;display:flex;flex-wrap:wrap}
.dta_settingsText{flex-direction:column;flex:1 1 280px;gap:8px;min-width:0;display:flex}
.dta_settingsTitle{color:var(--dsw-alias-label-primary);font-size:14px;font-weight:400;line-height:22px}
.dta_settingsDesc{color:var(--dsw-alias-label-tertiary);font-size:12px;font-weight:400;line-height:18px}
.dta_preview{font-family:"${NERD_FONT_FAMILY}",monospace;font-size:14px;line-height:20px;letter-spacing:2px;color:var(--dsw-alias-label-secondary)}
.dta_termPreview{box-sizing:border-box;width:100%;max-width:440px;border-radius:10px;border:.5px solid var(--dsw-alias-border-l3);overflow:hidden;font-family:"${NERD_FONT_FAMILY}",${FALLBACK_FONT_STACK};font-size:12px}
.dta_termPreviewBar{display:flex;align-items:center;gap:6px;padding:6px 10px;background:rgba(127,127,127,.12)}
.dta_termPreviewDot{width:8px;height:8px;border-radius:50%;display:inline-block}
.dta_termPreviewBody{padding:8px 10px;display:flex;flex-direction:column;gap:2px}
.dta_termPreviewLine{white-space:pre;overflow:hidden;text-overflow:ellipsis}
.dta_termPreviewCursor{display:inline-block;vertical-align:text-bottom;margin-left:2px}
.dta_settingsControls{align-items:center;gap:12px 16px;flex-wrap:wrap;justify-content:flex-end;display:flex;flex:1 1 280px}
.dta_field{align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;display:inline-flex}
.dta_select{border-radius:var(--dsw-radius-md);border:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;height:32px;padding:0 8px;outline:none}
.dta_select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}
.dta_toggle{align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px;display:inline-flex}
.dta_button{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:4px;border:none;border-radius:var(--dsw-radius-md);cursor:pointer;font:inherit;font-size:14px;line-height:22px;color:var(--dsw-alias-label-primary);background:transparent;padding:0 14px}
.dta_button:disabled{cursor:not-allowed;opacity:.4}
.dta_button:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dta_button--md{height:36px}
.dta_button--sm{height:28px;font-size:12px;line-height:18px;padding:0 10px;border-radius:var(--dsw-radius-sm)}
.dta_button--primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground)}
.dta_button--ghost{background:transparent}
.dta_button--outline{border:.5px solid transparent;background:transparent;box-shadow:inset 0 0 0 var(--dsh-hairline-width,.5px) var(--dsh-button-outline-color,var(--dsw-alias-border-l3))}
.dta_button--toolbar{background:var(--dsw-alias-button-tool-bar-fill)}
.dta_button--ghost:active:not(:disabled),.dta_button--outline:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.dta_buttonIcon{display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center}
.dta_switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer}
.dta_switch[aria-checked="true"]{background:var(--dsw-alias-brand-primary)}
.dta_switch:disabled{cursor:default;opacity:.5}
.dta_switch:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
.dta_switchThumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary-foreground);transition:transform 120ms ease}
.dta_switch[aria-checked="false"] .dta_switchThumb{background:var(--dsw-alias-switch-thumb)}
.dta_switch[aria-checked="true"] .dta_switchThumb{transform:translateX(16px)}
@media (hover:hover){.dta_button--primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}.dta_button--ghost:hover:not(:disabled),.dta_button--outline:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}.dta_button--toolbar:hover:not(:disabled){background:var(--dsw-alias-button-tool-bar-hover)}}
`

		const TITLE_CSS =
			'.dta_title{text-overflow:ellipsis;white-space:nowrap;min-width:0;overflow:hidden}.dta_titleInput{width:120px;min-width:48px;max-width:100%;color:inherit;font:inherit;background:var(--dsw-alias-bg-l1);border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);outline:none;padding:0 4px}'

		function styleDefinitions() {
			return [
				{ name: 'xterm.css', css: __XTERM_CSS__ },
				{ name: 'app.css', css: TERMINAL_CSS },
				{ name: 'title.css', css: TITLE_CSS },
			]
		}

		function removeStyleTag(tag) {
			try {
				if (typeof tag?.remove === 'function') tag.remove()
				else if (tag?.parentNode != null && typeof tag.parentNode.removeChild === 'function') {
					tag.parentNode.removeChild(tag)
				}
			} catch {

			}
		}

		function removeStaleStyleTags(tagId) {
			try {
				const selector = `style[data-plugin-css=${JSON.stringify(tagId)}]`
				if (typeof document.querySelectorAll === 'function') {
					for (const node of document.querySelectorAll(selector)) removeStyleTag(node)
					return
				}
				const existing = document.querySelector?.(selector)
				if (existing !== null && existing !== undefined) removeStyleTag(existing)
			} catch {

			}
		}

		function registerStyles() {
			if (typeof document === 'undefined' || document.head === undefined || document.head === null) return () => {}
			const tags = []
			for (const { name, css } of styleDefinitions()) {
				const tagId = `${PACKAGE_ID}/${name}`
				removeStaleStyleTags(tagId)
				const tag = document.createElement('style')
				tag.dataset.plugin = PACKAGE_ID
				tag.dataset.pluginCss = tagId
				tag.textContent = css
				document.head.appendChild(tag)
				tags.push(tag)
			}
			let disposed = false
			return () => {
				if (disposed) return
				disposed = true
				for (const tag of tags) removeStyleTag(tag)
			}
		}

		const zh = {
			title: '终端',
			new: '新建终端',
			description: '在会话工作区运行命令',
			loading: '正在读取终端环境…',
			creating: '正在启动…',
			connecting: '正在连接…',
			disconnected: '连接已断开。',
			reconnect: '重新连接',
			readonly: '此页面当前只读。',
			control: '接管输入',
			closed: '终端已关闭。',
			exited: '进程已退出（{code}）',
			failed: '终端错误：{message}',
			xtermLoadFailed: '终端组件加载失败：{message}',
			rename: '终端名称',
			unavailable: '不可用',
			retry: '重试',
			missingTerminal: '此终端已不存在，请新建终端。',
			recoveryFailed: '恢复终端失败：{message}',
			inputFull: '输入缓冲区已满，请重新连接后重试。',
			attachmentEnded: '终端连接已结束，请重新连接。',
			invalidOutput: '终端画面传输异常，请重新连接。',
			terminalLimit: '终端数量已达上限，请关闭不用的终端后重试。已退出的终端也计入数量。',
			appearanceTitle: '终端外观',
			appearanceDescription:
				'右侧终端的配色方案与 Nerd Font 图标。终端字体与字号可在「字体」设置中单独调整；本插件会自动在字体栈末尾追加 Nerd Font 符号字体，让 Powerline、Devicons 等图标正常显示。',
			schemeLabel: '配色方案',
			schemeAuto: '跟随界面（DSH 默认）',
			schemeSolarizedDark: 'Solarized 深色',
			schemeSolarizedLight: 'Solarized 浅色',
			schemeDracula: 'Dracula',
			schemeNord: 'Nord',
			schemeGruvboxDark: 'Gruvbox 深色',
			schemeOneDark: 'One Dark',
			schemeTokyoNight: 'Tokyo Night',
			schemeGithubDark: 'GitHub 深色',
			schemeGithubLight: 'GitHub 浅色',
			schemeCatppuccinMocha: 'Catppuccin Mocha',
			schemeEverforestDark: 'Everforest 深色',
			schemeAyuMirage: 'Ayu Mirage',
			nerdFont: 'Nerd Font 图标',
			previewLabel: 'Nerd Font 预览',
			lightSchemeLabel: '浅色界面配色',
			darkSchemeLabel: '深色界面配色',
			schemeFollowHost: '跟随界面默认',
			highContrastLabel: '高对比度 (4.5:1)',
			cursorStyleLabel: '光标样式',
			cursorBlock: '方块',
			cursorBar: '竖线',
			cursorUnderline: '下划线',
			cursorBlinkLabel: '光标闪烁',
			lineHeightLabel: '行高',
			searchPlaceholder: '搜索终端输出…',
			searchPrev: '上一个',
			searchNext: '下一个',
			searchClose: '关闭搜索',
		}

		const en = {
			title: 'Terminal',
			new: 'New terminal',
			description: 'Run commands in the Session workspace',
			loading: 'Reading terminal environment…',
			creating: 'Starting…',
			connecting: 'Connecting…',
			disconnected: 'Disconnected.',
			reconnect: 'Reconnect',
			readonly: 'This view is read-only.',
			control: 'Take control',
			closed: 'Terminal closed.',
			exited: 'Process exited ({code})',
			failed: 'Terminal error: {message}',
			xtermLoadFailed: 'Failed to load the terminal component: {message}',
			rename: 'Terminal name',
			unavailable: 'Unavailable',
			retry: 'Retry',
			missingTerminal: 'This terminal no longer exists. Open a new terminal.',
			recoveryFailed: 'Terminal recovery failed: {message}',
			inputFull: 'The input buffer is full. Reconnect and try again.',
			attachmentEnded: 'The terminal connection ended. Reconnect to continue.',
			invalidOutput: 'The terminal screen could not be received. Reconnect to recover it.',
			terminalLimit:
				'The terminal limit has been reached. Close unused terminals and try again. Exited terminals also count toward the limit.',
			appearanceTitle: 'Terminal appearance',
			appearanceDescription:
				'Color scheme and Nerd Font glyphs for the right Sidebar terminal. Set the terminal font and size under Font; this plugin appends a bundled Nerd Font symbols face to the terminal font stack so Powerline, Devicons and similar glyphs render.',
			schemeLabel: 'Color scheme',
			schemeAuto: 'Follow interface (DSH default)',
			schemeSolarizedDark: 'Solarized Dark',
			schemeSolarizedLight: 'Solarized Light',
			schemeDracula: 'Dracula',
			schemeNord: 'Nord',
			schemeGruvboxDark: 'Gruvbox Dark',
			schemeOneDark: 'One Dark',
			schemeTokyoNight: 'Tokyo Night',
			schemeGithubDark: 'GitHub Dark',
			schemeGithubLight: 'GitHub Light',
			schemeCatppuccinMocha: 'Catppuccin Mocha',
			schemeEverforestDark: 'Everforest Dark',
			schemeAyuMirage: 'Ayu Mirage',
			nerdFont: 'Nerd Font icons',
			previewLabel: 'Nerd Font preview',
			lightSchemeLabel: 'Light UI scheme',
			darkSchemeLabel: 'Dark UI scheme',
			schemeFollowHost: 'Follow host default',
			highContrastLabel: 'High contrast (4.5:1)',
			cursorStyleLabel: 'Cursor style',
			cursorBlock: 'Block',
			cursorBar: 'Bar',
			cursorUnderline: 'Underline',
			cursorBlinkLabel: 'Cursor blink',
			lineHeightLabel: 'Line height',
			searchPlaceholder: 'Search terminal…',
			searchPrev: 'Previous',
			searchNext: 'Next',
			searchClose: 'Close search',
		}

		const CURSOR_STYLES = ['block', 'bar', 'underline']
		const DEFAULT_APPEARANCE = Object.freeze({
			scheme: 'auto',
			lightScheme: 'auto',
			darkScheme: 'auto',
			nerdFont: true,
			highContrast: false,
			cursorStyle: 'block',
			cursorBlink: true,
			lineHeight: 1.0,
		})

		function normalizeOptionalScheme(raw) {
			return typeof raw === 'string' && (raw === 'auto' || SCHEME_BY_ID.has(raw)) ? raw : 'auto'
		}

		function normalizeLineHeight(raw) {
			const num = Number(raw)
			if (!Number.isFinite(num)) return DEFAULT_APPEARANCE.lineHeight
			const clamped = Math.min(1.6, Math.max(1.0, num))
			return Math.round(clamped * 100) / 100
		}

		function normalizeAppearance(raw) {
			const value = raw !== null && typeof raw === 'object' ? raw : {}
			const scheme = normalizeOptionalScheme(value.scheme)
			const lightScheme = normalizeOptionalScheme(value.lightScheme)
			const darkScheme = normalizeOptionalScheme(value.darkScheme)
			const cursorStyle = CURSOR_STYLES.includes(value.cursorStyle)
				? value.cursorStyle
				: DEFAULT_APPEARANCE.cursorStyle
			return {
				scheme,
				lightScheme,
				darkScheme,
				nerdFont: value.nerdFont !== false,
				highContrast: value.highContrast === true,
				cursorStyle,
				cursorBlink: value.cursorBlink !== false,
				lineHeight: normalizeLineHeight(value.lineHeight),
			}
		}

		function appearanceEquals(a, b) {
			return (
				a.scheme === b.scheme &&
				a.lightScheme === b.lightScheme &&
				a.darkScheme === b.darkScheme &&
				a.nerdFont === b.nerdFont &&
				a.highContrast === b.highContrast &&
				a.cursorStyle === b.cursorStyle &&
				a.cursorBlink === b.cursorBlink &&
				a.lineHeight === b.lineHeight
			)
		}

		function resolveEffectiveScheme(current, hostColorScheme) {
			if (current === null || current === undefined) return undefined
			if (current.scheme !== 'auto') return SCHEME_BY_ID.get(current.scheme)
			const preferredId = hostColorScheme === 'light' ? current.lightScheme : current.darkScheme
			return preferredId !== 'auto' ? SCHEME_BY_ID.get(preferredId) : undefined
		}

		function resolveContrastRatio(current, effectiveScheme) {
			if (current?.highContrast === true) return 4.5
			return effectiveScheme === undefined ? 4.5 : 1
		}

		function readAppearance() {
			try {
				const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
				if (raw !== null && raw !== undefined) return normalizeAppearance(JSON.parse(raw))
			} catch {

			}
			return DEFAULT_APPEARANCE
		}

		let appearance = readAppearance()
		const appearanceListeners = new Set()

		function getAppearance() {
			return appearance
		}

		function subscribeAppearance(listener) {
			appearanceListeners.add(listener)
			return () => appearanceListeners.delete(listener)
		}

		function setAppearance(patch) {
			const next = normalizeAppearance({ ...appearance, ...patch })
			if (appearanceEquals(next, appearance)) return
			appearance = Object.freeze(next)
			try {
				globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(appearance))
			} catch {

			}
			for (const listener of [...appearanceListeners]) listener()
		}

		function useAppearance() {
			return React.useSyncExternalStore(subscribeAppearance, getAppearance, getAppearance)
		}

		let hostColorScheme = 'dark'
		const hostThemeListeners = new Set()

		function normalizeHostColorScheme(raw) {
			return raw === 'light' ? 'light' : 'dark'
		}

		function getHostColorScheme() {
			return hostColorScheme
		}

		function setHostColorScheme(raw) {
			const next = normalizeHostColorScheme(raw)
			if (next === hostColorScheme) return
			hostColorScheme = next
			for (const listener of [...hostThemeListeners]) listener()
		}

		function subscribeHostColorScheme(listener) {
			hostThemeListeners.add(listener)
			return () => hostThemeListeners.delete(listener)
		}

		function useHostColorScheme() {
			return React.useSyncExternalStore(subscribeHostColorScheme, getHostColorScheme, getHostColorScheme)
		}

		function hexToRgb(hex) {
			const digits = hex.slice(1)
			if (!/^[0-9a-f]+$/iu.test(digits)) return undefined
			if (digits.length === 3 || digits.length === 4) {
				const r = Number.parseInt(digits[0] + digits[0], 16)
				const g = Number.parseInt(digits[1] + digits[1], 16)
				const b = Number.parseInt(digits[2] + digits[2], 16)
				if (digits.length === 3) return [r, g, b]
				return [r, g, b, Number.parseInt(digits[3] + digits[3], 16) / 255]
			}
			if (digits.length === 6 || digits.length === 8) {
				const r = Number.parseInt(digits.slice(0, 2), 16)
				const g = Number.parseInt(digits.slice(2, 4), 16)
				const b = Number.parseInt(digits.slice(4, 6), 16)
				if (digits.length === 6) return [r, g, b]
				return [r, g, b, Number.parseInt(digits.slice(6, 8), 16) / 255]
			}
			return undefined
		}

		function cssChannels(color) {
			const value = String(color).trim()
			if (value.startsWith('#') && [4, 5, 7, 9].includes(value.length)) return hexToRgb(value)
			const parts = value.match(/[\d.]+/gu)?.map(Number)
			return parts !== undefined && parts.length >= 3 ? parts : undefined
		}

		function blendHex(foreground, background, alpha) {
			const fg = cssChannels(foreground) ?? [0, 0, 0]
			const bg = cssChannels(background) ?? [0, 0, 0]
			const channels = fg.slice(0, 3).map((channel, index) => Math.round(channel * alpha + bg[index] * (1 - alpha)))
			return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
		}

		function opaqueColor(color, background) {
			const channels = cssChannels(color)
			if (channels === undefined || channels.length < 3) return background()
			const alpha = channels[3] ?? 1
			if (alpha === 1) return `rgb(${channels.slice(0, 3).map(Math.round).join(', ')})`
			const surface = cssChannels(background()) ?? [0, 0, 0]
			return `#${channels
				.slice(0, 3)
				.map((channel, index) =>
					Math.round(channel * alpha + surface[index] * (1 - alpha))
						.toString(16)
						.padStart(2, '0'),
				)
				.join('')}`
		}

		function readComputedStyle(node) {
			try {
				if (node === null || node === undefined || typeof globalThis.getComputedStyle !== 'function') {
					return undefined
				}
				return globalThis.getComputedStyle(node)
			} catch {
				return undefined
			}
		}

		function readCssNumber(style, property) {
			try {
				if (typeof style?.getPropertyValue !== 'function') return Number.NaN
				return Number.parseInt(style.getPropertyValue(property), 10)
			} catch {
				return Number.NaN
			}
		}

		function buildTheme(scheme, host) {
			if (scheme !== null && scheme !== undefined) {
				const theme = {
					background: scheme.bg,
					foreground: scheme.fg,
					cursor: scheme.cursor ?? scheme.fg,
					cursorAccent: scheme.bg,
					selectionBackground: scheme.selectionBg ?? blendHex(scheme.fg, scheme.bg, 0.25),
					selectionForeground: scheme.fg,
				}
				for (let index = 0; index < ANSI_KEYS.length; index += 1) theme[ANSI_KEYS[index]] = scheme.ansi[index]
				return theme
			}
			const style = readComputedStyle(host)
			const background = opaqueColor(style?.backgroundColor, () => '#151517')
			const foreground = opaqueColor(style?.color, () => '#e6e6e6')
			return {
				background,
				foreground,
				cursor: foreground,
				cursorAccent: background,
				selectionBackground: blendHex(foreground, background, 0.3),
				selectionForeground: foreground,
			}
		}

		function terminalFontFamily(userList, nerdFont) {
			const parts = []
			if (typeof userList === 'string' && userList.trim() !== '') parts.push(userList)
			if (nerdFont) parts.push(`"${NERD_FONT_FAMILY}"`)
			parts.push(FALLBACK_FONT_STACK)
			return parts.join(', ')
		}

		let xtermModule
		let xtermPromise

		function validateXterm(loaded) {
			if (loaded === null || loaded === undefined || typeof loaded.Terminal !== 'function') {
				throw new Error('xterm chunk did not export a Terminal constructor')
			}
			return loaded
		}

		const XTERM_LOAD_TIMEOUT_MS = 15000

		function loadXterm() {
			if (xtermPromise === undefined) {
				let timer
				const rawLoad = Promise.resolve().then(() => require.async('./client.xterm.js'))
				const timeoutPromise = new Promise((_resolve, reject) => {
					timer = setTimeout(() => {
						reject(new Error(`xterm chunk load timed out after ${XTERM_LOAD_TIMEOUT_MS}ms`))
					}, XTERM_LOAD_TIMEOUT_MS)
					timer?.unref?.()
				})
				xtermPromise = Promise.race([rawLoad, timeoutPromise])
					.then((loaded) => {
						clearTimeout(timer)
						const valid = validateXterm(loaded)
						xtermModule = valid
						return valid
					})
					.catch((error) => {
						clearTimeout(timer)
						xtermPromise = undefined
						throw error
					})
			}
			return xtermPromise
		}

		function resetXterm() {
			xtermPromise = undefined
			xtermModule = undefined
		}

		function useXterm() {
			const [attempt, setAttempt] = React.useState(0)
			const [state, setState] = React.useState(() =>
				xtermModule === undefined
					? { status: 'loading', module: undefined, error: undefined }
					: { status: 'ready', module: xtermModule, error: undefined },
			)
			React.useEffect(() => {
				if (xtermModule !== undefined) {
					setState({ status: 'ready', module: xtermModule, error: undefined })
					return undefined
				}
				let alive = true
				setState({ status: 'loading', module: undefined, error: undefined })
				loadXterm().then(
					(value) => {
						if (alive) setState({ status: 'ready', module: value, error: undefined })
					},
					(error) => {
						console.error('[terminal-appearance] failed to load the xterm chunk', error)
						if (alive) setState({ status: 'error', module: undefined, error })
					},
				)
				return () => {
					alive = false
				}
			}, [attempt])
			const retry = () => {
				if (xtermModule === undefined) {
					xtermPromise = undefined
				}
				setAttempt((value) => value + 1)
			}
			return { ...state, retry }
		}

		function measureCellFromDom(element) {
			try {
				const measurer = element?.querySelector?.('.xterm-char-measure-element')
				const rect = measurer?.getBoundingClientRect?.()
				const width = Number(rect?.width)
				const height = Number(rect?.height)
				if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
					return { width, height }
				}
			} catch {
				// ignore DOM fallback errors
			}
			return undefined
		}

		function proposeDimensions(terminal) {
			const element = terminal?.element
			const parent = element?.parentElement
			if (element === null || element === undefined || parent === null || parent === undefined) return undefined
			const dimensions = terminal?._core?._renderService?.dimensions
			const cell = dimensions?.css?.cell
			let cellWidth = Number(cell?.width)
			let cellHeight = Number(cell?.height)
			if (!Number.isFinite(cellWidth) || !Number.isFinite(cellHeight) || cellWidth <= 0 || cellHeight <= 0) {
				const fallback = measureCellFromDom(element)
				if (fallback === undefined) return undefined
				cellWidth = fallback.width
				cellHeight = fallback.height
			}
			const options = terminal?.options ?? {}
			const scrollbarWidth = options.scrollback === 0 ? 0 : options.overviewRuler?.width || 14
			const parentStyle = readComputedStyle(parent)
			const style = readComputedStyle(element)
			if (parentStyle === undefined || style === undefined) return undefined
			const height = readCssNumber(parentStyle, 'height')
			const rawWidth = readCssNumber(parentStyle, 'width')
			const width = Number.isFinite(rawWidth) ? Math.max(0, rawWidth) : Number.NaN
			if (!Number.isFinite(height) || !Number.isFinite(width)) return undefined
			const paddingHeight =
				(readCssNumber(style, 'padding-top') || 0) + (readCssNumber(style, 'padding-bottom') || 0)
			const paddingWidth =
				(readCssNumber(style, 'padding-right') || 0) + (readCssNumber(style, 'padding-left') || 0)
			return {
				cols: Math.max(2, Math.floor((width - paddingWidth - scrollbarWidth) / cellWidth)),
				rows: Math.max(1, Math.floor((height - paddingHeight) / cellHeight)),
			}
		}

		function fitScreen(terminal, state, model, options = {}) {
			const dimensions = proposeDimensions(terminal)
			const environment = state?.environment
			if (dimensions === undefined || environment === undefined) return
			const cols = Math.min(dimensions.cols, environment.maxCols)
			const rows = Math.min(dimensions.rows, environment.maxRows)
			if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols < 2 || rows < 1) return
			if (typeof terminal?.resize !== 'function') return
			if (terminal.cols === cols && terminal.rows === rows) return
			terminal.resize(cols, rows)
			if (typeof options.onResize === 'function') {
				options.onResize(cols, rows)
			} else if (typeof model?.resize === 'function') {
				model.resize(cols, rows)
			}
		}

		function resolveBufferCellColors(terminal, fallbackBg, fallbackFg) {
			const active = terminal?.buffer?.active
			if (active === undefined || active === null || typeof active.getLine !== 'function') return undefined
			const baseY = typeof active.baseY === 'number' ? active.baseY : (active.viewportY ?? 0)
			const row = baseY + (active.cursorY ?? 0)
			const line = active.getLine(row)
			if (line === undefined || line === null || typeof line.getCell !== 'function') return undefined
			const cell = line.getCell(active.cursorX ?? 0)
			const theme = terminal?.options?.theme ?? {}
			const ansi = [
				theme.black, theme.red, theme.green, theme.yellow,
				theme.blue, theme.magenta, theme.cyan, theme.white,
				theme.brightBlack, theme.brightRed, theme.brightGreen, theme.brightYellow,
				theme.brightBlue, theme.brightMagenta, theme.brightCyan, theme.brightWhite,
			]
			const decodeColor = (isPalette, isRgb, rawColor, fallback) => {
				if (isRgb) {
					const r = (rawColor >> 16) & 255
					const g = (rawColor >> 8) & 255
					const b = rawColor & 255
					return `rgb(${r}, ${g}, ${b})`
				}
				if (isPalette) {
					if (rawColor >= 0 && rawColor < 16 && typeof ansi[rawColor] === 'string') return ansi[rawColor]
					if (rawColor >= 16 && rawColor < 232) {
						const idx = rawColor - 16
						const levels = [0, 95, 135, 175, 215, 255]
						const r = levels[Math.floor(idx / 36)]
						const g = levels[Math.floor((idx % 36) / 6)]
						const b = levels[idx % 6]
						return `rgb(${r}, ${g}, ${b})`
					}
					if (rawColor >= 232 && rawColor <= 255) {
						const v = 8 + (rawColor - 232) * 10
						return `rgb(${v}, ${v}, ${v})`
					}
				}
				return fallback
			}
			let fg = fallbackFg
			let bg = fallbackBg
			if (cell !== undefined && cell !== null) {
				try {
					const fgColor = typeof cell.getFgColor === 'function' ? cell.getFgColor() : undefined
					const bgColor = typeof cell.getBgColor === 'function' ? cell.getBgColor() : undefined
					const fgPalette = typeof cell.isFgPalette === 'function' && cell.isFgPalette()
					const fgRgb = typeof cell.isFgRGB === 'function' && cell.isFgRGB()
					const bgPalette = typeof cell.isBgPalette === 'function' && cell.isBgPalette()
					const bgRgb = typeof cell.isBgRGB === 'function' && cell.isBgRGB()
					fg = decodeColor(fgPalette, fgRgb, fgColor, fallbackFg)
					bg = decodeColor(bgPalette, bgRgb, bgColor, fallbackBg)
					if (typeof cell.isInverse === 'function' && cell.isInverse() !== 0) {
						const swap = fg
						fg = bg
						bg = swap
					}
				} catch {
					// fall back to theme colors
				}
			}
			return { background: bg, foreground: fg }
		}

		function observeTerminalCursor(terminal, host, preferredCursor) {
			if (typeof terminal?.onRender !== 'function') return { dispose() {} }
			const lastVars = new Map()
			const writeVar = (name, value) => {
				if (lastVars.get(name) === value) return
				lastVars.set(name, value)
				host?.style?.setProperty?.(name, value)
			}
			const applyColors = (background, foreground) => {
				const preferred = opaqueColor(preferredCursor?.(), () => background)
				const backgroundLuminance = luminance(background)
				const preferredLuminance = luminance(preferred)
				const contrast =
					(Math.max(backgroundLuminance, preferredLuminance) + 0.05) /
					(Math.min(backgroundLuminance, preferredLuminance) + 0.05)
				const fill = contrast >= 3 ? preferred : backgroundLuminance > 0.179 ? '#000000' : '#ffffff'
				writeVar('--terminal-cursor', fill)
				writeVar('--terminal-cursor-accent', luminance(fill) > 0.179 ? '#000000' : '#ffffff')
				writeVar('--terminal-cursor-cell-background', background)
				writeVar('--terminal-cursor-cell-foreground', foreground)
			}
			const updateFromBufferOrDom = () => {
				try {
					const hasBuffer = typeof terminal?.buffer?.active?.getLine === 'function'
					if (hasBuffer) {
						const theme = terminal?.options?.theme ?? {}
						const fallbackBg = theme.background ?? '#151517'
						const fallbackFg = theme.foreground ?? '#ffffff'
						const resolved = resolveBufferCellColors(terminal, fallbackBg, fallbackFg)
						if (resolved !== undefined) {
							applyColors(opaqueColor(resolved.background, () => fallbackBg), resolved.foreground)
							return
						}
					}
					// Fallback: DOM computed style when terminal.buffer is unavailable
					const cursor = host?.querySelector?.('.xterm-cursor') ?? null
					if (cursor === null) return
					cursor.classList.remove('xterm-cursor')
					let background
					let foreground
					try {
						const style = readComputedStyle(cursor)
						foreground = style?.color ?? '#ffffff'
						const scrollable = host?.querySelector?.('.xterm-scrollable-element') ?? null
						const surface = readComputedStyle(scrollable)
						background = opaqueColor(style?.backgroundColor, () => surface?.backgroundColor ?? '#151517')
					} finally {
						cursor.classList.add('xterm-cursor')
					}
					applyColors(background, foreground)
				} catch {

				}
			}

			let rafId
			let disposed = false
			const sub = terminal.onRender(() => {
				if (disposed) return
				const hasBuffer = typeof terminal?.buffer?.active?.getLine === 'function'
				if (hasBuffer && typeof globalThis.requestAnimationFrame === 'function') {
					if (rafId !== undefined) return
					rafId = globalThis.requestAnimationFrame(() => {
						rafId = undefined
						if (!disposed) updateFromBufferOrDom()
					})
					return
				}
				updateFromBufferOrDom()
			})
			return {
				dispose() {
					disposed = true
					if (rafId !== undefined && typeof globalThis.cancelAnimationFrame === 'function') {
						globalThis.cancelAnimationFrame(rafId)
						rafId = undefined
					}
					sub?.dispose?.()
				},
			}
		}

		function luminance(color) {
			const channels = cssChannels(color)
			if (channels === undefined) return 0
			const [r, g, b] = channels.slice(0, 3).map((channel) => {
				const value = channel / 255
				return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
			})
			return 0.2126 * r + 0.7152 * g + 0.0722 * b
		}

		function cx(...values) {
			return values.filter(Boolean).join(' ')
		}

		function DtaPlusIcon() {
			return h(
				'svg',
				{ width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
				h('path', {
					d: 'M8 3.5v9M3.5 8h9',
					stroke: 'currentColor',
					strokeWidth: '1.5',
					strokeLinecap: 'round',
				}),
			)
		}

		function TerminalGuideArtwork({ size = 36, className } = {}) {
			return h(
				'svg',
				{
					width: size,
					height: size,
					className,
					viewBox: '0 0 36 36',
					fill: 'none',
					'aria-hidden': 'true',
					xmlns: 'http://www.w3.org/2000/svg',
				},
				h('rect', {
					x: '4.5',
					y: '7',
					width: '27',
					height: '22',
					rx: '5',
					stroke: '#6f9bff',
					strokeWidth: '2.2',
				}),
				h('path', {
					d: 'M10.5 13.5 14.5 17.5 10.5 21.5',
					stroke: '#6f9bff',
					strokeWidth: '2.6',
					strokeLinecap: 'round',
					strokeLinejoin: 'round',
				}),
				h('path', { d: 'M17.5 21.5h6.5', stroke: '#a9c6ff', strokeWidth: '2.6', strokeLinecap: 'round' }),
				h('circle', { cx: '24.5', cy: '12.5', r: '1.8', fill: '#f2b84b' }),
				h('circle', { cx: '20.5', cy: '12.5', r: '1.8', fill: '#e87878' }),
				h('circle', { cx: '16.5', cy: '12.5', r: '1.8', fill: '#63c99a' }),
			)
		}

		function DtaButton({ variant = 'ghost', size = 'md', icon, className, children, type = 'button', ...rest }) {
			return h(
				'button',
				{
					type,
					className: cx('dta_button', `dta_button--${variant}`, `dta_button--${size}`, className),
					...rest,
				},
				icon === undefined || icon === null
					? null
					: h('span', { className: 'dta_buttonIcon', 'aria-hidden': 'true' }, icon),
				children,
			)
		}

		function DtaSwitch({ checked, onChange, label, disabled = false, title, className, autoFocus, describedBy }) {
			return h(
				'button',
				{
					type: 'button',
					role: 'switch',
					'aria-checked': checked,
					'aria-label': label,
					'aria-describedby': describedBy,
					title,
					disabled,
					autoFocus,
					className: cx('dta_switch', className),
					onClick: () => {
						onChange(!checked)
					},
				},
				h('span', { className: 'dta_switchThumb' }),
			)
		}

		function xtermErrorMessage(error) {
			if (error !== null && error !== undefined && typeof error.message === 'string' && error.message.trim() !== '') {
				return error.message
			}
			if (typeof error === 'string' && error.trim() !== '') return error
			return 'unknown'
		}

		function renderXtermLoadError({ t, error, onRetry }) {
			const translate = typeof t === 'function' ? t : (key) => key
			return h(
				'div',
				{ className: 'dta_empty', role: 'alert' },
				h(
					'p',
					{ className: 'dta_emptyMessage' },
					translate('xtermLoadFailed', { message: xtermErrorMessage(error) }),
				),
				h(
					DtaButton,
					{
						variant: 'primary',
						size: 'sm',
						onClick: onRetry,
					},
					translate('retry'),
				),
			)
		}

		function findTabChip(node) {
			if (node === null || node === undefined || typeof node.closest !== 'function') return null
			try {
				return node.closest('[data-dockkit-tab], [data-dockkit-float-grip]') ?? null
			} catch {
				return null
			}
		}

		const URL_MATCH_PATTERN = /https?:\/\/[^\s"'<>()[\]{}]+/gu

		function extractUrlLinks(text) {
			if (typeof text !== 'string' || !text.includes('://')) return []
			const results = []
			URL_MATCH_PATTERN.lastIndex = 0
			let match
			while ((match = URL_MATCH_PATTERN.exec(text)) !== null) {
				let url = match[0]
				while (url.length > 0 && /[.,;:!?]$/u.test(url)) url = url.slice(0, -1)
				if (!/^https?:\/\/\S+$/iu.test(url)) continue
				results.push({ start: match.index, end: match.index + url.length, url })
			}
			return results
		}

		function openExternalUrl(url) {
			if (typeof url !== 'string' || !/^https?:\/\//iu.test(url)) return
			try {
				globalThis.open?.(url, '_blank', 'noopener,noreferrer')
			} catch {
				// ignore blocked popup / missing window.open
			}
		}

		function buildStringToCellMap(line) {
			if (line === undefined || line === null || typeof line.getCell !== 'function') return null
			const length = Number(line.length)
			if (!Number.isFinite(length) || length <= 0) return null
			const startMap = []
			const endMap = []
			for (let col = 0; col < length; col += 1) {
				const cell = line.getCell(col)
				if (cell === undefined || cell === null) continue
				const width = typeof cell.getWidth === 'function' ? cell.getWidth() : 1
				if (width === 0) continue
				const chars = typeof cell.getChars === 'function' ? cell.getChars() : ''
				const text = chars.length > 0 ? chars : ' '
				const endCol = col + Math.max(1, width)
				for (let k = 0; k < text.length; k += 1) {
					startMap.push(col)
					endMap.push(endCol)
				}
			}
			return { startMap, endMap }
		}

		function mapStringSpanToCells(cellMap, startIndex, endExclusive) {
			if (cellMap === null || cellMap.startMap.length === 0 || endExclusive <= startIndex) {
				return { col: startIndex, endCol: endExclusive }
			}
			const clampedStart = Math.min(cellMap.startMap.length - 1, Math.max(0, startIndex))
			const clampedLast = Math.min(cellMap.endMap.length - 1, Math.max(clampedStart, endExclusive - 1))
			return {
				col: cellMap.startMap[clampedStart],
				endCol: cellMap.endMap[clampedLast],
			}
		}

		function registerWebLinksProvider(emulator) {
			if (typeof emulator?.registerLinkProvider !== 'function') return { dispose() {} }
			return emulator.registerLinkProvider({
				provideLinks(lineNumber, callback) {
					try {
						const buffer = emulator?.buffer?.active
						const line = buffer?.getLine?.(lineNumber - 1)
						if (line === undefined || line === null || typeof line.translateToString !== 'function') {
							callback(undefined)
							return
						}
						const text = line.translateToString(true)
						const matches = extractUrlLinks(text)
						if (matches.length === 0) {
							callback(undefined)
							return
						}
						const cellMap = buildStringToCellMap(line)
						callback(
							matches.map((item) => {
								const span = mapStringSpanToCells(cellMap, item.start, item.end)
								return {
									range: {
										start: { x: span.col + 1, y: lineNumber },
										end: { x: span.endCol, y: lineNumber },
									},
									text: item.url,
									activate(event, uri) {
										if (event && !event.ctrlKey && !event.metaKey) return
										openExternalUrl(uri)
									},
								}
							}),
						)
					} catch {
						callback(undefined)
					}
				},
			})
		}

		function findBufferMatches(terminal, query) {
			if (typeof query !== 'string' || query.length === 0) return []
			const active = terminal?.buffer?.active
			if (active === undefined || active === null || typeof active.getLine !== 'function') return []
			const length = Number(active.length)
			if (!Number.isFinite(length) || length <= 0) return []
			const needle = query.toLowerCase()
			const matches = []
			const MAX_MATCHES = 500
			for (let row = 0; row < length && matches.length < MAX_MATCHES; row += 1) {
				const line = active.getLine(row)
				if (line === undefined || line === null || typeof line.translateToString !== 'function') continue
				const rawText = line.translateToString(true)
				if (rawText.length === 0) continue
				const haystack = rawText.toLowerCase()
				let cellMap
				let fromIndex = 0
				while (matches.length < MAX_MATCHES) {
					const idx = haystack.indexOf(needle, fromIndex)
					if (idx === -1) break
					if (cellMap === undefined) cellMap = buildStringToCellMap(line)
					const span = mapStringSpanToCells(cellMap, idx, idx + query.length)
					matches.push({ row, col: span.col, length: Math.max(1, span.endCol - span.col) })
					fromIndex = idx + Math.max(1, needle.length)
				}
			}
			return matches
		}

		function TerminalSearchBar({ query, matchCount, activeIndex, onQueryChange, onPrev, onNext, onClose, t }) {
			const inputRef = React.useRef(null)
			React.useEffect(() => {
				inputRef.current?.focus?.()
				inputRef.current?.select?.()
			}, [])
			const translate = typeof t === 'function' ? t : (key) => key
			const countText =
				query.length === 0
					? ''
					: matchCount === 0
						? '0/0'
						: `${activeIndex + 1}/${matchCount}`
			return h(
				'div',
				{ className: 'dta_searchBar', role: 'search' },
				h('input', {
					ref: inputRef,
					className: 'dta_searchInput',
					type: 'text',
					value: query,
					placeholder: translate('searchPlaceholder'),
					'aria-label': translate('searchPlaceholder'),
					onChange: (event) => onQueryChange(event.currentTarget.value),
					onKeyDown: (event) => {
						event.stopPropagation?.()
						if (event.key === 'Escape') {
							event.preventDefault?.()
							onClose()
						} else if (event.key === 'Enter') {
							event.preventDefault?.()
							if (event.shiftKey) onPrev()
							else onNext()
						}
					},
				}),
				countText !== '' ? h('span', { className: 'dta_searchCount' }, countText) : null,
				h(
					'button',
					{
						type: 'button',
						className: 'dta_searchBtn',
						title: translate('searchPrev'),
						'aria-label': translate('searchPrev'),
						onClick: onPrev,
					},
					'↑',
				),
				h(
					'button',
					{
						type: 'button',
						className: 'dta_searchBtn',
						title: translate('searchNext'),
						'aria-label': translate('searchNext'),
						onClick: onNext,
					},
					'↓',
				),
				h(
					'button',
					{
						type: 'button',
						className: 'dta_searchBtn',
						title: translate('searchClose'),
						'aria-label': translate('searchClose'),
						onClick: onClose,
					},
					'×',
				),
			)
		}

		function reloadNerdFontIntoTerminal(emulator, shouldLoad, isDisposed) {
			if (!shouldLoad || globalThis.document?.fonts === undefined) return
			globalThis.document.fonts
				.load(`16px "${NERD_FONT_FAMILY}"`)
				.then(() => {
					if (isDisposed()) return
					emulator.clearTextureAtlas?.()
					emulator.refresh?.(0, Math.max(0, (emulator.rows ?? 1) - 1))
				})
				.catch(() => {})
		}

		function TerminalScreen({ state, model, visible, label, theme, t }) {
			const currentAppearance = useAppearance()
			const xtermState = useXterm()
			const xterm = xtermState.module
			const host = React.useRef(null)
			const terminal = React.useRef(undefined)
			const lastRevision = React.useRef(0)
			const prevNerdFont = React.useRef(currentAppearance.nerdFont)
			const searchTimer = React.useRef(undefined)
			const live = React.useRef({ state, visible })
			live.current = { state, visible }

			const [searchOpen, setSearchOpen] = React.useState(false)
			const [searchQuery, setSearchQuery] = React.useState('')
			const [searchState, setSearchState] = React.useState({ matches: [], index: 0 })

			React.useEffect(() => () => {
				if (searchTimer.current !== undefined) {
					clearTimeout(searchTimer.current)
					searchTimer.current = undefined
				}
			}, [])

			const scheme = resolveEffectiveScheme(currentAppearance, theme?.active?.colorScheme)
			const contrastRatio = resolveContrastRatio(currentAppearance, scheme)
			const fontFamily = terminalFontFamily(theme.fontFamilies.terminal, currentAppearance.nerdFont)
			const fontSize = theme.fontSizes.terminal
			const latest = React.useRef({
				scheme,
				contrastRatio,
				fontFamily,
				fontSize,
				cursorStyle: currentAppearance.cursorStyle,
				cursorBlink: currentAppearance.cursorBlink,
				lineHeight: currentAppearance.lineHeight,
				cursor: '#ffffff',
			})
			latest.current = {
				scheme,
				contrastRatio,
				fontFamily,
				fontSize,
				cursorStyle: currentAppearance.cursorStyle,
				cursorBlink: currentAppearance.cursorBlink,
				lineHeight: currentAppearance.lineHeight,
				cursor: latest.current.cursor,
			}

			const applyTheme = React.useRef(() => {})
			const cancelPendingResize = React.useRef(() => {})

			const focusMatch = (matches, index) => {
				const emulator = terminal.current
				const match = matches[index]
				if (emulator === undefined || match === undefined) return
				emulator.select?.(match.col, match.row, match.length)
				emulator.scrollToLine?.(Math.max(0, match.row - Math.floor((emulator.rows ?? 1) / 3)))
			}

			const runSearchNow = (queryText) => {
				const matches = findBufferMatches(terminal.current, queryText)
				const index = matches.length > 0 ? matches.length - 1 : 0
				setSearchState({ matches, index })
				if (matches.length > 0) focusMatch(matches, index)
				else terminal.current?.clearSelection?.()
				return matches
			}

			const updateSearchQuery = (nextQuery) => {
				setSearchQuery(nextQuery)
				if (searchTimer.current !== undefined) {
					clearTimeout(searchTimer.current)
					searchTimer.current = undefined
				}
				if (nextQuery.length === 0) {
					setSearchState({ matches: [], index: 0 })
					terminal.current?.clearSelection?.()
					return
				}
				searchTimer.current = setTimeout(() => {
					searchTimer.current = undefined
					runSearchNow(nextQuery)
				}, 80)
				searchTimer.current?.unref?.()
			}

			const stepSearch = (delta) => {
				if (searchTimer.current !== undefined) {
					clearTimeout(searchTimer.current)
					searchTimer.current = undefined
					const flushed = runSearchNow(searchQuery)
					if (flushed.length === 0) return
					const nextIndex = (flushed.length - 1 + delta + flushed.length) % flushed.length
					setSearchState({ matches: flushed, index: nextIndex })
					focusMatch(flushed, nextIndex)
					return
				}
				const matches = searchState.matches
				if (matches.length === 0) return
				const nextIndex = (searchState.index + delta + matches.length) % matches.length
				setSearchState({ matches, index: nextIndex })
				focusMatch(matches, nextIndex)
			}

			const closeSearch = () => {
				if (searchTimer.current !== undefined) {
					clearTimeout(searchTimer.current)
					searchTimer.current = undefined
				}
				setSearchOpen(false)
				terminal.current?.focus?.()
			}

			React.useLayoutEffect(() => {
				if (xterm === undefined || host.current === null) return undefined
				const node = host.current
				const emulator = new xterm.Terminal({
					minimumContrastRatio: latest.current.contrastRatio,
					cursorStyle: latest.current.cursorStyle,
					cursorBlink: latest.current.cursorBlink,
					lineHeight: latest.current.lineHeight,
					customGlyphs: true,
					rescaleOverlappingGlyphs: true,
					fontSize: latest.current.fontSize,
					fontFamily: latest.current.fontFamily,
					scrollback: live.current.state.environment?.scrollback ?? 0,
				})
				emulator.open(node)
				if (typeof emulator.attachCustomKeyEventHandler === 'function') {
					emulator.attachCustomKeyEventHandler((event) => {
						if ((event.ctrlKey || event.metaKey) && event.shiftKey && String(event.key).toLowerCase() === 'f') {
							return false
						}
						return true
					})
				}
				terminal.current = emulator
				lastRevision.current = 0

				applyTheme.current = () => {
					const palette = latest.current.scheme
					if (palette === undefined) {
						node.style.background = ''
						node.style.color = ''
						node.style.removeProperty('--dta-terminal-bg')
					} else {
						node.style.background = palette.bg
						node.style.color = palette.fg
						node.style.setProperty('--dta-terminal-bg', palette.bg)
					}
					const nextTheme = buildTheme(palette, node)
					latest.current.cursor = nextTheme.cursor
					emulator.options.theme = nextTheme
				}
				applyTheme.current()

				const input = emulator.onData((data) => model.write(data))
				const cursor = observeTerminalCursor(emulator, node, () => latest.current.cursor)
				const links = registerWebLinksProvider(emulator)

				let resizeTimer
				let pendingCols
				let pendingRows
				let disposed = false
				const clearPendingResize = () => {
					if (resizeTimer !== undefined) {
						clearTimeout(resizeTimer)
						resizeTimer = undefined
					}
				}
				cancelPendingResize.current = clearPendingResize
				const scheduleModelResize = (cols, rows) => {
					pendingCols = cols
					pendingRows = rows
					clearPendingResize()
					resizeTimer = setTimeout(() => {
						resizeTimer = undefined
						if (!disposed && typeof model?.resize === 'function') {
							model.resize(pendingCols, pendingRows)
						}
					}, 60)
					resizeTimer?.unref?.()
				}
				const measure = () => {
					const liveState = live.current
					if (!liveState.visible || !liveState.state.writable) return
					if (node.clientWidth === 0 || node.clientHeight === 0) return
					fitScreen(emulator, liveState.state, model, { onResize: scheduleModelResize })
				}
				const observer = new ResizeObserver(measure)
				observer.observe(node)

				reloadNerdFontIntoTerminal(emulator, getAppearance().nerdFont, () => disposed)

				return () => {
					disposed = true
					clearPendingResize()
					cancelPendingResize.current = () => {}
					observer.disconnect()
					links?.dispose?.()
					input.dispose()
					cursor.dispose()
					emulator.dispose()
					terminal.current = undefined
					applyTheme.current = () => {}
				}
			}, [xterm, model])

			React.useLayoutEffect(() => {
				const emulator = terminal.current
				if (emulator === undefined || host.current === null) return
				const fontChanged =
					emulator.options.fontFamily !== fontFamily ||
					emulator.options.fontSize !== fontSize ||
					emulator.options.lineHeight !== currentAppearance.lineHeight
				emulator.options.fontFamily = fontFamily
				emulator.options.fontSize = fontSize
				emulator.options.lineHeight = currentAppearance.lineHeight
				emulator.options.minimumContrastRatio = contrastRatio
				emulator.options.cursorStyle = currentAppearance.cursorStyle
				emulator.options.cursorBlink = currentAppearance.cursorBlink
				applyTheme.current()
				const nerdFontTurnedOn = !prevNerdFont.current && currentAppearance.nerdFont
				prevNerdFont.current = currentAppearance.nerdFont
				let cancelled = false
				if (nerdFontTurnedOn) {
					reloadNerdFontIntoTerminal(emulator, true, () => cancelled || terminal.current !== emulator)
				}
				if (
					fontChanged &&
					live.current.visible &&
					live.current.state.writable &&
					host.current.clientWidth !== 0 &&
					host.current.clientHeight !== 0
				) {
					cancelPendingResize.current()
					fitScreen(emulator, live.current.state, model)
				}
				return () => {
					cancelled = true
				}
			}, [
				fontFamily,
				fontSize,
				contrastRatio,
				currentAppearance.scheme,
				currentAppearance.lightScheme,
				currentAppearance.darkScheme,
				currentAppearance.nerdFont,
				currentAppearance.highContrast,
				currentAppearance.cursorStyle,
				currentAppearance.cursorBlink,
				currentAppearance.lineHeight,
				theme.revision,
				theme?.active?.colorScheme,
				xterm,
				model,
			])

			React.useLayoutEffect(() => {
				const emulator = terminal.current
				const render = state.render
				if (emulator === undefined || render === undefined || render.revision <= lastRevision.current) return
				lastRevision.current = render.revision
				if (render.frame.type === 'snapshot') {
					emulator.reset()
					emulator.resize(render.frame.info.cols, render.frame.info.rows)
				}
				emulator.write(render.frame.type === 'snapshot' ? render.frame.screen : render.frame.data, () => {
					model.acknowledge(render.revision)
				})
			}, [state.render, xterm, model])

			React.useLayoutEffect(() => {
				const emulator = terminal.current
				if (emulator === undefined) return
				emulator.options.disableStdin = !state.writable
				const node = host.current
				if (visible && state.writable && node?.clientWidth !== 0 && node?.clientHeight !== 0) {
					cancelPendingResize.current()
					fitScreen(emulator, state, model)
				} else if (state.info !== undefined && !state.writable) {
					cancelPendingResize.current()
					emulator.resize(state.info.cols, state.info.rows)
				}
			}, [visible, state.writable, state.info?.cols, state.info?.rows, xterm, model])

			React.useEffect(() => {
				terminal.current?.textarea?.setAttribute('aria-label', label)
			}, [label, xterm])

			React.useEffect(() => {
				if (visible && state.writable && !searchOpen) terminal.current?.focus()
			}, [visible, state.writable, searchOpen, xterm])

			if (xtermState.status === 'error') {
				return renderXtermLoadError({ t, error: xtermState.error, onRetry: xtermState.retry })
			}

			const onKeyDown = (event) => {
				if ((event.ctrlKey || event.metaKey) && event.shiftKey && String(event.key).toLowerCase() === 'f') {
					event.preventDefault?.()
					event.stopPropagation?.()
					setSearchOpen(true)
					if (searchQuery.length > 0) {
						runSearchNow(searchQuery)
					} else {
						setSearchState({ matches: [], index: 0 })
					}
				}
			}

			return h(
				'div',
				{ className: 'dta_screenWrap', onKeyDown },
				searchOpen
					? h(TerminalSearchBar, {
							query: searchQuery,
							matchCount: searchState.matches.length,
							activeIndex: searchState.index,
							onQueryChange: updateSearchQuery,
							onPrev: () => stepSearch(-1),
							onNext: () => stepSearch(1),
							onClose: closeSearch,
							t,
						})
					: null,
				h('div', { className: 'dta_screen', ref: host }),
			)
		}

		function TerminalBody({ useTabInfo, useTerminal, useTheme, view, t }) {
			const { tab } = useTabInfo()
			const theme = useTheme((value) => value)
			const model = view(tab.id)
			const state = useTerminal(tab.id)

			React.useEffect(() => model.mount(), [model])

			if (state === undefined) return null

			const newTerminal = h(
				DtaButton,
				{
					variant: 'primary',
					size: state.issue === 'missingTerminal' ? 'md' : 'sm',
					icon: h(DtaPlusIcon, {}),
					onClick: () => {
						tab.actions.openTab(TAB_KIND, { replaceTab: true })
					},
				},
				t('new'),
			)

			if (state.issue === 'missingTerminal') {
				return h(
					'section',
					{ className: 'dta_root', 'data-sidebar-terminal': true },
					h(
						'div',
						{ className: 'dta_empty' },
						h(
							'svg',
							{ width: '36', height: '36', viewBox: '0 0 28 28', fill: 'none', 'aria-hidden': 'true' },
							h('rect', { x: '3', y: '5', width: '22', height: '19', rx: '3', fill: '#17191d' }),
							h('path', {
								d: 'm8 10 4 4-4 4M15 18h5',
								stroke: '#fff',
								strokeWidth: '1.7',
								strokeLinecap: 'round',
								strokeLinejoin: 'round',
							}),
						),
						h('p', { className: 'dta_emptyMessage', role: 'alert' }, t('missingTerminal')),
						newTerminal,
					),
				)
			}

			const error =
				state.phase === 'disconnected'
					? undefined
					: state.issue === undefined
						? state.error ?? state.info?.error
						: t(state.issue)
			let status
			if (state.phase === 'idle' || state.phase === 'loading') status = t('loading')
			else if (state.phase === 'creating' || state.phase === 'connecting' || state.phase === 'disconnected')
				status = t(state.phase)
			else if (state.info?.state === 'exited') status = t('exited', { code: String(state.info.exitCode ?? '—') })
			else if (state.info?.state === 'failed') status = t('unavailable')
			else if (state.phase === 'closed') status = t('closed')

			const ended = state.info?.state === 'exited' || state.phase === 'closed'
			const retry = !ended && (state.phase === 'failed' || state.phase === 'disconnected')
			const readOnly = state.phase === 'connected' && state.info?.state === 'running' && !state.writable

			const statusChildren = []
			if (status !== undefined) statusChildren.push(h('span', { key: 'status' }, status))
			if (readOnly) {
				statusChildren.push(
					' ',
					h(
						DtaButton,
						{
							key: 'control',
							variant: 'outline',
							size: 'sm',
							onClick: () => {
								model.connect()
							},
						},
						t('control'),
					),
				)
			}
			if (retry) {
				statusChildren.push(
					h(
						DtaButton,
						{
							key: 'retry',
							variant: 'outline',
							size: 'sm',
							onClick: () => {
								if (state.info === undefined) model.refresh()
								else model.connect()
							},
						},
						t(state.phase === 'disconnected' ? 'reconnect' : 'retry'),
					),
				)
			}
			if (ended) statusChildren.push(React.cloneElement(newTerminal, { key: 'new' }))

			return h(
				'section',
				{ className: 'dta_root', 'data-sidebar-terminal': true },
				status !== undefined || retry || readOnly
					? h('div', { className: 'dta_status', role: 'status' }, statusChildren)
					: null,
				state.info !== undefined
					? h(TerminalScreen, {
							state,
							model,
							visible: tab.visible,
							label: t('title'),
							theme,
							t,
						})
					: null,
				error !== undefined ? h('p', { className: 'dta_error', role: 'alert' }, t('failed', { message: error })) : null,
			)
		}

		function TerminalTitle({ useTabInfo, useTerminal, view, t }) {
			const { tab } = useTabInfo()
			const title = useTerminal(tab.id, (value) => value?.info?.title ?? value?.title) ?? tab.title
			const [editing, setEditing] = React.useState(false)
			const input = React.useRef(null)
			const label = React.useRef(null)
			const cancelled = React.useRef(false)

			React.useLayoutEffect(() => {
				if (editing) return undefined
				const chip = findTabChip(label.current)
				const rename = (event) => {
					event.stopPropagation()
					cancelled.current = false
					setEditing(true)
				}
				chip?.addEventListener('dblclick', rename)
				return () => {
					chip?.removeEventListener('dblclick', rename)
				}
			}, [editing])

			React.useLayoutEffect(() => {
				if (!editing) return
				input.current?.focus()
				input.current?.select()
			}, [editing])

			const icon = h(
				'svg',
				{ width: '16', height: '16', viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
				h('path', { d: 'M3 4L7 8L3 12', stroke: 'currentColor' }),
				h('path', { d: 'M9 12H13', stroke: 'currentColor' }),
			)

			return h(
				React.Fragment,
				null,
				icon,
				editing
					? h('input', {
							ref: input,
							className: 'dta_titleInput',
							defaultValue: title,
							maxLength: 120,
							'aria-label': t('rename'),
							onPointerDown: (event) => {
								event.stopPropagation()
							},
							onClick: (event) => {
								event.stopPropagation()
							},
							onDoubleClick: (event) => {
								event.stopPropagation()
							},
							onBlur: (event) => {
								setEditing(false)
								const next = event.currentTarget.value.trim()
								if (!cancelled.current && next !== '' && next !== title) view(tab.id).rename(next)
							},
							onKeyDown: (event) => {
								event.stopPropagation()
								if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
								if (event.key === 'Escape') {
									cancelled.current = true
									event.currentTarget.blur()
								} else if (event.key === 'Enter') {
									event.currentTarget.blur()
								}
							},
						})
					: h('span', { ref: label, className: 'dta_title' }, title),
			)
		}

		function renderPreviewCursor(style, color) {
			if (style === 'bar') {
				return h('span', {
					className: 'dta_termPreviewCursor',
					style: { width: '2px', height: '13px', background: color },
				})
			}
			if (style === 'underline') {
				return h('span', {
					className: 'dta_termPreviewCursor',
					style: { width: '7px', height: '2px', background: color },
				})
			}
			return h('span', {
				className: 'dta_termPreviewCursor',
				style: { width: '7px', height: '13px', background: color },
			})
		}

		function TerminalAppearanceRow({ t, useTheme }) {
			const current = useAppearance()
			const subscribedHostColorScheme = useHostColorScheme()
			const hostTheme = typeof useTheme === 'function' ? useTheme((value) => value) : undefined
			const hostColorScheme = normalizeHostColorScheme(
				typeof useTheme === 'function' ? hostTheme?.active?.colorScheme : subscribedHostColorScheme,
			)
			const effectiveScheme = resolveEffectiveScheme(current, hostColorScheme)
			const previewBg = effectiveScheme?.bg ?? (hostColorScheme === 'light' ? '#fafafa' : '#151517')
			const previewFg = effectiveScheme?.fg ?? (hostColorScheme === 'light' ? '#24292f' : '#e6e6e6')
			const previewCursor = effectiveScheme?.cursor ?? previewFg
			const previewGreen = effectiveScheme?.ansi?.[2] ?? '#3fb950'
			const previewRed = effectiveScheme?.ansi?.[1] ?? '#f85149'
			const previewBlue = effectiveScheme?.ansi?.[4] ?? '#58a6ff'
			const previewMuted = effectiveScheme?.ansi?.[8] ?? '#8b949e'

			const schemeOptions = [
				{ id: 'auto', label: t('schemeAuto') },
				...COLOR_SCHEMES.map((scheme) => ({
					id: scheme.id,
					label: schemeLabel(scheme.id, t),
				})),
			]
			const pairOptions = [
				{ id: 'auto', label: t('schemeFollowHost') },
				...COLOR_SCHEMES.map((scheme) => ({
					id: scheme.id,
					label: schemeLabel(scheme.id, t),
				})),
			]
			const cursorOptions = [
				{ id: 'block', label: t('cursorBlock') },
				{ id: 'bar', label: t('cursorBar') },
				{ id: 'underline', label: t('cursorUnderline') },
			]
			const promptPrefix = current.nerdFont ? '\uF015 ~/dsh \uE0B0 main \uE725' : '~/dsh (main)'
			const previewStyle = {
				background: previewBg,
				color: previewFg,
				lineHeight: String(current.lineHeight),
			}

			return h(
				'div',
				{ className: 'dta_settingsRow' },
				h(
					'div',
					{ className: 'dta_settingsText' },
					h('div', { className: 'dta_settingsTitle' }, t('appearanceTitle')),
					h('div', { className: 'dta_settingsDesc' }, t('appearanceDescription')),
					h(
						'div',
						{
							className: 'dta_termPreview',
							role: 'img',
							'aria-label': t('previewLabel'),
							title: t('previewLabel'),
							style: previewStyle,
						},
						h(
							'div',
							{ className: 'dta_termPreviewBar' },
							h('span', { className: 'dta_termPreviewDot', style: { background: '#ff5f56' } }),
							h('span', { className: 'dta_termPreviewDot', style: { background: '#ffbd2e' } }),
							h('span', { className: 'dta_termPreviewDot', style: { background: '#27c93f' } }),
							current.nerdFont
								? h('span', { style: { marginLeft: '6px', color: previewMuted, fontSize: '11px' } }, NERD_FONT_SAMPLE)
								: null,
						),
						h(
							'div',
							{ className: 'dta_termPreviewBody' },
							h(
								'div',
								{ className: 'dta_termPreviewLine' },
								h('span', { style: { color: previewBlue } }, promptPrefix),
								' git diff --stat',
							),
							h(
								'div',
								{ className: 'dta_termPreviewLine', style: { color: previewGreen } },
								'+ const mode = "seatbelt"',
							),
							h(
								'div',
								{ className: 'dta_termPreviewLine', style: { color: previewRed } },
								'- const mode = "straitjacket"',
							),
							h(
								'div',
								{ className: 'dta_termPreviewLine' },
								h('span', { style: { color: previewMuted } }, '$ '),
								renderPreviewCursor(current.cursorStyle, previewCursor),
							),
						),
					),
				),
				h(
					'div',
					{ className: 'dta_settingsControls' },
					h(
						'label',
						{ className: 'dta_field' },
						h('span', null, t('schemeLabel')),
						h(
							'select',
							{
								className: 'dta_select',
								value: current.scheme,
								onChange: (event) => setAppearance({ scheme: event.currentTarget.value }),
							},
							schemeOptions.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
						),
					),
					current.scheme === 'auto'
						? h(
								'label',
								{ className: 'dta_field' },
								h('span', null, t('lightSchemeLabel')),
								h(
									'select',
									{
										className: 'dta_select',
										value: current.lightScheme,
										onChange: (event) => setAppearance({ lightScheme: event.currentTarget.value }),
									},
									pairOptions.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
								),
							)
						: null,
					current.scheme === 'auto'
						? h(
								'label',
								{ className: 'dta_field' },
								h('span', null, t('darkSchemeLabel')),
								h(
									'select',
									{
										className: 'dta_select',
										value: current.darkScheme,
										onChange: (event) => setAppearance({ darkScheme: event.currentTarget.value }),
									},
									pairOptions.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
								),
							)
						: null,
					h(
						'label',
						{ className: 'dta_field' },
						h('span', null, t('cursorStyleLabel')),
						h(
							'select',
							{
								className: 'dta_select',
								value: current.cursorStyle,
								onChange: (event) => setAppearance({ cursorStyle: event.currentTarget.value }),
							},
							cursorOptions.map((option) => h('option', { key: option.id, value: option.id }, option.label)),
						),
					),
					h(
						'label',
						{ className: 'dta_field' },
						h('span', null, `${t('lineHeightLabel')} (${current.lineHeight.toFixed(1)})`),
						h('input', {
							type: 'range',
							min: '1',
							max: '1.6',
							step: '0.1',
							value: String(current.lineHeight),
							'aria-label': t('lineHeightLabel'),
							onChange: (event) => setAppearance({ lineHeight: Number(event.currentTarget.value) }),
						}),
					),
					h(
						'label',
						{ className: 'dta_toggle' },
						h('span', null, t('nerdFont')),
						h(DtaSwitch, {
							checked: current.nerdFont,
							label: t('nerdFont'),
							onChange: (next) => setAppearance({ nerdFont: next }),
						}),
					),
					h(
						'label',
						{ className: 'dta_toggle' },
						h('span', null, t('highContrastLabel')),
						h(DtaSwitch, {
							checked: current.highContrast,
							label: t('highContrastLabel'),
							onChange: (next) => setAppearance({ highContrast: next }),
						}),
					),
					h(
						'label',
						{ className: 'dta_toggle' },
						h('span', null, t('cursorBlinkLabel')),
						h(DtaSwitch, {
							checked: current.cursorBlink,
							label: t('cursorBlinkLabel'),
							onChange: (next) => setAppearance({ cursorBlink: next }),
						}),
					),
				),
			)
		}

		function schemeLabel(id, t) {
			const dictionaryKey = `scheme${id
				.split('-')
				.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
				.join('')}`
			return dictionaryKey in zh || dictionaryKey in en ? t(dictionaryKey) : id
		}

		const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs', 'webTerminals', 'theme']

		function apply(ctx) {
			const t = ctx.locale.bind(NS)

			ctx.effect(() => registerStyles(), 'terminal-appearance: styles')
			if (getAppearance().nerdFont === true) {
				globalThis.document?.fonts?.load(`16px "${NERD_FONT_FAMILY}"`)?.catch(() => {})
			}
			ctx.effect(() => {
				if (typeof globalThis.addEventListener !== 'function') return () => {}
				const onStorage = (event) => {
					if (event?.key !== STORAGE_KEY && event?.key !== null) return
					const next = readAppearance()
					if (appearanceEquals(next, appearance)) return
					appearance = Object.freeze(next)
					for (const listener of [...appearanceListeners]) listener()
				}
				globalThis.addEventListener('storage', onStorage)
				return () => {
					globalThis.removeEventListener?.('storage', onStorage)
				}
			}, 'terminal-appearance: cross-tab appearance sync')
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'terminal-appearance: copy')
			ctx.effect(() => {
				const syncHostTheme = () => {
					setHostColorScheme(ctx.theme?.getTheme?.()?.active?.colorScheme)
				}
				syncHostTheme()
				const dispose = typeof ctx.on === 'function' ? ctx.on('theme/change', syncHostTheme) : undefined
				return () => {
					if (typeof dispose === 'function') dispose()
					setHostColorScheme('dark')
				}
			}, 'terminal-appearance: host theme sync')

			const occurrence = (sessionId, key) =>
				ctx.sidebarRight.tabDomain.occurrence(sessionId, { id: key }).navigation.getSnapshot()
			const targetParams = (sessionId, key) => occurrence(sessionId, key).params
			const terminalId = (sessionId, key) => {
				const params = targetParams(sessionId, key)
				return params !== undefined && 'terminalId' in params ? params.terminalId : undefined
			}
			const view = (sessionId, key) => {
				const params = targetParams(sessionId, key)
				return ctx.webTerminals.view(
					sessionId,
					key,
					occurrence(sessionId, key).address,
					terminalId(sessionId, key),
					params !== undefined && 'shellPath' in params ? params.shellPath : undefined,
				)
			}
			const injectFace = (sessionId) => ({
				view: (key) => view(sessionId, key),
				keyedHooks: { terminal: (key) => view(sessionId, key).state },
			})

			const theme = {
				getSnapshot: () => ctx.theme.getTheme(),
				subscribe: (listener) => ctx.on('theme/change', listener),
			}

			ctx.effect(
				() =>
					ctx.sidebarRightTabs.register({
						id: PACKAGE_ID,
						kind: TAB_KIND,
						multiple: true,
						priority: 'extension',
						title: () => t('title'),
						guide: [
							{
								id: 'new',
								order: 20,
								commandId: 'terminal.new',
								title: () => t('new'),
								description: () => t('description'),
								icon: TerminalGuideArtwork,
							},
						],
					}),
				'terminal-appearance: tab type',
			)

			ctx.effect(
				() =>
					ctx.slots.inject('sidebar.right.pane.tab', () =>
						ctx.slots.register(
							{
								name: 'sidebar.right.pane.tab',
								key: PACKAGE_ID,
								locale: NS,
								inject: (sessionId) => ({ ...injectFace(sessionId), hooks: { theme } }),
							},
							TerminalBody,
						),
					),
				'terminal-appearance: body seat',
			)

			ctx.effect(
				() =>
					ctx.slots.inject('sidebar.right.pane.tab.title', () =>
						ctx.slots.register(
							{
								name: 'sidebar.right.pane.tab.title',
								key: PACKAGE_ID,
								locale: NS,
								inject: injectFace,
							},
							TerminalTitle,
						),
					),
				'terminal-appearance: title seat',
			)

			ctx.effect(
				() =>
					ctx.slots.inject('settings.general.item', () =>
						ctx.slots.register(
							{
								name: 'settings.general.item',
								id: 'terminal-appearance',
								order: 12,
								locale: NS,
							},
							TerminalAppearanceRow,
						),
					),
				'terminal-appearance: settings row',
			)
		}

		exports.PACKAGE_ID = PACKAGE_ID
		exports.inject = inject
		exports.apply = apply
		exports.__test = {
			COLOR_SCHEMES,
			terminalFontFamily,
			blendHex,
			opaqueColor,
			normalizeAppearance,
			resolveEffectiveScheme,
			resolveContrastRatio,
			extractUrlLinks,
			buildStringToCellMap,
			registerWebLinksProvider,
			findBufferMatches,
			reloadNerdFontIntoTerminal,
			buildTheme,
			NERD_FONT_FAMILY,
			NERD_FONT_URL,
			getAppearance,
			setAppearance,
			loadXterm,
			resetXterm,
			xtermErrorMessage,
			renderXtermLoadError,
			registerStyles,
			proposeDimensions,
			fitScreen,
			observeTerminalCursor,
			findTabChip,
			DtaButton,
			DtaSwitch,
			DtaPlusIcon,
			TerminalGuideArtwork,
			TerminalSearchBar,
			TerminalBody,
			TerminalScreen,
			TerminalTitle,
			TerminalAppearanceRow,
		}
		return module.exports
	},
})
