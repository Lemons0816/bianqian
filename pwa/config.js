// 与 PC 端便签（main.js / sync.js）、手环端 Vela 应用（vela-bianqian）共用同一个 Supabase 项目与账号。
// 下面两项是「发布密钥 / anon key」，本身设计为可公开、靠 RLS 行级权限保护数据安全，可放心放在前端。
window.APP_CONFIG = {
  SUPABASE_URL: "https://qytvkhagyhkilvugwfts.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_kXqGkf6763UaxjkLMSNvIg_7r3czo7t",

  // 多账号时代不再预填旧的共享账号：避免误登共享号，导致网页/桌面/手环
  // 两端其实连的是不同清单（表现为"删了还在"、"改了不同步"）。
  // 密码从不硬编码在前端，首次打开手动输入一次，之后会话缓存在本机。
  DEFAULT_EMAIL: "",

  // 设备来源标记，写进 todos.device_source，方便在 PC 端区分是哪端改的。
  DEVICE_SOURCE: "web-pwa"
};
