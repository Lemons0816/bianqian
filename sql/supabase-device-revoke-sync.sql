-- ============================================================
-- 便签 · 让「网页端解绑」真正作用到手环 / 桌面端
-- 在 Supabase SQL Editor 里整段执行一次即可（幂等，可重复运行）。
--
-- 背景：网页端点「解绑」只是 update devices.revoked_at，
-- 手环的 device_todos() 在 token 失效后只会返回空数组（不报错），
-- 所以手环分不清「云端没数据」和「自己被解绑」，看起来毫无反应。
-- 本脚本新增一个只读探针，让设备自查状态后自动退出到绑定页。
-- ============================================================

-- 1) 设备状态探针：ok / revoked / missing
create or replace function public.device_status(p_token text)
returns text
language sql
security definer
set search_path = public
stable
as $$
  select case
    when exists (
      select 1 from public.devices
       where token = p_token and revoked_at is null
    ) then 'ok'
    when exists (
      select 1 from public.devices where token = p_token
    ) then 'revoked'
    else 'missing'
  end;
$$;
grant execute on function public.device_status(text) to anon, authenticated;

-- 2) 刷新 PostgREST schema 缓存，避免刚建完短时间报 404 / PGRST202
notify pgrst, 'reload schema';
