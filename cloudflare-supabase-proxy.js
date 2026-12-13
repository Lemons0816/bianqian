// ============================================================
//  Cloudflare Worker：把 http 请求转发到 Supabase 的 https
//  用途：小米手环快应用只能发 http，而 Supabase 只收 https，
//        本 Worker 作为中间层，手环发 http → 这里转 https。
//
//  部署（在 Cloudflare 后台，你自己的账号里，bianqian.dpdns.org 这个
//  域本身就在你的 Cloudflare  zone 里，因为网页端用的是 Cloudflare Pages
//  自定义域，必须先把域加进你自己的 CF 才能绑 Pages）：
//
//  1. Workers & Pages → 新建 / 选一个 Worker → 粘贴本文件 → 部署。
//  2. 加一条 Worker 路由（Routes）：
//        bianqian.dpdns.org/rpc/*
//     指向这个 Worker。这样只有 /rpc/* 走 Worker，网页 PWA 其余路径不受影响。
//  3. 关键：SSL/TLS → 边缘证书 里「Always Use HTTPS」是全局开的，
//     手环的 http 会被 301 跳回 https 又失败。所以再加一条：
//        Page Rules（或 Rules → Configuration Rules）→
//        匹配  bianqian.dpdns.org/rpc/*
//        设置  Always Use HTTPS = Off
//     这样 /rpc 这个路径允许 http，其余路径仍强制 https（网页不受影响）。
//  4. 手环 config.js 设  useProxy=true、proxyUrl='http://bianqian.dpdns.org/rpc'
//     重新打包 rpk 即可。手环请求会变成
//        http://bianqian.dpdns.org/rpc/rest/v1/rpc/<name>
//     Worker 去掉 /rpc 前缀后转发到 Supabase。
//
//  备选（若不想和网页共用域名）：新建子域 api.bianqian.dpdns.org 绑到
//  这个 Worker（Custom Domains 会自动建 DNS），把本文件 PREFIX 改成 ''，
//  config.js 的 proxyUrl 改成 'http://api.bianqian.dpdns.org'，并对该子域
//  关掉 Always Use HTTPS。两种写法本文件都兼容。
//
//  安全：anon key 写在服务端，Worker 收到请求后用服务端常量覆盖 apikey，
//        手环不再明文带 key 走 http 蓝牙链路（虽然手环本身也有，但更稳妥）。
// ============================================================

const SUPABASE_URL = 'https://qytvkhagyhkilvugwfts.supabase.co'
const ANON_KEY = 'sb_publishable_kXqGkf6763UaxjkLMSNvIg_7r3czo7t'

// 部署在 bianqian.dpdns.org/rpc/* 时填 '/rpc'；
// 若部署在独立子域（如 api.bianqian.dpdns.org）则改成 ''。
const PREFIX = '/rpc'

// 只允许 Supabase 的数据接口路径，避免中转被滥用
const ALLOWED = (p) => p.startsWith('/rest/v1/') || p.startsWith('/auth/v1/')

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
}

export default {
  async fetch(request) {
    const url = new URL(request.url)

    // 去掉前缀（如果有），得到真正要转发给 Supabase 的路径
    let path = url.pathname
    if (PREFIX && path.startsWith(PREFIX)) {
      path = path.slice(PREFIX.length) || '/'
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS })
    }

    if (!ALLOWED(path)) {
      return new Response('bad path', { status: 404 })
    }

    // 目标：Supabase https，保留原路径与查询参数
    const target = SUPABASE_URL + path + url.search

    const headers = new Headers(request.headers)
    headers.delete('host')
    // 用服务端 key 覆盖（手环传来的忽略），更安全
    headers.set('apikey', ANON_KEY)
    headers.set('Authorization', 'Bearer ' + ANON_KEY)

    const init = {
      method: request.method,
      headers,
      // GET/HEAD 无 body
      body: (request.method === 'GET' || request.method === 'HEAD')
        ? undefined
        : request.body
    }

    try {
      const resp = await fetch(target, init)
      const out = new Headers(resp.headers)
      for (const k in CORS) out.set(k, CORS[k])
      return new Response(resp.body, { status: resp.status, headers: out })
    } catch (e) {
      return new Response('upstream error: ' + e.message, { status: 502 })
    }
  }
}
