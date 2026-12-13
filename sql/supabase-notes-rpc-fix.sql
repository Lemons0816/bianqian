-- ============================================================
-- 便签 · 补齐手环写操作 RPC（只需在 Supabase SQL Editor 跑一次）
-- 现象：device_note_upsert / device_note_delete 缺失（手环能拉便签但不能保存/删除）
-- 本文件幂等，可重复执行；执行成功提示 Success. No rows returned
-- ============================================================

-- 5) 手环：新建 / 编辑（同一函数 upsert，按 id 覆盖，且只能改自己的）
create or replace function public.device_note_upsert(
  p_token text, p_id uuid, p_title text, p_content text, p_position integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  insert into public.notes (id, user_id, title, content, "position", device_source, updated_at)
  values (p_id, uid, coalesce(p_title, ''), coalesce(p_content, ''),
          coalesce(p_position, 0), 'quickapp', now())
  on conflict (id) do update
     set title = excluded.title,
         content = excluded.content,
         "position" = excluded."position",
         device_source = 'quickapp',
         updated_at = now()
   where public.notes.user_id = uid;
end $$;
grant execute on function public.device_note_upsert(text, uuid, text, text, integer) to anon, authenticated;

-- 6) 手环：删除
create or replace function public.device_note_delete(p_token text, p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  delete from public.notes where id = p_id and user_id = uid;
end $$;
grant execute on function public.device_note_delete(text, uuid) to anon, authenticated;

-- 让 PostgREST 立即刷新函数缓存（否则刚建的函数可能要等一会儿才生效）
notify pgrst, 'reload schema';
