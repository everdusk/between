import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { gateway } from './server.mjs'

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  return 'http://127.0.0.1:' + server.address().port
}

const publicSite = 'https://app.feelbetween.app'
async function setup(t) {
  const calls = []
  const backend = http.createServer(async (req,res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    calls.push({ path:req.url, method:req.method, headers:req.headers, body })
    res.setHeader('cache-control','public, max-age=3600')
    res.setHeader('set-cookie',['between_session=fake; Path=/; Secure; HttpOnly', 'test=456; Secure; HttpOnly'])
    if (req.url === '/terms') res.writeHead(308, { location: origin.origin + '/privacy' })
    if (req.url === '/about') res.writeHead(302, { location:'https://outside.invalid' })
    res.end('ok')
  })
  const origin = new URL(await listen(t, backend))
  const base = await listen(t, gateway({ origin }))
  function send(path, method='GET', headers={}, body='') {
    return new Promise((resolve, reject) => {
      const r = http.request(base, { path, method, headers:{host:new URL(publicSite).host, ...headers} }, res => {
        res.resume()
        res.once('end', () => resolve({status:res.statusCode, ...res.headers}))
      })
      r.on('error', reject)
      r.end(body)
    })
  }
  return {send, calls, origin}
}

test('MAX launch, JSON login, journal read & write, subscription',async t=>{
  const {send,calls,origin} = await setup(t)
  const headers = {origin: publicSite, 'x-max-init-data':'signed', 'x-journal-cache':'v42',
    'x-forwarded-host':'bad.invalid', 'cookie':'other=1; between_session=fake', authorization:'bad' }
  assert.equal((await send('/?tab=subscribe')).status,200)
  assert.equal(calls[0].path,'/journal?tab=subscribe')
  for (const [path,method] of [['account/max','POST'], ['journal','GET'], ['journal','PUT'], ['subscription','POST']]) {
    const body = method === 'GET' ? '' : JSON.stringify({ initData:'test' })
    const response = await send('/api/'+path,method,headers,body)
    assert.equal(response.status,200)
    assert.deepEqual(response['set-cookie'],['between_session=fake; Path=/; Secure; HttpOnly'])
    assert.match(response['cache-control'],/no-store/)
    const seen = calls.at(-1)
    assert.equal(seen.body,body)
    assert.equal(seen.method,method)
    assert.equal(seen.headers.host,origin.host)
    assert.equal(seen.headers.origin,origin.origin)
    assert.equal(seen.headers.cookie,'between_session=fake')
    assert.equal(seen.headers['x-max-init-data'],'signed')
    assert.equal(seen.headers['x-journal-cache'],'v42')
    assert.equal(seen.headers['x-forwarded-host'],undefined)
    assert.equal(seen.headers.authorization,undefined)
  }
  assert.equal(calls.length,5)
})
test('no secrets on assets, local redirects, no cross-site redirects',async t=>{
  const {send,calls}=await setup(t)
  const asset = await send('/_next/static/chunks/%5Bhash%5D.js','GET',{cookie:'between_session=fake','x-max-init-data':'secret'})
  assert.equal(asset.status,200)
  assert.equal(asset['set-cookie'],undefined)
  assert.equal(calls[0].headers.cookie,undefined)
  assert.equal(calls[0].headers['x-max-init-data'],undefined)
  assert.equal((await send('/terms')).location,publicSite+'/privacy')
  assert.equal((await send('/about')).status,502)
})
test('deny cron, webhooks, foreign origins, alternate hosts and traversal',async t=>{
  const {send,calls}=await setup(t)
  for(const path of ['/api/subscription','/api/analytics','/api/max/webhook','/api/telegram/webhook',
      '/api/sbp/webhook','//outside.invalid','/fonts/../api/subscription','/fonts/%2e%2e/api/subscription']) {
    assert.ok((await send(path)).status>=400)
  }
  assert.equal((await send('/api/journal','PUT',{origin:'https://feelbetween.app'})).status,403)
  assert.equal((await send('/api/subscription','POST')).status,403)
  assert.equal((await send('/journal','GET',{host:'bad.invalid'})).status,421)
  assert.equal((await send('/healthz')).status,200)
  assert.equal(calls.length,0)
})
