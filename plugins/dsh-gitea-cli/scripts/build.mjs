#!/usr/bin/env node

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parseSkillDocument } from '../lib/frontmatter.js'

const execFileAsync = promisify(execFile)

const selfPath = fileURLToPath(import.meta.url)
const root = dirname(dirname(selfPath))
const skillPath = join(root, 'skills', 'gt', 'SKILL.md')
const skillMetaOutPath = join(root, 'lib', 'skill-meta.json')
const gtBinPath = join(root, 'bin', 'gt')
const gtVersionPath = join(root, 'bin', 'gt-version.json')
const gtCliMetaOutPath = join(root, 'lib', 'gt-cli-meta.json')

const INTERACTIVE_LONG_FLAGS = new Set(['--editor', '--web', '--interactive', '--select'])
const GLOBAL_INTERACTIVE_FLAGS = new Set(['--interactive'])
const CRAWL_CONCURRENCY = 16

function buildSkillMeta() {
	const raw = readFileSync(skillPath, 'utf8')
	const parsed = parseSkillDocument(raw)
	if (!parsed.ok) {
		throw new Error(`skills/gt/SKILL.md frontmatter 解析失败：${parsed.error}`)
	}
	const description = typeof parsed.meta.description === 'string' ? parsed.meta.description.trim() : ''
	if (description === '') {
		throw new Error('skills/gt/SKILL.md 缺少有效的 frontmatter description')
	}

	const sha256 = createHash('sha256').update(raw, 'utf8').digest('hex')
	const payload = {
		sha256,
		meta: {
			name: parsed.meta.name ?? 'gt',
			description,
			license: parsed.meta.license ?? null,
		},
		bodyOffset: parsed.bodyOffset,
	}

	writeFileSync(skillMetaOutPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
	console.log(`built lib/skill-meta.json (sha256 ${sha256.slice(0, 12)}, bodyOffset ${parsed.bodyOffset})`)
}

function parseSections(helpText) {
	const sections = {}
	let current = '_HEADER'
	sections[current] = []
	for (const line of helpText.split(/\r?\n/)) {
		if (/^[A-Z][A-Z0-9 _-]+$/.test(line)) {
			current = line
			sections[current] = []
		} else {
			sections[current].push(line)
		}
	}
	return sections
}

function parseSubcommands(sections) {
	const subs = []
	for (const [sec, lines] of Object.entries(sections)) {
		if (!sec.endsWith('COMMANDS')) continue
		for (const line of lines) {
			const match = /^  ([a-z0-9][a-z0-9_-]*):\s+/.exec(line)
			if (match) subs.push(match[1])
		}
	}
	return subs
}

function parseAliases(sections) {
	const aliases = []
	for (const line of sections.ALIASES || []) {
		const trimmed = line.trim()
		if (!trimmed) continue
		for (const part of trimmed.split(/,\s*/)) {
			const tokens = part.trim().split(/\s+/)
			if (tokens[0] === 'gt') tokens.shift()
			if (tokens.length > 0) aliases.push(tokens.join(' '))
		}
	}
	return aliases
}

function parseFlags(lines, contextLabel) {
	const flags = []
	for (const line of lines) {
		if (!/^\s+-/.test(line)) continue
		const trimmed = line.trim()
		const parts = trimmed.split(/\s{2,}/)
		const spec = parts[0]
		const longMatch = /^(?:(-[A-Za-z0-9]),\s+)?(--[A-Za-z0-9][A-Za-z0-9_-]*)(?:\s+(.+))?$/.exec(spec)
		if (longMatch) {
			flags.push({
				short: longMatch[1] || null,
				long: longMatch[2],
				takesValue: Boolean(longMatch[3]),
			})
			continue
		}
		const shortMatch = /^(-[A-Za-z0-9])(?:\s+(.+))?$/.exec(spec)
		if (shortMatch) {
			flags.push({
				short: shortMatch[1],
				long: null,
				takesValue: Boolean(shortMatch[2]),
			})
			continue
		}
		throw new Error(`无法解析 gt --help 参数行（${contextLabel}）：${line}`)
	}
	return flags
}

function sha256File(filePath) {
	return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

async function runGt(args) {
	const { stdout } = await execFileAsync(gtBinPath, args, {
		encoding: 'utf8',
		maxBuffer: 4 * 1024 * 1024,
		env: {
			...process.env,
			GITEA_CLI_NO_UPDATE_NOTIFIER: '1',
			GITEA_CLI_NO_EXTENSIONS: '1',
			GITEA_CLI_CONFIG_DIR: join(tmpdir(), 'dsh-gt-build-empty-config'),
			GITEA_CLI_COLOR: 'never',
			NO_COLOR: '1',
			LC_ALL: 'C',
			LANG: 'C',
			COLUMNS: '200',
		},
	})
	return stdout
}

async function buildGtCliMeta() {
	const force = process.argv.includes('--force')
	const versionInfo = JSON.parse(readFileSync(gtVersionPath, 'utf8'))
	const binaryVersion = typeof versionInfo.version === 'string' ? versionInfo.version : 'unknown'
	const binarySha256 = sha256File(gtBinPath)
	const generatorSha256 = sha256File(selfPath)

	if (!force && existsSync(gtCliMetaOutPath)) {
		try {
			const existing = JSON.parse(readFileSync(gtCliMetaOutPath, 'utf8'))
			if (
				existing &&
				existing.schemaVersion === 1 &&
				existing.binarySha256 === binarySha256 &&
				existing.generatorSha256 === generatorSha256 &&
				existing.commands &&
				typeof existing.commands === 'object' &&
				Object.keys(existing.commands).length >= 300
			) {
				console.log(
					`cached lib/gt-cli-meta.json (gt ${binaryVersion}, ${Object.keys(existing.commands).length} commands, ${Object.keys(existing.aliases ?? {}).length} aliases)`,
				)
				return
			}
		} catch {
			// regenerate on corrupted cache
		}
	}

	const startMs = Date.now()
	const envHelp = await runGt(['help', 'environment'])
	const globalList = parseFlags(envHelp.split(/\r?\n/), 'help environment')
	globalList.push({ short: '-h', long: '--help', takesValue: false })
	globalList.push({ short: null, long: '--version', takesValue: false })

	const globalMap = new Map()
	for (const flag of globalList) {
		if (flag.long) globalMap.set(flag.long, flag.takesValue)
		if (flag.short) globalMap.set(flag.short, flag.takesValue)
	}

	const queue = [[], ['help']]
	const seen = new Set(queue.map((p) => p.join(' ')))
	const commands = {}
	const aliases = {}
	let active = 0

	const crawlOne = async (pathArr) => {
		const key = pathArr.join(' ')
		const helpText = await runGt([...pathArr, '--help'])
		const sections = parseSections(helpText)
		const subs = parseSubcommands(sections)
		const cmdAliases = parseAliases(sections)
		const local = parseFlags(sections.FLAGS || [], `${key || 'root'} FLAGS`)
		const inherited = parseFlags(sections['INHERITED FLAGS'] || [], `${key || 'root'} INHERITED FLAGS`)

		const vSet = new Set()
		const bSet = new Set()
		const iSet = new Set()

		for (const flag of [...inherited, ...local]) {
			if (flag.long && globalMap.get(flag.long) !== flag.takesValue) {
				;(flag.takesValue ? vSet : bSet).add(flag.long)
			}
			if (flag.short && globalMap.get(flag.short) !== flag.takesValue) {
				;(flag.takesValue ? vSet : bSet).add(flag.short)
			}
			if (flag.long && INTERACTIVE_LONG_FLAGS.has(flag.long)) {
				if (!GLOBAL_INTERACTIVE_FLAGS.has(flag.long)) {
					iSet.add(flag.long)
					;(flag.takesValue ? vSet : bSet).add(flag.long)
				}
				if (flag.short && !GLOBAL_INTERACTIVE_FLAGS.has(flag.short)) {
					iSet.add(flag.short)
					;(flag.takesValue ? vSet : bSet).add(flag.short)
				}
			}
		}

		const rec = {}
		if (vSet.size > 0) rec.v = [...vSet].sort()
		if (bSet.size > 0) rec.b = [...bSet].sort()
		if (iSet.size > 0) rec.i = [...iSet].sort()
		commands[key] = rec

		for (const alias of cmdAliases) {
			aliases[alias] = key
		}
		for (const sub of subs) {
			const nextArr = [...pathArr, sub]
			const nextKey = nextArr.join(' ')
			if (!seen.has(nextKey)) {
				seen.add(nextKey)
				queue.push(nextArr)
			}
		}
	}

	await new Promise((resolve, reject) => {
		let failed = false
		const pump = () => {
			if (failed) return
			if (queue.length === 0 && active === 0) {
				resolve()
				return
			}
			while (active < CRAWL_CONCURRENCY && queue.length > 0) {
				const pathArr = queue.shift()
				active += 1
				crawlOne(pathArr).then(
					() => {
						active -= 1
						pump()
					},
					(err) => {
						failed = true
						reject(err)
					},
				)
			}
		}
		pump()
	})

	const sortedEntries = (obj) =>
		Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)))

	const payload = {
		schemaVersion: 1,
		binaryVersion,
		binarySha256,
		generatorSha256,
		globalFlags: {
			v: [...globalMap.entries()].filter(([, tv]) => tv).map(([k]) => k).sort(),
			b: [...globalMap.entries()].filter(([, tv]) => !tv).map(([k]) => k).sort(),
			i: [...GLOBAL_INTERACTIVE_FLAGS].sort(),
		},
		aliases: sortedEntries(aliases),
		commands: sortedEntries(commands),
	}

	const json = `${JSON.stringify(payload)}\n`
	writeFileSync(gtCliMetaOutPath, json, 'utf8')
	console.log(
		`built lib/gt-cli-meta.json (gt ${binaryVersion}, ${Object.keys(commands).length} commands, ${Object.keys(aliases).length} aliases, ${json.length} bytes, ${Date.now() - startMs} ms)`,
	)
}

buildSkillMeta()
await buildGtCliMeta()
