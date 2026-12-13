// 便签同步 · 快应用配置
// 这里只放「项目地址 + 公开密钥」，不再保存任何账号密码。
// 手环在「设置」页输入网页端生成的 8 位绑定码，换取一个设备 token；
// 之后所有读写都由带 token 校验的云端函数按"生成短码时那个账号"隔离。
export default {
  url: 'https://qytvkhagyhkilvugwfts.supabase.co',
  anonKey: 'sb_publishable_kXqGkf6763UaxjkLMSNvIg_7r3czo7t',
  deviceId: 'quickapp',
  // —— 真机联网中转（手环只发 http，Supabase 只收 https）——
  // Cloudflare Worker 中转已部署在 bianqian.dpdns.org/rpc/*（见 cloudflare-supabase-proxy.js）：
  // 手环发 http://bianqian.dpdns.org/rpc/...，Worker 去掉 /rpc 转发到 Supabase https。
  // 若中转尚未部署，先把 useProxy 改回 false（此时走直连 https，模拟器/支持 https 的环境可用）。
  useProxy: true,
  proxyUrl: 'http://bianqian.dpdns.org/rpc'
}
