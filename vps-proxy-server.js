// ============================================================
//  VPS 中转服务器：监听 80 端口 http，转发到 Supabase 的 https
//  用途：同 Cloudflare Worker，但跑在你自己的云服务器上。
//        适合没有 Cloudflare 自定义域名、但有 VPS 的情况。
//
//  部署步骤：
//  1. 服务器装好 Node.js（>=16）。
//  2. 把本文件传上去，运行：  node vps-proxy-server.js
//     （建议用 pm2 常驻：  npm i -g pm2 && pm2 start vps-proxy-server.js）
//  3. 确保服务器 80 端口对外可访问（防火墙/安全组放行 TCP 80）。
//  4. 把 config.js 的 url 改成 http://你的服务器IP或域名 后重新打包 rpk。
//
//  安全：anon key 写在服务端，中转用服务端常量覆盖，手环不再明文带 key。
//        仅放行 Supabase 数据接口路径，避免中转被滥用。
// ============================================================

const http = require('http')
const https = require('https')

const SUPABASE_HOST = 'qytvkhagyhkilvugwfts.supabase.co'
const ANON_KEY = 'sb_publishable_kXqGkf6763UaxjkLMSNvIg_7r3czo7t'
const PORT = process.env.PORT || 80

function allowed(p) {
  return p.startsWith('/rest/v1/') || p.startsWith('/auth/v1/')
}

const server = http.createServer((req, res) => {
  if (!allowed(req.url)) {
    res.writeHead(404, { 'Content-Type': 'text/plain' })
    res.end('bad path')
    return
  }

  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const body = chunks.length ? Buffer.concat(chunks) : null
    const opts = {
      hostname: SUPABASE_HOST,
      port: 443,
      path: req.url,
      method: req.method,
      headers: {
        // 透传必要头，覆盖 host 与 key
        'content-type': req.headers['content-type'] || 'application/json',
        'apikey': ANON_KEY,
        'authorization': 'Bearer ' + ANON_KEY,
        'user-agent': 'bianqian-proxy/1.0'
      }
    }

    const upstream = https.request(opts, (up) => {
      res.writeHead(up.statusCode || 502, {
        'content-type': up.headers['content-type'] || 'application/json',
        'access-control-allow-origin': '*'
      })
      up.pipe(res)
    })

    upstream.on('error', (e) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' })
      res.end('upstream error: ' + e.message)
    })

    if (body) upstream.write(body)
    upstream.end()
  })
})

server.listen(PORT, () => {
  console.log('[bianqian-proxy] listening on http://0.0.0.0:' + PORT)
})
