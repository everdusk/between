import http from 'node:http'
import https from 'node:https'
import { pipeline } from 'node:stream'

const upstream = new URL('https://www.between-journal.ru')
const site = 'https://app.feelbetween.app'
const pages = new Set(['/journal', '/subscribe', '/billing-return', '/terms', '/privacy', '/personal-data', '/delete', '/about'])
const api = {
  GET: new Set(['account', 'journal', 'week-access', 'sbp']),
  PUT: new Set(['journal']),
  POST: new Set([
    'account/max', 'account/logout', 'account/delete', 'account/unlink', 'account/link',
    'account/link/max', 'account/password', 'account/telegram/start', 'account/telegram/wait',
    'analytics', 'acquisition', 'feedback', 'brief', 'locale', 'subscription', 'sbp', 'week-access'
  ])
}
const isAsset = path => /^\/(?:_next\/static\/|fonts\/|landing\/)[a-zA-Z0-9._~+@/()[\]%-]+$/.test(path) ||
  /^\/[\w-]+\.(?:ico|png|jpg|webp|svg)$/.test(path)
const forward = [
  'accept','accept-encoding','accept-language','user-agent','content-type','content-length',
  'rsc','next-router-state-tree','next-router-prefetch','next-router-segment-prefetch','next-url',
  'if-none-match','if-modified-since','range','if-range'
]
const apiHeaders = [
  'x-max-init-data','x-journal-cache','x-between-device','x-between-attempt',
  'x-between-ipados','x-between-locale','x-between-source'
]
const returned = [
  'content-type','content-length','content-encoding','content-disposition','content-range',
  'accept-ranges','vary','retry-after','content-language','content-security-policy'
]
function pick(headers, keys) {
  return Object.fromEntries(keys.filter(k => headers[k] !== undefined).map(k => [k, headers[k]]))
}

export function gateway({ origin = upstream, publicSite = site } = {}) {
  const request = origin.protocol === 'https:' ? https.request : http.request
  return http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Robots-Tag', 'noindex, nofollow')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    function end(code) {
      if (res.destroyed || res.writableEnded) return
      if (res.headersSent) return res.destroy()
      res.writeHead(code).end()
    }
    if (req.url === '/healthz' && req.method === 'GET') return end(200)
    if (req.headers.host !== new URL(publicSite).host) return end(421)
    const raw = req.url.split('?',1)[0]
    if (!raw.startsWith('/') || /\/\/|\\|(^|\/)\.{1,2}(\/|$)|%(?!5[bBdD])/i.test(raw)) return end(400)
    const path = raw === '/' ? '/journal' : raw
    const read = req.method === 'GET' || req.method === 'HEAD'
    const asset = isAsset(path)
    const isApi = path.startsWith('/api/')
    if (isApi) {
      if (!Object.hasOwn(api, req.method) || !api[req.method].has(path.slice(5))) return end(404)
      if ((!read || req.headers.origin) && req.headers.origin !== publicSite) return end(403)
      if (req.headers['x-telegram-init-data']) return end(403)
    } else if (!read || !(pages.has(path) || asset)) return end(404)

    const headers = pick(req.headers, forward)
    if (isApi) {
      Object.assign(headers, pick(req.headers, apiHeaders))
      if (req.headers.origin) headers.origin = origin.origin
      const cookies = req.headers.cookie?.split(/;\s*/).filter(c => /^between_(session|login)=/.test(c))
      if (cookies?.length) headers.cookie = cookies.join('; ')
    }
    // Never log a request, follow a redirect with credentials, or retry a mutation.
    const remote = request(origin, {
      method: req.method, path: path + req.url.slice(raw.length), headers
    }, response => {
      const h = response.headers
      const out = pick(h, returned)
      if (h.location) {
        const to = URL.parse(h.location, origin)
        if (!to || to.origin !== origin.origin || to.pathname.startsWith('//')) {
          response.destroy()
          return end(502)
        }
        out.location = publicSite + to.pathname + to.search + to.hash
      }
      if (isApi && h['set-cookie']) {
        const cookies = h['set-cookie'].filter(c => /^between_(session|login)=/.test(c)
          && !/;\s*domain=/i.test(c) && /;\s*secure\b/i.test(c) && /;\s*httponly\b/i.test(c))
        if (cookies.length) out['set-cookie'] = cookies
      }
      if (asset && response.statusCode === 200) {
        Object.assign(out, pick(h, ['cache-control','etag','last-modified']))
      }
      res.writeHead(response.statusCode, out)
      pipeline(response, res, () => {})
    })
    remote.setTimeout(75000, () => { end(504); remote.destroy() })
    remote.on('error', () => end(502))
    res.on('close', () => { if (!res.writableFinished) remote.destroy() })
    req.on('error', () => remote.destroy())
    req.pipe(remote)
  })
}

if (import.meta.main) {
  const server = gateway().listen(Number(process.env.PORT ?? 8080), '0.0.0.0')
  process.once('SIGTERM', () => server.close())
}
