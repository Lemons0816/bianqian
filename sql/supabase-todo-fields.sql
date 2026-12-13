-- ============================================================
-- 便签 · 待办字段扩展（名称 / 优先级 / 截止日期）
-- 在 Supabase SQL Editor 整段执行；幂等，可重复运行。
--
-- 顺序很重要：
--   1) 先跑本脚本（加列 + 重建手环 RPC）
--   2) 再换手环新 rpk / 重新部署网页 / 换桌面包
-- 否则新端会因找不到新列/新函数而报错。
-- ============================================================

-- 1) 新增三列（title=名称，priority=0低/1中/2高，due_date=ISO 日期字符串）
alter table public.todos add column if not exists title     text;
alter table public.todos add column if not exists priority  integer not null default 0;
alter table public.todos add column if not exists due_date  text;

-- 2) 手环拉取：返回值新增 title / priority / due_date
--    注意：RETURNS TABLE 的列发生变化，PostgreSQL 不允许 create or replace，
--    必须先 drop 再 create，否则报 "cannot change return type of existing function"。
drop function if exists public.device_todos(text);
create function public.device_todos(p_token text)
returns table (
  id        uuid,
  text      text,
  title     text,
  priority  integer,
  due_date  text,
  done      boolean,
  "position" integer
)
language sql security definer set search_path = public stable
as $$
  select t.id,
         t.text,
         coalesce(t.title, t.text) as title,
         coalesce(t.priority, 0)   as priority,
         t.due_date                as due_date,
         t.done,
         t."position"
    from public.todos t
   where t.user_id = public.device_user(p_token)
   order by t."position" asc, t.id asc;
$$;
grant execute on function public.device_todos(text) to anon, authenticated;

-- 3) 手环新增：带名称/优先级/截止日期（新函数名，保留旧 device_add 不破坏兼容）
create or replace function public.device_add_full(
  p_token    text,
  p_id       uuid,
  p_text     text,
  p_position integer,
  p_title    text,
  p_priority integer,
  p_due      text
)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  insert into public.todos (id, user_id, text, title, priority, due_date, done, "position", device_source)
  values (
    p_id, uid,
    coalesce(p_text, ''),
    coalesce(p_title, p_text),
    coalesce(p_priority, 0),
    nullif(p_due, ''),
    false,
    coalesce(p_position, 0),
    'quickapp'
  );
end $$;
grant execute on function public.device_add_full(text, uuid, text, integer, text, integer, text) to anon, authenticated;

-- 4) 通知 PostgREST 刷新 schema 缓存
notify pgrst, 'reload schema';
