import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROUTE_PREFIX = '/dsh-terminal-appearance'

const ASSETS = new Map([
  ['/SymbolsNerdFontMono-Regular.woff2', { file: 'SymbolsNerdFontMono-Regular.woff2', type: 'font/woff2' }],
])

export const name = 'terminal-appearance'

export const inject = ['webServer']

function matchesIfNoneMatch(headerValue, etag) {
  if (typeof headerValue !== 'string' || headerValue.trim() === '') return false
  return headerValue
    .split(',')
    .map((part) => part.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`)
}

export function apply(ctx) {
  const assetsDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'assets')
  const cache = new Map()

  const readAsset = (fileName) => {
    let pending = cache.get(fileName)
    if (pending === undefined) {
      pending = readFile(join(assetsDir, fileName)).then((body) => ({
        body,
        etag: `"${createHash('sha256').update(body).digest('hex').slice(0, 32)}"`,
      }))
      cache.set(fileName, pending)
      pending.catch(() => cache.delete(fileName))
    }
    return pending
  }

  ctx.effect(
    () => {
      const disposeRoute = ctx.webServer.register({
        kind: 'prefix',
        path: ROUTE_PREFIX,
        handler: async (req, res) => {
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { allow: 'GET, HEAD' })
            res.end()
            return
          }
          let pathname
          try {
            pathname = new URL(String(req.url ?? '/'), 'http://localhost').pathname
          } catch {
            res.writeHead(400)
            res.end()
            return
          }
          if (!pathname.startsWith(`${ROUTE_PREFIX}/`)) {
            res.writeHead(404)
            res.end()
            return
          }
          const asset = ASSETS.get(pathname.slice(ROUTE_PREFIX.length))
          if (asset === undefined) {
            res.writeHead(404)
            res.end()
            return
          }
          let loaded
          try {
            loaded = await readAsset(asset.file)
          } catch (error) {
            ctx.logger?.warn?.(`terminal-appearance: cannot read ${asset.file}: ${error.message}`)
            res.writeHead(500)
            res.end()
            return
          }
          const commonHeaders = {
            etag: loaded.etag,
            'cache-control': 'public, max-age=31536000, immutable',
            'x-content-type-options': 'nosniff',
          }
          if (matchesIfNoneMatch(req.headers?.['if-none-match'], loaded.etag)) {
            res.writeHead(304, commonHeaders)
            res.end()
            return
          }
          res.writeHead(200, {
            ...commonHeaders,
            'content-type': asset.type,
            'content-length': String(loaded.body.byteLength),
          })
          res.end(req.method === 'HEAD' ? undefined : loaded.body)
        },
      })
      return () => {
        disposeRoute?.()
        cache.clear()
      }
    },
    'terminal-appearance: bundled font route',
  )
}
