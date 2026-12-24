const FRONTMATTER_OPEN = /^---[ \t]*\r?\n/
const FRONTMATTER_CLOSE = /^---[ \t]*(?:\r?\n|$)/m
const BLOCK_HEADER = /^([>|])(?:([1-9])([+-])?|([+-])([1-9])?)?(?:[ \t]+#.*)?$/
const STRICT_SKILL_KEYS = new Set(['name', 'description', 'license'])

function errorMessage(error) {
	return error instanceof Error ? error.message : String(error)
}

function isBlank(line) {
	return /^[ \t]*$/.test(line)
}

function isComment(line) {
	return /^[ \t]*#/.test(line)
}

function hasTabIndent(line) {
	return /^[ \t]*\t/.test(line)
}

function stripPlainComment(value) {
	const match = /(?:^|[ \t])#/.exec(value)
	if (!match) return value.trim()
	return match.index === 0 ? '' : value.slice(0, match.index).trimEnd()
}

function parseDoubleQuoted(raw) {
	let end = -1
	for (let i = 1; i < raw.length; i += 1) {
		if (raw[i] === '\\') {
			i += 1
			continue
		}
		if (raw[i] === '"') {
			end = i
			break
		}
	}
	if (end === -1) throw new Error('双引号字符串未闭合')
	const remainder = raw.slice(end + 1).trim()
	if (remainder !== '' && !remainder.startsWith('#')) throw new Error('双引号字符串后存在多余内容')
	try {
		return JSON.parse(raw.slice(0, end + 1))
	} catch (error) {
		throw new Error(`双引号字符串转义非法：${errorMessage(error)}`)
	}
}

function parseSingleQuoted(raw) {
	let value = ''
	let i = 1
	let closed = false
	while (i < raw.length) {
		if (raw[i] === "'") {
			if (raw[i + 1] === "'") {
				value += "'"
				i += 2
				continue
			}
			closed = true
			i += 1
			break
		}
		value += raw[i]
		i += 1
	}
	if (!closed) throw new Error('单引号字符串未闭合')
	const remainder = raw.slice(i).trim()
	if (remainder !== '' && !remainder.startsWith('#')) throw new Error('单引号字符串后存在多余内容')
	return value
}

function foldBlockLines(lines) {
	let out = ''
	let pendingBreaks = 0
	let previousMoreIndented = false
	for (const line of lines) {
		if (line === '') {
			pendingBreaks += 1
			continue
		}
		const moreIndented = /^[ \t]/.test(line)
		if (out === '') {
			if (pendingBreaks > 0) out += '\n'.repeat(pendingBreaks)
			out += line
		} else {
			if (pendingBreaks > 0) out += '\n'.repeat(pendingBreaks)
			else if (moreIndented || previousMoreIndented) out += '\n'
			else out += ' '
			out += line
		}
		pendingBreaks = 0
		previousMoreIndented = moreIndented
	}
	return out
}

function formatBlockScalar(style, chomp, rawLines) {
	let end = rawLines.length
	while (end > 0 && rawLines[end - 1] === '') end -= 1
	const trailingBlanks = rawLines.length - end
	const content = rawLines.slice(0, end)
	const text = style === '|' ? content.join('\n') : foldBlockLines(content)
	if (chomp === '-') return text
	if (chomp === '+') {
		if (content.length === 0) return '\n'.repeat(trailingBlanks)
		return `${text}${'\n'.repeat(trailingBlanks + 1)}`
	}
	return content.length === 0 ? '' : `${text}\n`
}

function parseBlockScalar(style, chomp, explicitIndent, lines, startIndex) {
	let i = startIndex
	let blockIndent = explicitIndent
	const collected = []
	while (i < lines.length) {
		const line = lines[i]
		if (isBlank(line)) {
			collected.push('')
			i += 1
			continue
		}
		if (hasTabIndent(line)) throw new Error(`第 ${i + 2} 行缩进包含 Tab`)
		const lead = line.match(/^ */)[0].length
		if (lead === 0) break
		if (blockIndent === null) blockIndent = lead
		if (lead < blockIndent) {
			throw new Error(`第 ${i + 2} 行缩进不一致（块标量至少需要 ${blockIndent} 个空格）`)
		}
		collected.push(line.slice(blockIndent))
		i += 1
	}
	return { value: formatBlockScalar(style, chomp, collected), next: i }
}

function isNestedStructure(line) {
	return /^-(?:[ \t]|$)/.test(line) || /^[A-Za-z0-9_.-]+:(?:[ \t]|$)/.test(line)
}

function foldPlainLines(lines) {
	let out = ''
	let pendingBreaks = 0
	for (const line of lines) {
		if (line === '') {
			pendingBreaks += 1
			continue
		}
		if (out === '') {
			out += line
		} else {
			out += pendingBreaks > 0 ? '\n'.repeat(pendingBreaks) : ' '
			out += line
		}
		pendingBreaks = 0
	}
	return out
}

function collectPlainContinuation(lines, startIndex, raw) {
	let i = startIndex
	const collected = []
	let sawIndented = false
	while (i < lines.length) {
		const line = lines[i]
		if (isBlank(line)) {
			collected.push('')
			i += 1
			continue
		}
		if (isComment(line)) break
		if (/^[ \t]/.test(line)) {
			if (hasTabIndent(line)) throw new Error(`第 ${i + 2} 行缩进包含 Tab`)
			collected.push(line.trim())
			sawIndented = true
			i += 1
			continue
		}
		break
	}
	if (!sawIndented) return { lines: [], next: startIndex }
	while (collected.length > 0 && collected[collected.length - 1] === '') collected.pop()
	if (raw !== '' && stripPlainComment(raw) === '') {
		throw new Error(`第 ${startIndex + 1} 行：注释后存在意外的缩进内容`)
	}
	return { lines: collected, next: i }
}

function parsePlainScalar(raw, continuation, lineNo) {
	if (raw.startsWith('[') || raw.startsWith('{')) {
		throw new Error(`第 ${lineNo} 行使用了不支持的 YAML flow 集合`)
	}
	const cleanRaw = stripPlainComment(raw)
	if (continuation.length === 0) {
		if (cleanRaw === '') return ''
		if (/^(?:~|null|Null|NULL)$/.test(cleanRaw)) return null
		return cleanRaw
	}
	const parts = []
	if (cleanRaw !== '') parts.push(cleanRaw)
	for (const line of continuation) {
		if (line === '') {
			parts.push('')
			continue
		}
		if (isNestedStructure(line)) {
			throw new Error(`第 ${lineNo} 行字段不支持嵌套结构：${line}`)
		}
		const clean = stripPlainComment(line)
		if (clean !== '') parts.push(clean)
	}
	while (parts.length > 0 && parts[0] === '') parts.shift()
	while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
	return parts.length === 0 ? '' : foldPlainLines(parts)
}

function assertNoIndentedContinuation(lines, startIndex) {
	let i = startIndex
	while (i < lines.length && isBlank(lines[i])) i += 1
	if (i < lines.length && !isComment(lines[i]) && /^[ \t]/.test(lines[i])) {
		throw new Error(`第 ${i + 2} 行：引号标量后存在意外的缩进内容`)
	}
}

export function parseSkillDocument(text) {
	const source = String(text).replace(/^\uFEFF/, '')
	const open = FRONTMATTER_OPEN.exec(source)
	if (!open) {
		return { ok: false, meta: {}, body: source, error: '缺少 YAML frontmatter 起始分隔符 ---' }
	}
	const rest = source.slice(open[0].length)
	const close = FRONTMATTER_CLOSE.exec(rest)
	if (!close) {
		return { ok: false, meta: {}, body: source, error: 'YAML frontmatter 缺少结束分隔符 ---' }
	}
	const frontmatterSource = rest.slice(0, close.index).replace(/\r?\n$/, '')
	const bodyOffset = (String(text).startsWith('\uFEFF') ? 1 : 0) + open[0].length + close.index + close[0].length
	const body = rest.slice(close.index + close[0].length)
	const lines = frontmatterSource === '' ? [] : frontmatterSource.split(/\r?\n/)
	const meta = {}
	try {
		let i = 0
		while (i < lines.length) {
			const line = lines[i]
			const lineNo = i + 2
			if (isBlank(line) || isComment(line)) {
				i += 1
				continue
			}
			if (hasTabIndent(line)) throw new Error(`第 ${lineNo} 行缩进包含 Tab`)
			if (/^[ \t]/.test(line)) throw new Error(`第 ${lineNo} 行缩进不合法：应为顶层 key: value`)
			const match = /^([A-Za-z0-9_.-]+):(?:[ \t]*(.*))?$/.exec(line)
			if (!match) throw new Error(`第 ${lineNo} 行无法解析为 key: value`)
			const key = match[1]
			const raw = (match[2] ?? '').trimEnd()
			if (Object.hasOwn(meta, key)) throw new Error(`第 ${lineNo} 行字段重复：${key}`)
			i += 1
			if (/^[>|]/.test(raw)) {
				const header = BLOCK_HEADER.exec(raw)
				if (!header) throw new Error(`第 ${lineNo} 行块标量头非法：${raw}`)
				const style = header[1]
				const explicitIndent = header[2] ?? header[5] ?? null
				const chomp = header[3] ?? header[4] ?? ''
				const block = parseBlockScalar(style, chomp, explicitIndent === null ? null : Number(explicitIndent), lines, i)
				meta[key] = block.value
				i = block.next
				continue
			}
			if (raw.startsWith('"')) {
				meta[key] = parseDoubleQuoted(raw)
				assertNoIndentedContinuation(lines, i)
				continue
			}
			if (raw.startsWith("'")) {
				meta[key] = parseSingleQuoted(raw)
				assertNoIndentedContinuation(lines, i)
				continue
			}
			const continuation = collectPlainContinuation(lines, i, raw)
			i = continuation.next
			if (!STRICT_SKILL_KEYS.has(key)) {
				const isFlow = raw.startsWith('[') || raw.startsWith('{')
				const hasNested = continuation.lines.some((line) => line !== '' && isNestedStructure(line))
				if (isFlow || hasNested) {
					continue
				}
			}
			meta[key] = parsePlainScalar(raw, continuation.lines, lineNo)
		}
	} catch (error) {
		return { ok: false, meta, body, bodyOffset, error: errorMessage(error) }
	}
	return { ok: true, meta, body, bodyOffset, error: null }
}
