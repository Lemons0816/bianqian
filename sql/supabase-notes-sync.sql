-- ============================================================
-- 便签 · 三端云同步（在 Supabase SQL Editor 里整段执行）
-- 让 桌面 / 网页 / 手环 共用同一份「便签」笔记（与待办清单相互独立）
-- 幂等：可重复执行。执行成功提示 Success. No rows returned
-- ============================================================

-- 1) 便签表：一条便签 = 标题 + 正文
create table if not exists public.notes (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users (id) on delete cascade,
  title         text        not null default '',
  content       text        not null default '',
  "position"    integer     not null default 0,
  device_source text,
  updated_at    timestamptz not null default now()
);

create index if not exists notes_user_idx on public.notes (user_id, "position");

-- 2) 行级安全：每个人只能看/改自己的便签
alter table public.notes enable row level security;

drop policy if exists "own_notes" on public.notes;
create policy "own_notes"
  on public.notes
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 3) Realtime（幂等加入发布），DELETE 事件需要 replica identity full
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notes'
  ) then
    execute 'alter publication supabase_realtime add table public.notes';
  end if;
end $$;

alter table public.notes replica identity full;

-- 4) 手环：拉取全部便签（updated_at 转成本地可读文本，避免固件解析时区）
create or replace function public.device_notes(p_token text)
returns table (id uuid, title text, content text, "position" integer, updated_at text)
language sql security definer set search_path = public stable
as $$
  select n.id,
         coalesce(n.title, '')   as title,
         coalesce(n.content, '') as content,
         n."position",
         to_char(n.updated_at, 'MM.DD HH24:MI') as updated_at
    from public.notes n
   where n.user_id = public.device_user(p_token)
   order by n."position" asc, n.updated_at desc;
$$;
grant execute on function public.device_notes(text) to anon, authenticated;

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
