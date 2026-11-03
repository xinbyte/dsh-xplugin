#!/usr/bin/env node

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const read = (path) => readFileSync(join(root, path), 'utf8')
const readBuffer = (path) => readFileSync(join(root, path))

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
  const makeElement = () => ({
    dataset: {},
    attributes: {},
    style: { setProperty() {}, removeProperty() {} },
    textContent: '',
    setAttribute(name, value) {
      this.attributes[name] = value
    },
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
    closest() {
      return null
    },
    querySelector() {
      return null
    },
  })
  return {
    styles,
    querySelector(selector) {
      const match = /^style\[data-plugin-css="(.*)"\]$/u.exec(selector)
      if (match === null) return null
      return styles.find((style) => style.dataset.pluginCss === match[1]) ?? null
    },
    createElement(tag) {
      const element = makeElement()
      element.tagName = tag
      return element
    },
    head: {
      appendChild(element) {
        styles.push(element)
      },
    },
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
    createElement: (...args) => ({ type: args[0], props: args[1] ?? {} }),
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
  const primitives = new Proxy({}, { get: () => function PrimitiveStub() {} })
  const require = (specifier) => {
    if (specifier === 'react') return React
    if (specifier === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`unexpected require(${JSON.stringify(specifier)})`)
  }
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

await check('GET serves the Nerd Font binary with immutable caching', async () => {
  const response = await callRoute('GET', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf')
  assert.equal(response.status, 200)
  assert.equal(response.headers['content-type'], 'font/ttf')
  assert.match(response.headers['cache-control'], /immutable/u)
  assert.ok(Buffer.isBuffer(response.body))
  assert.equal(Number(response.headers['content-length']), response.body.byteLength)
  const magic = response.body.readUInt32BE(0)
  assert.ok(magic === 0x00010000 || magic === 0x4f54544f, 'font must be a TTF/OTF')

  const head = await callRoute('HEAD', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf')
  assert.equal(head.status, 200)
  assert.equal(head.body, undefined)
})

await check('unknown assets, traversal and wrong methods are rejected', async () => {
  assert.equal((await callRoute('GET', '/dsh-terminal-appearance/nope.ttf')).status, 404)
  assert.equal((await callRoute('GET', '/dsh-terminal-appearance/../package.json')).status, 404)
  assert.equal((await callRoute('POST', '/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf')).status, 405)
})

console.log('\n[2] browser half: bundle factory + apply()')

const { registration, document } = loadBundle('lib/client.js')
await check('bundle registers its module id', () => {
  assert.equal(registration.id, 'dsh-terminal-appearance')
  assert.equal(typeof registration.factory, 'function')
})

const browser = registration.factory(fakeRequire())
await check('bundle styles are injected as plugin-owned tags', () => {
  const ids = document.styles.map((style) => style.dataset.pluginCss)
  assert.ok(ids.includes('dsh-terminal-appearance/xterm.css'), 'xterm.css style')
  assert.ok(ids.includes('dsh-terminal-appearance/app.css'), 'app.css style')
  assert.ok(ids.includes('dsh-terminal-appearance/title.css'), 'title.css style')
  for (const style of document.styles) assert.equal(style.dataset.plugin, 'dsh-terminal-appearance')
  const appCss = document.styles.find((style) => style.dataset.pluginCss.endsWith('/app.css')).textContent
  assert.match(appCss, /@font-face/u)
  assert.match(appCss, /SymbolsNerdFontMono-Regular\.ttf/u)
  assert.match(appCss, /DSH Nerd Font Symbols/u)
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
const themeSnapshot = {
  revision: 3,
  active: { id: 'dark', colorScheme: 'dark' },
  fontSizes: { text: 14, code: 11, terminal: 13 },
  fontFamilies: { text: '', code: '', terminal: '"JetBrains Mono"' },
}
const ctx = {
  effect(fn) {
    return fn()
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

await check('appearance normalization tolerates unknown/corrupted values', () => {
  const seen = (raw) => JSON.stringify(internals.normalizeAppearance(raw))
  assert.equal(seen(undefined), '{"scheme":"auto","nerdFont":true}')
  assert.equal(seen({ scheme: 'dracula', nerdFont: false }), '{"scheme":"dracula","nerdFont":false}')
  assert.equal(seen({ scheme: 'not-a-scheme', nerdFont: 'yes' }), '{"scheme":"auto","nerdFont":true}')
  assert.equal(internals.normalizeAppearance(null).scheme, 'auto')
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

console.log('\n[5] assets')

await check('font, license and report are shipped and consistent', () => {
  const font = readBuffer('assets/SymbolsNerdFontMono-Regular.ttf')
  const report = JSON.parse(read('test/fonts-report.json'))
  assert.equal(font.byteLength, report.bytes)
  assert.ok(report.bytes > 100_000)
  assert.equal(createHash('sha256').update(font).digest('hex'), report.sha256, 'font sha256 must match the report')
  for (const codepoint of Object.keys(report.codepoints)) {
    assert.equal(report.codepoints[codepoint], true, `report.codepoints.${codepoint}`)
    assert.ok(
      fontDeclaresCodepoint(font, Number.parseInt(codepoint.slice(2), 16)),
      `font must declare ${codepoint}`,
    )
  }
  assert.ok(read('assets/LICENSE-nerd-fonts.txt').length > 1000)
  assert.ok(read('vendor/xterm-LICENSE').includes('MIT'))
  assert.ok(read('vendor/xterm.umd.js').includes('Terminal'))
})

await check('generated entry inlines no placeholders and keeps the font route', () => {
  const generated = read('lib/client.js')
  assert.ok(!generated.includes('__COLOR_SCHEMES__'))
  assert.ok(!generated.includes('__XTERM_CSS__'))
  assert.ok(generated.includes('/dsh-terminal-appearance/SymbolsNerdFontMono-Regular.ttf'))
})

console.log(`\n${passed} checks passed\n`)
