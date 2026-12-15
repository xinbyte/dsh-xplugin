import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'gitea-cli'

export const inject = ['skills']

const PACKAGE_DIR = dirname(dirname(fileURLToPath(import.meta.url)))

export const SKILL_NAME = 'gt'

export const GT_BINARY = join(PACKAGE_DIR, 'bin', 'gt')

export const GT_VERSION_INFO = join(PACKAGE_DIR, 'bin', 'gt-version.json')

export const SKILL_DIR = join(PACKAGE_DIR, 'skills', SKILL_NAME)

export const SKILL_PATH = join(SKILL_DIR, 'SKILL.md')

const PREAMBLE_PATH = join(PACKAGE_DIR, 'skills', 'PLUGIN.md')

const FALLBACK_DESCRIPTION =
	'Drives Gitea (gitea.com or self-hosted) through gt, the official Gitea CLI. Use for any Gitea task, including Actions, issues, pull requests, releases, wiki pages and raw API calls.'

export function shellQuote(value) {
	return `'${String(value).replaceAll("'", "'\\''")}'`
}

export function loadGtVersion(path = GT_VERSION_INFO) {
	try {
		const info = JSON.parse(readFileSync(path, 'utf8'))
		return typeof info.version === 'string' && info.version.trim() !== '' ? info.version.trim() : 'unknown'
	} catch {
		return 'unknown'
	}
}

export function parseSkillDocument(text) {
	const source = String(text).replace(/^\uFEFF/, '')
	const frontmatter = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
	if (!frontmatter) return { meta: {}, body: source }

	const meta = {}
	let key = null
	let blockStyle = null
	let lines = []

	const flush = () => {
		if (key === null) return
		let value = lines.join(' ').trim()
		if (blockStyle) {
			const trimmed = lines.map((line) => line.trim())
			while (trimmed.length > 0 && trimmed[0] === '') trimmed.shift()
			while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop()
			value = blockStyle.startsWith('|') ? trimmed.join('\n') : trimmed.join(' ')
		}
		meta[key] = value
		key = null
		blockStyle = null
		lines = []
	}

	for (const line of frontmatter[1].split(/\r?\n/)) {
		if (key !== null && (/^\s/.test(line) || line.trim() === '')) {
			lines.push(line)
			continue
		}
		flush()
		const match = line.match(/^([A-Za-z0-9_-]+):(?:\s*(.*))?$/)
		if (!match) continue
		const [, field, raw = ''] = match
		const value = raw.trim()
		if (value === '>' || value === '>-' || value === '|' || value === '|-') {
			key = field
			blockStyle = value
			lines = []
		} else {
			meta[field] = value
		}
	}
	flush()
	return { meta, body: source.slice(frontmatter[0].length) }
}

export function renderSkill(template, { binaryPath = GT_BINARY, version = loadGtVersion() } = {}) {
	return template
		.replaceAll('{{GT_BIN}}', () => shellQuote(binaryPath))
		.replaceAll('{{GT_BIN_DIR}}', () => shellQuote(dirname(binaryPath)))
		.replaceAll('{{GT_VERSION}}', () => version)
}

export function apply(ctx) {
	ctx.effect(() => registerAgentSkill(ctx), 'gitea-cli: official gt skill')
}

function registerAgentSkill(ctx) {
	let raw
	try {
		raw = readFileSync(SKILL_PATH, 'utf8')
	} catch (error) {
		warn(ctx, `gitea-cli: 无法读取官方 gt skill（${SKILL_PATH}）`, error)
		return () => {}
	}
	let preamble = ''
	try {
		preamble = readFileSync(PREAMBLE_PATH, 'utf8')
	} catch (error) {
		warn(ctx, `gitea-cli: 无法读取 skill 前言（${PREAMBLE_PATH}）`, error)
	}
	const { meta, body } = parseSkillDocument(raw)
	const description =
		typeof meta.description === 'string' && meta.description.trim() !== '' ? meta.description.trim() : FALLBACK_DESCRIPTION
	const instruction = preamble.trim() === '' ? body.trimStart() : `${renderSkill(preamble).trimEnd()}\n\n${body.trimStart()}`
	return ctx.skills.register({
		name: SKILL_NAME,
		description,
		content: instruction,
		source: 'runtime',
		path: SKILL_PATH,
		resourceBase: { kind: 'directory', path: SKILL_DIR },
	})
}

function warn(ctx, message, error) {
	const reason = error instanceof Error ? error.message : String(error)
	ctx.logger?.warn?.(`${message}：${reason}`)
}
