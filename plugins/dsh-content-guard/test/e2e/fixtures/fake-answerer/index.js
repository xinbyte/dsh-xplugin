import { appendFileSync } from 'node:fs'

export const name = 'e2e-fake-answerer'
export const inject = ['approval']

const TRACE = process.env.CG_E2E_TRACE

function trace(line) {
	if (TRACE === undefined || TRACE === '') return
	try {
		appendFileSync(TRACE, `${line}\n`)
	} catch {

	}
}

export function apply(ctx) {
	ctx.on('approval/request', (request) => {
		trace(`answerer-called tool=${request?.toolName ?? '?'}`)
		return 'allowed-once'
	})
}
