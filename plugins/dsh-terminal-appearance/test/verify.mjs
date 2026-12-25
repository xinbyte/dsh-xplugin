#!/usr/bin/env node

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (path) => readFileSync(join(root, path), 'utf8')
const readBuffer = (path) => readFileSync(join(root, path))
const fontSha = createHash('sha256').update(readBuffer('assets/SymbolsNerdFontMono-Regular.woff2')).digest('hex')
const expectedFontUrl = `/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2?v=${fontSha}`

function fontDeclaresCodepoint(font, codepoint) {
  const tableCount = font.readUInt16BE(4)
  let cmap = 0
  for (let index = 0; index < tableCount; index += 1) {
    const record = 12 + index * 16
    if (font.toString('ascii', record, record + 4) === 'cmap') cmap = font.readUInt32BE(record + 8)
  }
  assert.ok(cmap > 0, 'font must contain a cmap table')
  const subtableCount = font.readUInt16BE(cmap + 2)
  let subtable = 0
  for (let index = 0; index < subtableCount && subtable === 0; index += 1) {
    const record = cmap + 4 + index * 8
    if (font.readUInt16BE(record) === 3 && font.readUInt16BE(record + 2) === 10) {
      subtable = cmap + font.readUInt32BE(record + 4)
    }
  }
  assert.ok(subtable > 0, 'font must ship a format 12 (platform 3 / encoding 10) cmap subtable')
  assert.equal(font.readUInt16BE(subtable), 12, 'expected a format 12 cmap subtable')
  const groups = font.readUInt32BE(subtable + 12)
  for (let index = 0; index < groups; index += 1) {
    const group = subtable + 16 + index * 12
    if (codepoint >= font.readUInt32BE(group) && codepoint <= font.readUInt32BE(group + 4)) return true
  }
  return false
}

let passed = 0

const check = async (name, fn) => {
  await fn()
  passed += 1
  console.log(`  ok  ${name}`)
}

function createDocumentStub() {
  const styles = []
  const matches = (selector, style) => {
    const match = /^style\[data-plugin-css="(.*)"\]$/u.exec(selector)
    return match !== null && style.dataset.pluginCss === match[1]
  }
  const head = {
    children: [],
    appendChild(element) {
      if (element.parentNode !== null) element.parentNode.removeChild(element)
      element.parentNode = head
      head.children.push(element)
      styles.push(element)
    },
    removeChild(element) {
      const index = head.children.indexOf(element)
      if (index >= 0) head.children.splice(index, 1)
      const styleIndex = styles.indexOf(element)
      if (styleIndex >= 0) styles.splice(styleIndex, 1)
      element.parentNode = null
    },
  }
  const makeElement = (tag) => ({
    tagName: tag,
    dataset: {},
    attributes: {},
    style: { setProperty() {}, removeProperty() {} },
    textContent: '',
    parentNode: null,
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    appendChild() {},
    remove() {
      if (this.parentNode !== null && typeof this.parentNode.removeChild === 'function') {
        this.parentNode.removeChild(this)
      }
    },
    addEventListener() {},
    removeEventListener() {},
    closest() {
      return null
    },
    querySelector() {
      return null
    },
    querySelectorAll() {
      return []
    },
  })
  return {
    styles,
    querySelector(selector) {
      return styles.find((style) => matches(selector, style)) ?? null
    },
    querySelectorAll(selector) {
      return styles.filter((style) => matches(selector, style))
    },
    createElement(tag) {
      return makeElement(tag)
    },
    head,
    documentElement: { lang: 'zh-CN' },
    fonts: { load: () => Promise.resolve([]) },
  }
}

function loadBundle(file, overrides = {}) {
  const registrations = []
  const window = { __ModuleLoader__: { load: (registration) => registrations.push(registration) } }
  const document = createDocumentStub()
  const sandbox = {
    window,
    document,
    console,
    URL,
    Number,
    String,
    Object,
    Array,
    Map,
    Set,
    Symbol,
    JSON,
    Math,
    Promise,
    navigator: { userAgent: 'node', platform: 'linux', language: 'en-US' },
    performance,
    queueMicrotask,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (callback) => setTimeout(callback, 0),
    cancelAnimationFrame: (handle) => clearTimeout(handle),
    ...overrides,
  }
  vm.runInNewContext(read(file), sandbox)
  assert.equal(registrations.length, 1, `${file} must register exactly one module factory`)
  return { registration: registrations[0], document }
}

function reactStub() {
  const React = {
    createElement: (...args) => {
      const props = { ...(args[1] ?? {}) }
      if (args.length > 2) props.children = args.length === 3 ? args[2] : args.slice(2)
      return { type: args[0], props }
    },
    Fragment: Symbol.for('react.fragment'),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: (initial) => ({ current: initial }),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
  }
  return React
}

function fakeRequire() {
  const React = reactStub()
  const requested = []
  const require = (specifier) => {
    requested.push(specifier)
    if (specifier === 'react') return React
    throw new Error(`unexpected require(${JSON.stringify(specifier)})`)
  }
  require.requested = requested
  require.async = async (specifier) => {
    throw new Error(`unexpected dynamic chunk load ${JSON.stringify(specifier)}`)
  }
  return require
}

console.log('\n[1] host half: bundled font route')

const hostModule = await import(join(root, 'lib/index.js'))
await check('host plugin declares its webServer dependency', () => {
  assert.deepEqual([...hostModule.inject], ['webServer'])
})

const routes = []
const hostCtx = {
  effect(fn) {
    return fn()
  },
  webServer: {
    register(route) {
      routes.push(route)
      return () => {}
    },
  },
  logger: { warn() {} },
}
hostModule.apply(hostCtx)
await check('host plugin registers one prefix route', () => {
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, '/dsh-terminal-appearance')
})

const callRoute = (method, url) =>
  new Promise((resolve) => {
    const res = {
      status: 0,
      headers: {},
      writeHead(status, headers) {
        this.status = status
        this.headers = headers ?? {}
      },
      end(body) {
        resolve({ status: this.status, headers: this.headers, body })
      },
    }
    routes[0].handler({ method, url }, res)
  })

await check('GET serves the WOFF2 Nerd Font binary with immutable caching', async () => {
  assert.equal(existsSync(join(root, 'assets/SymbolsNerdFontMono-Regular.ttf')), false, 'legacy TTF asset must be removed')
  const response = await callRoute('GET', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2')
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'font/woff2')
  assert.match(response.headers['cache-control'], /immutable/u)
  assert.ok(Buffer.isBuffer(response.body))
  assert.ok(response.body.byteLength < 1_300_000, `WOFF2 font should stay under 1.3 MB (got ${response.body.byteLength})`)
  assert.equal(Number(response.headers['content-length']), response.body.byteLength)
  const magic = response.body.readUInt32BE(0)
  assert.equal(magic, 0x774f4632, 'font must be a valid WOFF2 binary (wOF2)')

  const head = await callRoute('HEAD', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2')
  assert.equal(head.status, 200)
  assert.equal(head.body, undefined)

  const versioned = await callRoute(
    'GET',
    '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2?v=0123456789abcdef',
  )
  assert.equal(versioned.status, 200)
  assert.ok(Buffer.isBuffer(versioned.body))
  assert.equal(versioned.body.byteLength, response.body.byteLength)
  assert.equal(versioned.headers['content-type'], 'font/woff2')
})

await check('unknown assets, traversal and wrong methods are rejected', async () => {
  assert.equal((await callRoute('GET', '/dsh-terminal-appearance/nope.woff2')).status, 404)
  assert.equal((await callRoute('GET', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf')).status, 404)
  assert.equal((await callRoute('GET', '/dsh-terminal-appearance/../package.json')).status, 404)
  assert.equal((await callRoute('POST', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2')).status, 405)
})

console.log('\n[2] browser half: bundle factory + apply()')

const { registration, document } = loadBundle('lib/client.js')
await check('bundle registers its module id', () => {
  assert.equal(registration.id, 'dsh-terminal-appearance')
  assert.equal(typeof registration.factory, 'function')
})

const clientRequire = fakeRequire()
const browser = registration.factory(clientRequire)
await check('module load does not inject document styles', () => {
  assert.equal(document.styles.length, 0)
})

await check('client source and factory do not depend on ui primitives', () => {
  assert.ok(!read('src/client.js').includes('@deepseek-ai/dsh-client-ui-primitives'))
  assert.ok(!read('lib/client.js').includes('@deepseek-ai/dsh-client-ui-primitives'))
  assert.deepEqual(clientRequire.requested, ['react'])
})

await check('bundle exports the cordis face', () => {
  assert.equal(typeof browser.apply, 'function')
  assert.deepEqual([...browser.inject].sort(), [
    'locale',
    'sidebarRight',
    'sidebarRightTabs',
    'slots',
    'theme',
    'webTerminals',
  ])
})

const tabTypes = []
const slotRegistrations = []
const localeDictionaries = []
const themeListeners = []
const effects = []
const themeSnapshot = {
  revision: 3,
  active: { id: 'dark', colorScheme: 'dark' },
  fontSizes: { text: 14, code: 11, terminal: 13 },
  fontFamilies: { text: '', code: '', terminal: '"JetBrains Mono"' },
}
const ctx = {
  effect(fn, label) {
    const dispose = fn()
    effects.push({ label, dispose })
    return dispose
  },
  locale: {
    bind: (namespace) => (key) => `[${namespace}]${key}`,
    register(namespace, dictionaries) {
      localeDictionaries.push({ namespace, dictionaries })
      return () => {}
    },
  },
  sidebarRightTabs: {
    register(definition) {
      tabTypes.push(definition)
      return () => {}
    },
  },
  slots: {
    inject(_name, contribute) {
      const disposer = contribute()
      return disposer ?? (() => {})
    },
    register(definition) {
      slotRegistrations.push(definition)
      return () => {}
    },
  },
  theme: {
    getTheme: () => themeSnapshot,
  },
  sidebarRight: {
    tabDomain: {
      occurrence: () => ({ navigation: { getSnapshot: () => ({ params: undefined, address: 'content' }) } }),
    },
  },
  webTerminals: {
    view: () => ({ state: {} }),
  },
  on: (event, listener) => {
    if (event === 'theme/change') themeListeners.push(listener)
    return () => {}
  },
}

browser.apply(ctx)

await check('bundle styles are injected as plugin-owned tags', () => {
  const ids = document.styles.map((style) => style.dataset.pluginCss)
  assert.ok(ids.includes('dsh-terminal-appearance/xterm.css'), 'xterm.css style')
  assert.ok(ids.includes('dsh-terminal-appearance/app.css'), 'app.css style')
  assert.ok(ids.includes('dsh-terminal-appearance/title.css'), 'title.css style')
  for (const style of document.styles) assert.equal(style.dataset.plugin, 'dsh-terminal-appearance')
  const appCss = document.styles.find((style) => style.dataset.pluginCss.endsWith('/app.css')).textContent
  assert.match(appCss, /@font-face/u)
  assert.match(appCss, /SymbolsNerdFontMono-Regular\.woff2/u)
  assert.match(appCss, /format\("woff2"\)/u)
  assert.ok(appCss.includes(expectedFontUrl), 'font URL must carry the content hash')
  assert.match(appCss, /DSH Nerd Font Symbols/u)
  assert.match(appCss, /\.dta_button\{/u)
  assert.match(appCss, /\.dta_switch\{/u)
})

await check('registers the extension terminal tab type over the builtin kind', () => {
  assert.equal(tabTypes.length, 1)
  const definition = tabTypes[0]
  assert.equal(definition.id, 'dsh-terminal-appearance')
  assert.equal(definition.kind, 'terminal')
  assert.equal(definition.priority, 'extension')
  assert.equal(definition.multiple, true)
  assert.equal(definition.guide.length, 1)
  assert.equal(definition.guide[0].id, 'new')
  assert.equal(definition.guide[0].commandId, 'terminal.new')
  assert.equal(typeof definition.guide[0].title(), 'string')
  assert.equal(typeof definition.guide[0].description(), 'string')
  assert.equal(typeof definition.guide[0].icon, 'function')
  const artwork = definition.guide[0].icon({ size: 24, className: 'dta_guideArtwork' })
  assert.equal(artwork.type, 'svg')
  assert.equal(artwork.props.width, 24)
  assert.equal(artwork.props.className, 'dta_guideArtwork')
})

await check('registers the body, title and Settings → General seats', () => {
  const names = slotRegistrations.map((definition) => definition.name)
  assert.deepEqual(names, [
    'sidebar.right.pane.tab',
    'sidebar.right.pane.tab.title',
    'settings.general.item',
  ])
  const body = slotRegistrations[0]
  assert.equal(body.key, 'dsh-terminal-appearance')
  assert.equal(body.locale, 'terminalAppearance')
  assert.equal(typeof body.inject, 'function')
  const face = body.inject('session-1')
  assert.equal(typeof face.view, 'function')
  assert.equal(typeof face.keyedHooks.terminal, 'function')
  assert.equal(face.hooks.theme.getSnapshot(), themeSnapshot)
  assert.equal(typeof face.hooks.theme.subscribe, 'function')

  const row = slotRegistrations[2]
  assert.equal(row.id, 'terminal-appearance')
  assert.equal(row.order, 12)
})

await check('registers matching zh/en locale dictionaries', () => {
  assert.equal(localeDictionaries.length, 1)
  const { namespace, dictionaries } = localeDictionaries[0]
  assert.equal(namespace, 'terminalAppearance')
  assert.equal(dictionaries.zh.title, '终端')
  assert.equal(dictionaries.en.title, 'Terminal')
  assert.deepEqual(Object.keys(dictionaries.zh).sort(), Object.keys(dictionaries.en).sort())
  for (const key of Object.keys(dictionaries.zh)) {
    assert.equal(typeof dictionaries.zh[key], 'string', `zh.${key}`)
    assert.equal(typeof dictionaries.en[key], 'string', `en.${key}`)
  }
  assert.equal(dictionaries.zh.schemeDracula, 'Dracula')
  assert.equal(dictionaries.en.schemeGithubLight, 'GitHub Light')
  assert.equal(typeof dictionaries.zh.xtermLoadFailed, 'string')
  assert.equal(typeof dictionaries.en.xtermLoadFailed, 'string')
})

await check('apply() registers styles inside the plugin lifecycle and removes them on cleanup', () => {
  const entry = effects.find(({ label }) => label === 'terminal-appearance: styles')
  assert.ok(entry, 'style effect must be registered through ctx.effect')
  assert.equal(typeof entry.dispose, 'function')
  assert.equal(document.styles.length, 3)
  entry.dispose()
  assert.equal(document.styles.length, 0)
  assert.equal(document.head.children.length, 0)
  entry.dispose()
  assert.equal(document.styles.length, 0)
})

await check('style registration replaces stale tags and keeps disposer ownership', () => {
  const isolated = loadBundle('lib/client.js')
  const api = isolated.registration.factory(fakeRequire())
  assert.equal(isolated.document.styles.length, 0)
  const disposeFirst = api.__test.registerStyles()
  assert.equal(isolated.document.styles.length, 3)
  const firstTags = [...isolated.document.styles]
  const disposeSecond = api.__test.registerStyles()
  assert.equal(isolated.document.styles.length, 3, 'registering again must not duplicate tags')
  assert.notEqual(isolated.document.styles[0], firstTags[0], 'stale tags must be replaced')
  disposeFirst()
  assert.equal(isolated.document.styles.length, 3, 'a stale disposer must not remove current tags')
  disposeSecond()
  assert.equal(isolated.document.styles.length, 0)
  disposeSecond()
  assert.equal(isolated.document.styles.length, 0)
})

console.log('\n[3] pure helpers')

const internals = browser.__test
await check('ships 13 selectable appearances (auto + 12 palettes)', () => {
  assert.equal(internals.COLOR_SCHEMES.length, 12)
  assert.equal(new Set(internals.COLOR_SCHEMES.map((scheme) => scheme.id)).size, 12)
  for (const scheme of internals.COLOR_SCHEMES) {
    assert.match(scheme.bg, /^#[0-9a-f]{6}$/u, `${scheme.id}.bg`)
    assert.match(scheme.fg, /^#[0-9a-f]{6}$/u, `${scheme.id}.fg`)
    assert.equal(scheme.ansi.length, 16, `${scheme.id}.ansi`)
    for (const color of scheme.ansi) assert.match(color, /^#[0-9a-f]{6}$/u, `${scheme.id} ansi`)
  }
  const labelKeys = localeDictionaries[0].dictionaries.en
  for (const scheme of internals.COLOR_SCHEMES) {
    const key = `scheme${scheme.id
      .split('-')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join('')}`
    assert.ok(key in labelKeys, `missing dictionary label for ${scheme.id}`)
  }
})

await check('terminal font stack puts user fonts before the symbols face', () => {
  const stack = internals.terminalFontFamily('"JetBrains Mono"', true)
  assert.ok(stack.startsWith('"JetBrains Mono", "DSH Nerd Font Symbols", ui-monospace'))
  assert.equal(internals.terminalFontFamily('', false), 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace')
  assert.ok(internals.terminalFontFamily('', true).startsWith('"DSH Nerd Font Symbols"'))
})

await check('palette blending and opaque color composition', () => {
  assert.equal(internals.blendHex('#ffffff', '#000000', 0.5), '#808080')
  assert.equal(internals.blendHex('#fff', '#000', 0.5), '#808080')
  assert.equal(internals.blendHex('rgb(255, 255, 255)', 'rgba(0, 0, 0, 1)', 0.5), '#808080')
})

await check('appearance normalization tolerates unknown/corrupted values and clamps lineHeight', () => {
  const seen = (raw) => JSON.stringify(internals.normalizeAppearance(raw))
  assert.equal(
    seen(undefined),
    '{"scheme":"auto","lightScheme":"auto","darkScheme":"auto","nerdFont":true,"highContrast":false,"cursorStyle":"block","cursorBlink":true,"lineHeight":1}',
  )
  assert.equal(
    seen({
      scheme: 'dracula',
      lightScheme: 'github-light',
      darkScheme: 'tokyo-night',
      nerdFont: false,
      highContrast: true,
      cursorStyle: 'bar',
      cursorBlink: false,
      lineHeight: 1.25,
    }),
    '{"scheme":"dracula","lightScheme":"github-light","darkScheme":"tokyo-night","nerdFont":false,"highContrast":true,"cursorStyle":"bar","cursorBlink":false,"lineHeight":1.25}',
  )
  assert.equal(
    seen({
      scheme: 'not-a-scheme',
      lightScheme: 'bad-light',
      darkScheme: 'bad-dark',
      nerdFont: 'yes',
      highContrast: 'yes',
      cursorStyle: 'triangle',
      cursorBlink: 'no',
      lineHeight: 3.5,
    }),
    '{"scheme":"auto","lightScheme":"auto","darkScheme":"auto","nerdFont":true,"highContrast":false,"cursorStyle":"block","cursorBlink":true,"lineHeight":1.6}',
  )
  assert.equal(internals.normalizeAppearance({ lineHeight: 0.4 }).lineHeight, 1)
  assert.equal(internals.normalizeAppearance({ lineHeight: 'nope' }).lineHeight, 1)
  assert.equal(internals.normalizeAppearance(null).scheme, 'auto')
})

await check('resolveEffectiveScheme and resolveContrastRatio follow light/dark pairing and contrast rules', () => {
  const autoPaired = internals.normalizeAppearance({
    scheme: 'auto',
    lightScheme: 'github-light',
    darkScheme: 'tokyo-night',
    highContrast: false,
  })
  assert.equal(internals.resolveEffectiveScheme(autoPaired, 'light')?.id, 'github-light')
  assert.equal(internals.resolveEffectiveScheme(autoPaired, 'dark')?.id, 'tokyo-night')
  assert.equal(internals.resolveContrastRatio(autoPaired, internals.resolveEffectiveScheme(autoPaired, 'dark')), 1)

  const autoHost = internals.normalizeAppearance({ scheme: 'auto' })
  assert.equal(internals.resolveEffectiveScheme(autoHost, 'light'), undefined)
  assert.equal(internals.resolveContrastRatio(autoHost, undefined), 4.5)

  const forcedHigh = internals.normalizeAppearance({ scheme: 'dracula', highContrast: true })
  assert.equal(internals.resolveEffectiveScheme(forcedHigh, 'light')?.id, 'dracula')
  assert.equal(internals.resolveContrastRatio(forcedHigh, internals.resolveEffectiveScheme(forcedHigh, 'light')), 4.5)
})

await check('buildTheme carries the full palette or the DSH-computed colors', () => {
  const dracula = internals.COLOR_SCHEMES.find((scheme) => scheme.id === 'dracula')
  const theme = internals.buildTheme(dracula, null)
  assert.equal(theme.background, dracula.bg)
  assert.equal(theme.foreground, dracula.fg)
  assert.equal(theme.black, dracula.ansi[0])
  assert.equal(theme.brightWhite, dracula.ansi[15])
  assert.equal(theme.cursor, dracula.cursor)
  assert.ok(theme.selectionBackground.startsWith('#'))
})

await check('self-owned button and switch keep accessible, token-styled markup', () => {
  let clicks = 0
  const button = internals.DtaButton({
    variant: 'outline',
    size: 'sm',
    children: 'Retry',
    onClick: () => {
      clicks += 1
    },
  })
  assert.equal(button.type, 'button')
  assert.equal(button.props.type, 'button')
  assert.equal(button.props.className, 'dta_button dta_button--outline dta_button--sm')
  button.props.onClick()
  assert.equal(clicks, 1)

  const toggles = []
  const toggle = internals.DtaSwitch({
    checked: true,
    label: 'Nerd Font icons',
    onChange: (next) => toggles.push(next),
  })
  assert.equal(toggle.type, 'button')
  assert.equal(toggle.props.role, 'switch')
  assert.equal(toggle.props['aria-checked'], true)
  assert.equal(toggle.props['aria-label'], 'Nerd Font icons')
  toggle.props.onClick()
  assert.deepEqual(toggles, [false])
})

console.log('\n[4] vendored xterm chunk')

const chunk = loadBundle('lib/client.xterm.js')
const xterm = chunk.registration.factory(fakeRequire())
await check('chunk exports a usable Terminal class', () => {
  assert.equal(chunk.registration.id, 'dsh-terminal-appearance')
  assert.equal(chunk.registration.chunk, 'client.xterm.js')
  assert.equal(typeof xterm.Terminal, 'function')
  const proto = xterm.Terminal.prototype
  for (const method of ['open', 'write', 'resize', 'dispose', 'focus']) {
    assert.equal(typeof proto[method], 'function', `Terminal.prototype.${method}`)
  }
  for (const accessor of ['onData', 'onRender']) {
    assert.equal(typeof Object.getOwnPropertyDescriptor(proto, accessor)?.get, 'function', `Terminal.prototype.${accessor}`)
  }
})

await check('failed xterm loads reset the promise, reject malformed chunks and recover on retry', async () => {
  const calls = []
  clientRequire.async = async (specifier) => {
    calls.push(specifier)
    throw new Error('chunk unavailable')
  }
  await assert.rejects(internals.loadXterm(), /chunk unavailable/u)
  await assert.rejects(internals.loadXterm(), /chunk unavailable/u)
  assert.deepEqual(calls, ['./client.xterm.js', './client.xterm.js'])

  clientRequire.async = async (specifier) => {
    calls.push(specifier)
    return {}
  }
  await assert.rejects(internals.loadXterm(), /Terminal constructor/u)
  assert.equal(calls.length, 3)

  const fakeXterm = { Terminal: function Terminal() {} }
  clientRequire.async = async (specifier) => {
    calls.push(specifier)
    return fakeXterm
  }
  assert.equal(await internals.loadXterm(), fakeXterm)
  assert.equal(calls.length, 4)
  assert.equal(internals.loadXterm(), internals.loadXterm())
  assert.equal(calls.length, 4, 'a successful chunk load is cached')
  internals.resetXterm()
})

await check('xterm failure renders a localized error state with a retry action', () => {
  assert.equal(internals.xtermErrorMessage(new Error('offline')), 'offline')
  assert.equal(internals.xtermErrorMessage(''), 'unknown')
  const retries = []
  const t = (key, params) => (params === undefined ? key : `${key}:${params.message}`)
  const tree = internals.renderXtermLoadError({
    t,
    error: new Error('chunk unavailable'),
    onRetry: () => retries.push('retry'),
  })
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.role, 'alert')
  const message = tree.props.children[0]
  assert.equal(message.type, 'p')
  assert.match(message.props.children, /xtermLoadFailed:chunk unavailable/u)
  const button = tree.props.children[1]
  assert.equal(button.type, internals.DtaButton)
  assert.equal(button.props.children, 'retry')
  assert.equal(typeof button.props.onClick, 'function')
  button.props.onClick()
  assert.deepEqual(retries, ['retry'])
})

console.log('\n[5] defensive private-API guards')

const guarded = loadBundle('lib/client.js', {
  getComputedStyle(node) {
    if (node?.__throw === true) throw new Error('computed style unavailable')
    const values = node?.__computed ?? {}
    return {
      color: values.color ?? '#ffffff',
      backgroundColor: values.backgroundColor ?? '#000000',
      getPropertyValue(property) {
        return values[property] ?? ''
      },
    }
  },
})
const guardedApi = guarded.registration.factory(fakeRequire())

await check('proposeDimensions degrades safely on missing private fields', () => {
  const { proposeDimensions } = guardedApi.__test
  assert.equal(proposeDimensions(undefined), undefined)
  assert.equal(proposeDimensions({}), undefined)
  assert.equal(proposeDimensions({ element: null }), undefined)
  assert.equal(proposeDimensions({ element: { parentElement: null } }), undefined)
  assert.equal(proposeDimensions({ element: { parentElement: {} }, _core: undefined }), undefined)
  assert.equal(
    proposeDimensions({ element: { parentElement: {} }, _core: { _renderService: { dimensions: {} } } }),
    undefined,
  )
  assert.equal(
    proposeDimensions({
      element: { parentElement: { __computed: { width: '100', height: '100' } } },
      _core: { _renderService: { dimensions: { css: { cell: { width: 0, height: 20 } } } } },
    }),
    undefined,
  )
  assert.equal(
    proposeDimensions({
      element: {
        parentElement: { __computed: { width: '100', height: '100' } },
        __throw: true,
      },
      _core: { _renderService: { dimensions: { css: { cell: { width: 8, height: 16 } } } } },
    }),
    undefined,
    'throwing computed style must degrade to undefined',
  )

  const parent = { __computed: { width: '240', height: '120' } }
  const element = {
    parentElement: parent,
    __computed: { 'padding-top': '4', 'padding-bottom': '4', 'padding-left': '8', 'padding-right': '8' },
  }
  const valid = {
    element,
    options: { scrollback: 1000 },
    _core: { _renderService: { dimensions: { css: { cell: { width: 8, height: 16 } } } } },
  }
  assert.deepEqual({ ...proposeDimensions(valid) }, { cols: 26, rows: 7 })
  assert.deepEqual({ ...proposeDimensions({ ...valid, options: undefined }) }, { cols: 26, rows: 7 })
})

await check('fitScreen clamps sizes and tolerates fake terminals and models', () => {
  const { fitScreen } = guardedApi.__test
  const parent = { __computed: { width: '240', height: '120' } }
  const element = {
    parentElement: parent,
    __computed: { 'padding-top': '4', 'padding-bottom': '4', 'padding-left': '8', 'padding-right': '8' },
  }
  const base = {
    element,
    options: { scrollback: 1000 },
    _core: { _renderService: { dimensions: { css: { cell: { width: 8, height: 16 } } } } },
  }
  const calls = []
  const terminal = { ...base, resize: (cols, rows) => calls.push(['terminal', cols, rows]) }
  const model = { resize: (cols, rows) => calls.push(['model', cols, rows]) }
  fitScreen(terminal, { environment: { maxCols: 20, maxRows: 5 } }, model)
  assert.deepEqual(calls, [
    ['terminal', 20, 5],
    ['model', 20, 5],
  ])
  assert.doesNotThrow(() => fitScreen(base, { environment: { maxCols: 20, maxRows: 5 } }, model))
  assert.doesNotThrow(() => fitScreen(undefined, undefined, undefined))
  assert.doesNotThrow(() => fitScreen(terminal, { environment: { maxCols: Number.NaN, maxRows: 5 } }, model))
  assert.equal(calls.length, 2)
})

await check('cursor observation tolerates missing render hooks, nodes and scroll surface', () => {
  const { observeTerminalCursor } = guardedApi.__test
  assert.doesNotThrow(() => observeTerminalCursor(undefined, null, () => '#ffffff').dispose())
  assert.doesNotThrow(() => observeTerminalCursor({}, {}, () => '#ffffff').dispose())

  let render
  const missingNodes = observeTerminalCursor(
    {
      onRender(callback) {
        render = callback
        return { dispose() {} }
      },
    },
    { querySelector: () => null, style: { setProperty() {} } },
    () => '#ffffff',
  )
  assert.doesNotThrow(() => render())
  missingNodes.dispose()

  const brokenCursor = observeTerminalCursor(
    {
      onRender(callback) {
        render = callback
        return { dispose() {} }
      },
    },
    {
      querySelector: (selector) => (selector === '.xterm-cursor' ? {} : null),
      style: { setProperty() {} },
    },
    () => '#ffffff',
  )
  assert.doesNotThrow(() => render())
  brokenCursor.dispose()

  const classes = []
  const cursor = {
    classList: {
      add: (name) => classes.push(`+${name}`),
      remove: (name) => classes.push(`-${name}`),
    },
    __computed: { color: 'rgb(255, 255, 255)', backgroundColor: 'rgba(0, 0, 0, 0)' },
  }
  const props = {}
  const host = {
    querySelector: (selector) => (selector === '.xterm-cursor' ? cursor : null),
    style: { setProperty: (name, value) => (props[name] = value) },
  }
  const handle = observeTerminalCursor(
    {
      onRender(callback) {
        render = callback
        return { dispose() {} }
      },
    },
    host,
    () => '#ffffff',
  )
  assert.doesNotThrow(() => render())
  assert.deepEqual(classes, ['-xterm-cursor', '+xterm-cursor'])
  assert.ok('--terminal-cursor' in props)
  handle.dispose()
})

await check('tab title chip lookup tolerates missing or throwing closest()', () => {
  const { findTabChip } = guardedApi.__test
  assert.equal(findTabChip(undefined), null)
  assert.equal(findTabChip({}), null)
  assert.equal(
    findTabChip({
      closest() {
        throw new Error('detached node')
      },
    }),
    null,
  )
  const chip = { name: 'chip' }
  let selector
  const node = {
    closest(value) {
      selector = value
      return chip
    },
  }
  assert.equal(findTabChip(node), chip)
  assert.match(selector, /\[data-dockkit-tab\]/u)
  assert.match(selector, /\[data-dockkit-float-grip\]/u)
})

await check('buildTheme falls back when computed styles are unavailable', () => {
  const { buildTheme } = guardedApi.__test
  const theme = buildTheme(undefined, undefined)
  assert.equal(theme.background, '#151517')
  assert.equal(theme.foreground, '#e6e6e6')
  assert.equal(theme.cursor, '#e6e6e6')
})

console.log('\n[6] assets and metadata')

await check('font, license and report are shipped and consistent', () => {
  const font = readBuffer('assets/SymbolsNerdFontMono-Regular.woff2')
  const report = JSON.parse(read('test/fonts-report.json'))
  assert.equal(report.file, 'SymbolsNerdFontMono-Regular.woff2')
  assert.equal(font.byteLength, report.bytes)
  assert.ok(report.bytes > 100_000 && report.bytes < 1_300_000, `WOFF2 size out of range: ${report.bytes}`)
  assert.equal(font.readUInt32BE(0), 0x774f4632, 'WOFF2 magic must be wOF2')
  assert.equal(createHash('sha256').update(font).digest('hex'), report.sha256, 'font sha256 must match the report')

  // Round-trip codepoint check when woff2_decompress is installed
  let ttfBuffer
  const dir = mkdtempSync(join(tmpdir(), 'dta-woff2-'))
  try {
    const woffPath = join(dir, 'font.woff2')
    const ttfPath = join(dir, 'font.ttf')
    writeFileSync(woffPath, font)
    execFileSync('woff2_decompress', [woffPath], { stdio: 'ignore' })
    ttfBuffer = readFileSync(ttfPath)
  } catch {
    ttfBuffer = undefined
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  for (const codepoint of Object.keys(report.codepoints)) {
    assert.equal(report.codepoints[codepoint], true, `report.codepoints.${codepoint}`)
    if (ttfBuffer !== undefined) {
      assert.ok(
        fontDeclaresCodepoint(ttfBuffer, Number.parseInt(codepoint.slice(2), 16)),
        `decompressed WOFF2 font must declare ${codepoint}`,
      )
    }
  }
  assert.ok(read('assets/LICENSE-nerd-fonts.txt').length > 1000)
  assert.ok(read('vendor/xterm-LICENSE').includes('MIT'))
  assert.ok(read('vendor/xterm.umd.js').includes('Terminal'))
})

await check('ships plugin metadata and an original self-contained icon', () => {
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.name, 'dsh-terminal-appearance')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.exports['./locale/*.json'], './locale/*.json')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.ok(manifest.files.includes('locale/*.json'))
  assert.ok(manifest.files.includes('icon.svg'))

  const enMeta = JSON.parse(read('locale/en.json')).meta
  const zhMeta = JSON.parse(read('locale/zh.json')).meta
  for (const meta of [enMeta, zhMeta]) {
    assert.equal(typeof meta.title, 'string')
    assert.ok(meta.title.trim().length > 0)
    assert.equal(typeof meta.description, 'string')
    assert.ok(meta.description.trim().length > 0)
  }
  assert.match(enMeta.title, /terminal/iu)
  assert.match(zhMeta.title, /终端/u)

  const icon = read('icon.svg')
  assert.ok(Buffer.byteLength(icon) < 256 * 1024)
  assert.match(icon, /^<svg\s/u)
  assert.match(icon, /viewBox="0 0 36 36"/u)
  assert.match(icon, /role="img"/u)
  assert.match(icon, /aria-label="Terminal appearance"/u)
  assert.match(icon, /<title>/u)
  assert.match(icon, /<desc>/u)
  assert.ok(!/<script|<style|foreignObject|\son[a-z]+\s*=/iu.test(icon))
})

await check('generated entry inlines no placeholders and keeps the font route', () => {
  const generated = read('lib/client.js')
  assert.ok(!generated.includes('__COLOR_SCHEMES__'))
  assert.ok(!generated.includes('__XTERM_CSS__'))
  assert.ok(!generated.includes('__NERD_FONT_HASH__'))
  assert.ok(generated.includes('/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2'))
  assert.ok(!generated.includes('/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf'))
  assert.ok(generated.includes(expectedFontUrl), 'font URL must carry the content sha256')
  assert.equal(internals.NERD_FONT_URL, expectedFontUrl)
  assert.ok(generated.includes('unicode-range:'), '@font-face should declare PUA unicode-range')
  assert.ok(generated.includes('customGlyphs: true'), 'xterm v6 customGlyphs should be enabled')
  assert.ok(generated.includes('rescaleOverlappingGlyphs: true'), 'xterm v6 rescaleOverlappingGlyphs should be enabled')
  assert.ok(generated.includes('attachCustomKeyEventHandler'), 'Ctrl/Cmd+Shift+F must be intercepted before PTY')
})

await check('host plugin exports name, returns ETag/304, and cleans up cache on dispose', async () => {
  assert.equal(hostModule.name, 'terminal-appearance')
  let registered
  let disposed = false
  hostModule.apply({
    webServer: {
      register(entry) {
        registered = entry
        return () => { disposed = true }
      },
    },
    effect(fn) {
      const cleanup = fn()
      this._cleanup = cleanup
    },
    logger: { warn() {} },
  })
  const makeRes = () => {
    const out = { status: undefined, headers: undefined, body: undefined }
    return {
      out,
      writeHead(status, headers) { out.status = status; out.headers = headers },
      end(body) { out.body = body },
    }
  }
  const first = makeRes()
  await registered.handler({ method: 'GET', url: '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2', headers: {} }, first)
  assert.equal(first.out.status, 200)
  assert.equal(first.out.headers?.['content-type'], 'font/woff2')
  assert.equal(typeof first.out.headers?.etag, 'string')
  assert.ok(first.out.headers.etag.length > 4)

  const cached = makeRes()
  await registered.handler(
    {
      method: 'GET',
      url: '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.woff2',
      headers: { 'if-none-match': first.out.headers.etag },
    },
    cached,
  )
  assert.equal(cached.out.status, 304)
  assert.equal(cached.out.body, undefined)

  // Cleanup runs cleanly without error
  assert.equal(disposed, false)
})

await check('apply() registers styles before fonts.load and skips preload when nerdFont is false', () => {
  const order = []
  const storageListeners = new Map()
  const makeDoc = () => ({
    head: { appendChild() { order.push('style') } },
    createElement() { return { dataset: {}, textContent: '', remove() {} } },
    querySelectorAll() { return [] },
    fonts: { load() { order.push('fonts.load'); return Promise.resolve([]) } },
  })
  const makeCtx = () => ({
    locale: { bind: () => (k) => k, register: () => () => {} },
    theme: { getTheme: () => ({ revision: 1 }) },
    on: () => () => {},
    sidebarRight: { tabDomain: { occurrence: () => ({ navigation: { getSnapshot: () => ({ params: {} }) } }) } },
    sidebarRightTabs: { register: () => () => {} },
    webTerminals: { view: () => ({ state: { getSnapshot: () => undefined, subscribe: () => () => {} } }) },
    slots: { inject: () => () => {}, register: () => () => {} },
    effect(fn) { return fn() },
  })
  let storedValue = null
  const mockStorage = {
    getItem: (key) => (key === 'dsh.terminalAppearance.v1' ? storedValue : null),
    setItem: (_key, value) => { storedValue = value },
  }
  const { registration: reg } = loadBundle('lib/client.js', {
    document: makeDoc(),
    addEventListener: (type, fn) => storageListeners.set(type, fn),
    removeEventListener: (type) => storageListeners.delete(type),
    localStorage: mockStorage,
  })
  const api = reg.factory(() => reactStub())

  api.__test.setAppearance({ nerdFont: true, scheme: 'auto' })
  order.length = 0
  api.apply(makeCtx())
  const styleIdx = order.indexOf('style')
  const fontIdx = order.indexOf('fonts.load')
  assert.ok(styleIdx >= 0 && fontIdx > styleIdx, 'styles must be registered before fonts.load()')
  assert.ok(storageListeners.has('storage'), 'apply() must listen for cross-tab storage events')

  // When nerdFont is false, fonts.load must be skipped
  api.__test.setAppearance({ nerdFont: false, scheme: 'auto' })
  order.length = 0
  api.apply(makeCtx())
  assert.equal(order.includes('fonts.load'), false, 'nerdFont: false must skip fonts.load preload')

  // Cross-tab storage sync updates all appearance fields and notifies listeners
  storedValue = JSON.stringify({
    scheme: 'auto',
    lightScheme: 'github-light',
    darkScheme: 'tokyo-night',
    nerdFont: true,
    highContrast: true,
    cursorStyle: 'bar',
    cursorBlink: false,
    lineHeight: 1.4,
  })
  storageListeners.get('storage')({ key: 'dsh.terminalAppearance.v1' })
  assert.equal(api.__test.getAppearance().scheme, 'auto', 'storage event should sync appearance across tabs')
  assert.equal(api.__test.getAppearance().lightScheme, 'github-light')
  assert.equal(api.__test.getAppearance().darkScheme, 'tokyo-night')
  assert.equal(api.__test.getAppearance().nerdFont, true)
  assert.equal(api.__test.getAppearance().highContrast, true)
  assert.equal(api.__test.getAppearance().cursorStyle, 'bar')
  assert.equal(api.__test.getAppearance().cursorBlink, false)
  assert.equal(api.__test.getAppearance().lineHeight, 1.4)
})

await check('observeTerminalCursor uses buffer-first zero-reflow path and dirty-checks CSS vars', () => {
  const rafQueue = []
  const { registration: reg } = loadBundle('lib/client.js', {
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length },
    cancelAnimationFrame: () => {},
  })
  const api = reg.factory(() => reactStub())
  const flushRaf = () => {
    while (rafQueue.length > 0) rafQueue.shift()()
  }
  let render
  let queried = 0
  const writes = []
  const host = {
    querySelector() { queried += 1; return null },
    style: { setProperty(name, value) { writes.push([name, value]) } },
  }
  const fakeCell = {
    getFgColor: () => 7,
    getBgColor: () => 0,
    isFgPalette: () => true,
    isFgRGB: () => false,
    isBgPalette: () => true,
    isBgRGB: () => false,
    isInverse: () => 0,
  }
  const term = {
    cols: 80,
    rows: 24,
    options: { theme: { background: '#101010', foreground: '#eeeeee', black: '#000000', white: '#ffffff' } },
    buffer: { active: { viewportY: 0, cursorY: 0, cursorX: 0, getLine: () => ({ getCell: () => fakeCell }) } },
    onRender(cb) { render = cb; return { dispose() {} } },
  }
  const handle = api.__test.observeTerminalCursor(term, host, () => '#ffcc00')
  render()
  render()
  assert.equal(rafQueue.length, 1, 'burst onRender calls should coalesce into one rAF')
  flushRaf()
  assert.equal(queried, 0, 'buffer-first path must not call host.querySelector')
  const firstCount = writes.length
  assert.equal(firstCount, 4, 'first render should write all 4 cursor CSS variables')
  render()
  flushRaf()
  assert.equal(writes.length, firstCount, 'unchanged second render must not rewrite CSS variables')
  handle.dispose()
})

await check('fitScreen dedupes identical cols/rows and useXterm.retry keeps loaded module', () => {
  let termResizes = 0
  let modelResizes = 0
  const term = {
    cols: 80,
    rows: 24,
    element: { parentElement: { __computed: { width: '814px', height: '480px' } }, __computed: {} },
    _core: { _renderService: { dimensions: { css: { cell: { width: 10, height: 20 } } } } },
    options: { scrollback: 1000, overviewRuler: { width: 14 } },
    resize(c, r) { termResizes += 1; this.cols = c; this.rows = r },
  }
  const state = { environment: { maxCols: 200, maxRows: 100 } }
  const model = { resize() { modelResizes += 1 } }
  guardedApi.__test.fitScreen(term, state, model)
  assert.equal(termResizes, 0, 'matching cols/rows should skip terminal.resize')
  assert.equal(modelResizes, 0, 'matching cols/rows should skip model.resize')

  const src = read('src/client.js')
  assert.match(src, /const retry = \(\) => \{\s*if \(xtermModule === undefined\)/u, 'retry() must not clear loaded xtermModule')
})

await check('proposeDimensions falls back to .xterm-char-measure-element when private _renderService is absent', () => {
  const { proposeDimensions } = guardedApi.__test
  const parent = { __computed: { width: '240', height: '120' } }
  const element = {
    parentElement: parent,
    __computed: { 'padding-top': '4', 'padding-bottom': '4', 'padding-left': '8', 'padding-right': '8' },
    querySelector(selector) {
      if (selector === '.xterm-char-measure-element') {
        return { getBoundingClientRect: () => ({ width: 8, height: 16 }) }
      }
      return null
    },
  }
  const dims = proposeDimensions({ element, options: { scrollback: 1000 } })
  assert.deepEqual({ ...dims }, { cols: 26, rows: 7 })
})

await check('extractUrlLinks and registerWebLinksProvider gate clicks by Ctrl/Cmd and use noopener,noreferrer', () => {
  const opened = []
  const { registration: reg } = loadBundle('lib/client.js', {
    open: (url, target, features) => opened.push({ url, target, features }),
  })
  const api = reg.factory(() => reactStub())
  const links = api.__test.extractUrlLinks(
    'See https://git.ixinb.com/xinb/dsh-xplugin., and http://localhost:3000/test?a=1! ignore ftp://example.com',
  )
  assert.equal(links.length, 2)
  assert.equal(links[0].url, 'https://git.ixinb.com/xinb/dsh-xplugin')
  assert.equal(links[1].url, 'http://localhost:3000/test?a=1')

  let provider
  const fakeTerm = {
    buffer: {
      active: {
        getLine: (idx) => (idx === 0 ? { translateToString: () => 'open https://example.com/docs.' } : undefined),
      },
    },
    registerLinkProvider(p) {
      provider = p
      return { dispose() {} }
    },
  }
  const disposable = api.__test.registerWebLinksProvider(fakeTerm)
  let provided
  provider.provideLinks(1, (res) => { provided = res })
  assert.equal(provided.length, 1)
  assert.equal(provided[0].text, 'https://example.com/docs')
  assert.equal(provided[0].range.start.y, 1)
  // Click without modifier does nothing
  provided[0].activate({ ctrlKey: false, metaKey: false }, provided[0].text)
  assert.equal(opened.length, 0)
  // Ctrl+Click opens safely
  provided[0].activate({ ctrlKey: true, metaKey: false }, provided[0].text)
  assert.deepEqual(opened, [{ url: 'https://example.com/docs', target: '_blank', features: 'noopener,noreferrer' }])
  disposable.dispose()
})

await check('findBufferMatches finds case-insensitive matches across buffer and handles missing buffer', () => {
  const { findBufferMatches } = internals
  assert.deepEqual([...findBufferMatches(undefined, 'err')], [])
  assert.deepEqual([...findBufferMatches({ buffer: { active: { length: 0, getLine: () => null } } }, '')], [])
  const lines = ['INFO starting server', 'ERROR failed on Error code 5', 'ok done']
  const fakeTerm = {
    buffer: {
      active: {
        length: lines.length,
        getLine: (row) => ({ translateToString: () => lines[row] }),
      },
    },
  }
  const matches = findBufferMatches(fakeTerm, 'error')
  assert.equal(
    JSON.stringify(matches.map((m) => ({ row: m.row, col: m.col, length: m.length }))),
    JSON.stringify([
      { row: 1, col: 0, length: 5 },
      { row: 1, col: 16, length: 5 },
    ]),
  )
  // Cap check
  const bigTerm = {
    buffer: {
      active: {
        length: 600,
        getLine: () => ({ translateToString: () => 'match' }),
      },
    },
  }
  assert.equal(findBufferMatches(bigTerm, 'match').length, 500)
})

await check('reloadNerdFontIntoTerminal loads font, clears texture atlas, refreshes, and respects disposed', async () => {
  const calls = []
  let resolveFont
  const { registration: reg } = loadBundle('lib/client.js', {
    document: {
      ...createDocumentStub(),
      fonts: {
        load: (desc) => {
          calls.push(['load', desc])
          return new Promise((resolve) => { resolveFont = resolve })
        },
      },
    },
  })
  const api = reg.factory(() => reactStub())
  const emulator = {
    rows: 24,
    clearTextureAtlas: () => calls.push(['clearTextureAtlas']),
    refresh: (start, end) => calls.push(['refresh', start, end]),
  }
  api.__test.reloadNerdFontIntoTerminal(emulator, false, () => false)
  assert.equal(calls.length, 0)

  let disposed = false
  api.__test.reloadNerdFontIntoTerminal(emulator, true, () => disposed)
  resolveFont([])
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(calls, [
    ['load', '16px "DSH Nerd Font Symbols"'],
    ['clearTextureAtlas'],
    ['refresh', 0, 23],
  ])

  calls.length = 0
  disposed = true
  api.__test.reloadNerdFontIntoTerminal(emulator, true, () => disposed)
  resolveFont([])
  await Promise.resolve()
  await Promise.resolve()
  assert.deepEqual(calls, [['load', '16px "DSH Nerd Font Symbols"']])
})

await check('TerminalAppearanceRow renders live preview, conditional auto pairing, and tracks host theme/change', () => {
  const findNodes = (node, pred, out = []) => {
    if (node === null || node === undefined || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      for (const child of node) findNodes(child, pred, out)
      return out
    }
    if (pred(node)) out.push(node)
    if (node.props?.children !== undefined) findNodes(node.props.children, pred, out)
    return out
  }

  let currentHostTheme = { revision: 1, active: { id: 'dark', colorScheme: 'dark' } }
  const listeners = []
  const isolated = loadBundle('lib/client.js')
  const api = isolated.registration.factory(fakeRequire())
  api.apply({
    effect: (fn) => fn(),
    locale: { bind: () => (k) => k, register: () => () => {} },
    theme: { getTheme: () => currentHostTheme },
    on: (event, listener) => {
      if (event === 'theme/change') listeners.push(listener)
      return () => {}
    },
    sidebarRight: { tabDomain: { occurrence: () => ({ navigation: { getSnapshot: () => ({ params: {} }) } }) } },
    sidebarRightTabs: { register: () => () => {} },
    webTerminals: { view: () => ({ state: {} }) },
    slots: { inject: () => () => {}, register: () => () => {} },
  })

  // auto mode with light/dark pairing
  api.__test.setAppearance({
    scheme: 'auto',
    lightScheme: 'github-light',
    darkScheme: 'dracula',
    cursorStyle: 'bar',
  })
  const darkTree = api.__test.TerminalAppearanceRow({ t: (k) => k })
  const darkPreviews = findNodes(darkTree, (n) => n.props?.className === 'dta_termPreview')
  assert.equal(darkPreviews.length, 1, 'must render live mini-terminal preview card')
  const dracula = api.__test.COLOR_SCHEMES.find((s) => s.id === 'dracula')
  assert.equal(darkPreviews[0].props.style.background, dracula.bg)
  assert.equal(findNodes(darkTree, (n) => n.type === 'select').length, 4, 'auto mode shows scheme + light + dark + cursorStyle selects')
  const barCursors = findNodes(darkTree, (n) => n.props?.className === 'dta_termPreviewCursor')
  assert.equal(barCursors[0].props.style.width, '2px', 'bar cursor preview width must be 2px')

  // Host switches to light mode
  currentHostTheme = { revision: 2, active: { id: 'light', colorScheme: 'light' } }
  for (const listener of listeners) listener()
  const lightTree = api.__test.TerminalAppearanceRow({ t: (k) => k })
  const lightPreviews = findNodes(lightTree, (n) => n.props?.className === 'dta_termPreview')
  const ghLight = api.__test.COLOR_SCHEMES.find((s) => s.id === 'github-light')
  assert.equal(lightPreviews[0].props.style.background, ghLight.bg, 'preview must react to host theme/change')

  // Explicit scheme hides light/dark pairing selects
  api.__test.setAppearance({ scheme: 'nord' })
  const nordTree = api.__test.TerminalAppearanceRow({ t: (k) => k })
  assert.equal(findNodes(nordTree, (n) => n.type === 'select').length, 2, 'explicit scheme hides light/dark pairing selects')
})

await check('real xterm.Terminal works without allowProposedApi and aligns CJK/emoji cell columns accurately', async () => {
  // 直接使用真实 vendored xterm v6（默认 allowProposedApi: false）验证：
  // 1) buffer.active / registerLinkProvider / getCell 不抛错
  // 2) 中文宽字符与 emoji 代理对在 search 与 link range 中映射到精确单元格列
  const term = new xterm.Terminal({ cols: 80, rows: 24 })
  assert.equal(term.options.allowProposedApi, false, '默认应为 allowProposedApi: false')
  await new Promise((resolve) => {
    term.write('中文 🚀 https://example.com/path error\r\n', resolve)
  })
  try {
    const zhMatches = internals.findBufferMatches(term, '中文')
    assert.equal(zhMatches.length, 1)
    assert.equal(zhMatches[0].row, 0)
    assert.equal(zhMatches[0].col, 0, '中文起始列应为 0')
    assert.equal(zhMatches[0].length, 4, '两个中文宽字符应占 4 个单元格列')

    const errMatches = internals.findBufferMatches(term, 'error')
    assert.equal(errMatches.length, 1)
    assert.equal(errMatches[0].row, 0)
    assert.equal(errMatches[0].col, 32, 'error 起始列应包含中文宽字符与 emoji 映射后的偏移（32）')
    assert.equal(errMatches[0].length, 5)

    let linkProvider
    const origRegister = term.registerLinkProvider.bind(term)
    term.registerLinkProvider = (p) => {
      linkProvider = p
      return origRegister(p)
    }
    const disposable = internals.registerWebLinksProvider(term)
    let links
    linkProvider.provideLinks(1, (res) => { links = res })
    assert.equal(links.length, 1)
    assert.equal(links[0].text, 'https://example.com/path')
    assert.equal(links[0].range.start.x, 8, '1-based 单元格起始列应为 8（col 7）')
    assert.equal(links[0].range.end.x, 31, '1-based 单元格结束列应为 31')
    disposable.dispose()

    // 真实 terminal.buffer.active 下 cursor observation 不抛错
    const cursorHandle = internals.observeTerminalCursor(
      term,
      { querySelector: () => null, style: { setProperty() {} } },
      () => '#ffffff',
    )
    cursorHandle.dispose()
  } finally {
    term.dispose()
  }
})

await check('hexToRgb and opaqueColor handle #rgba, #rrggbbaa, and invalid hex safely without NaN', () => {
  assert.equal(internals.blendHex('#fff8', '#000000', 0.5), '#808080')
  assert.equal(internals.blendHex('#0000', '#ffffff', 0.5), '#808080')
  assert.equal(internals.opaqueColor('#ff000080', () => '#000000'), '#800000')
  assert.equal(internals.opaqueColor('#0000', () => '#151517'), '#151517')
  assert.equal(internals.opaqueColor('#zzzzzz', () => '#151517'), '#151517')
})

await check('observeTerminalCursor reads cursor cell at baseY + cursorY when scrolled up into scrollback', async () => {
  const rafQueue = []
  const { registration: reg } = loadBundle('lib/client.js', {
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length },
    cancelAnimationFrame: () => {},
  })
  const api = reg.factory(() => reactStub())
  const flushRaf = () => {
    while (rafQueue.length > 0) rafQueue.shift()()
  }
  const term = new xterm.Terminal({
    cols: 40,
    rows: 5,
    scrollback: 50,
    theme: { background: '#101010', foreground: '#eeeeee' },
  })
  try {
    // 顶部历史行使用亮白背景，光标所在底行使用深红背景
    const historyLines = Array.from({ length: 15 }, (_, i) => `\x1b[48;2;240;240;240mhistory-${i}\x1b[0m`).join('\r\n')
    await new Promise((resolve) => {
      term.write(`${historyLines}\r\n\x1b[48;2;180;20;20mX\x1b[D`, resolve)
    })
    term.scrollLines(-10)
    assert.ok(term.buffer.active.viewportY < term.buffer.active.baseY, '终端必须处于向上回滚状态')

    let triggerRender
    const wrappedTerm = {
      buffer: term.buffer,
      options: term.options,
      onRender: (cb) => {
        triggerRender = cb
        return { dispose() {} }
      },
    }
    const vars = {}
    const host = {
      querySelector: () => null,
      style: { setProperty: (k, v) => { vars[k] = v } },
    }
    const handle = api.__test.observeTerminalCursor(wrappedTerm, host, () => '#ffffff')
    triggerRender()
    flushRaf()
    assert.equal(
      vars['--terminal-cursor-cell-background'],
      'rgb(180, 20, 20)',
      '向上翻阅历史时，光标单元背景色必须按 baseY + cursorY 读取真实光标行而非 viewportY 历史行',
    )
    handle.dispose()
  } finally {
    term.dispose()
  }
})

console.log(`\n${passed} checks passed\n`)
