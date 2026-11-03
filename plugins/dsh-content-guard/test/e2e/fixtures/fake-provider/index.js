import { appendFileSync } from 'node:fs'

export const name = 'e2e-fake-provider'

export const inject = ['llm']

const TRACE = process.env.CG_E2E_TRACE
const MODE = process.env.CG_E2E_ADAPTER_MODE ?? 'ok'

function trace(line) {
	if (TRACE === undefined || TRACE === '') return
	try {
		appendFileSync(TRACE, `${line}\n`)
	} catch {

	}
}

class FakeAdapter {
	providerInfo(provider) {
		return { id: provider, name: 'E2E Fake Provider' }
	}

	providerRetryPolicy() {
		return undefined
	}

	imageRequestPricing() {
		return undefined
	}

	imageRequestTarget(_provider, _model, image) {
		return { width: image.width, height: image.height, maxBytes: image.bytes }
	}

	listModels() {
		return Promise.resolve([])
	}

	resolveModel(provider, model) {
		return Promise.resolve({ provider, id: model, name: model })
	}

	async prepareCall(provider, model) {
		return {
			model: await this.resolveModel(provider, model),
			stream: (options) => this.stream(options),
		}
	}

	async *stream(options) {
		trace(`adapter-stream provider=${options?.provider ?? '?'} model=${options?.model ?? '?'}`)
		if (MODE === 'forbidden') throw new Error('ADAPTER_MUST_NOT_BE_CALLED')
		yield { type: 'block-start', index: 0, blockType: 'text' }
		yield { type: 'text-delta', index: 0, text: 'FAKE_OK' }
		yield { type: 'block-end', index: 0, block: { type: 'text', text: 'FAKE_OK' } }
		yield { type: 'finish', reason: { kind: 'stop' } }
	}
}

export function apply(ctx) {
	ctx.llm.registerAdapter(['fake'], new FakeAdapter())
	trace('provider-registered provider=fake')
}
