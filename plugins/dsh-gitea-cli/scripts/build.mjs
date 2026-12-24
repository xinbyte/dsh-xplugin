#!/usr/bin/env node

import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillDocument } from '../lib/frontmatter.js'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const skillPath = join(root, 'skills', 'gt', 'SKILL.md')
const outPath = join(root, 'lib', 'skill-meta.json')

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

writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
console.log(`built lib/skill-meta.json (sha256 ${sha256.slice(0, 12)}, bodyOffset ${parsed.bodyOffset})`)
