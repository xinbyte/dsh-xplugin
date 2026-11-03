import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROUTE_PREFIX = '/dsh-terminal-appearance'

const ASSETS = new Map([
  ['/SymbolsNerdFontMono-Regular.ttf', { file: 'SymbolsNerdFontMono-Regular.ttf', type: 'font/ttf' }],
])

export const inject = ['webServer']

export function apply(ctx) {
  const assetsDir = join(dirname(dirname(fileURLToPath(import.meta.url))), 'assets')
  const cache = new Map()

  const readAsset = (fileName) => {
    let pending = cache.get(fileName)
    if (pending === undefined) {
      pending = readFile(join(assetsDir, fileName))
      cache.set(fileName, pending)
      pending.catch(() => cache.delete(fileName))
    }
    return pending
  }

  ctx.effect(
    () =>
      ctx.webServer.register({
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
          let body
          try {
            body = await readAsset(asset.file)
          } catch (error) {
            ctx.logger?.warn?.(`terminal-appearance: cannot read ${asset.file}: ${error.message}`)
            res.writeHead(500)
            res.end()
            return
          }
          res.writeHead(200, {
            'content-type': asset.type,
            'content-length': String(body.byteLength),
            'cache-control': 'public, max-age=31536000, immutable',
            'x-content-type-options': 'nosniff',
          })
          res.end(req.method === 'HEAD' ? undefined : body)
        },
      }),
    'terminal-appearance: bundled font route',
  )
}
