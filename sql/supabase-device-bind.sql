-- ============================================================
-- 便签 · 手环设备绑定（8 位短码）+ 三端完成状态实时同步
-- 在 Supabase SQL Editor 里整段执行，可重复运行（幂等）。
--
-- 设计：手环不保存任何账号密码。网页端登录哪个账号，就生成一个绑定码；
-- 手环输入短码换取一个「设备 token」，之后所有读写都通过带 token 校验的
-- SECURITY DEFINER 函数进行，函数内部按 token 对应的 user_id 过滤，
-- 因此手环只能操作"生成短码时那个账号"的数据，todos 原有 RLS 完全不动。
-- ============================================================

-- 0) 待办字段扩展（名称 / 优先级 / 截止日期）。全新安装时一并建好。
alter table public.todos add column if not exists title     text;
alter table public.todos add column if not exists priority  integer not null default 0;
alter table public.todos add column if not exists due_date  text;

-- 1) Realtime：任意一端改动后立刻推送给另外两端（DELETE 事件必须 replica identity full）
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'todos'
  ) then
    execute 'alter publication supabase_realtime add table public.todos';
  end if;
end $$;
alter table public.todos replica identity full;

-- 2) 设备表：一个 token 对应一个账号，可随时撤销
create table if not exists public.devices (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  token       text        not null unique,
  label       text        not null default '手环',
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);
create index if not exists devices_token_idx on public.devices (token);
alter table public.devices enable row level security;
drop policy if exists devices_own on public.devices;
create policy devices_own on public.devices
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 3) 短码表：8 位数字，5 分钟有效，一次性
create table if not exists public.device_codes (
  code        text        primary key,
  user_id     uuid        not null references auth.users(id) on delete cascade,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
alter table public.device_codes enable row level security;
drop policy if exists codes_own on public.device_codes;
create policy codes_own on public.device_codes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 4) 网页 / 桌面：生成绑定码（绑定当前登录账号，每个账号同时只有一个有效码）
create or replace function public.create_bind_code()
returns text
language plpgsql security definer set search_path = public
as $$
declare c text; i int;
begin
  if auth.uid() is null then raise exception '请先登录'; end if;
  c := '';
  for i in 1..10 loop
    c := lpad((floor(random() * 100000000))::bigint::text, 8, '0');
    exit when not exists (
      select 1 from public.device_codes where code = c and used_at is null
    );
  end loop;
  delete from public.device_codes where user_id = auth.uid();
  insert into public.device_codes (code, user_id, expires_at)
  values (c, auth.uid(), now() + interval '5 minutes');
  return c;
end $$;
grant execute on function public.create_bind_code() to authenticated;

-- 5) 手环：用短码换设备 token（anon 可调用，因为手环此时没有登录态）
create or replace function public.bind_device(p_code text)
returns text
language plpgsql security definer set search_path = public
as $$
declare uid uuid; t text;
begin
  select user_id into uid from public.device_codes
   where code = p_code and used_at is null and expires_at > now();
  if uid is null then raise exception '短码无效或已过期'; end if;
  update public.device_codes set used_at = now() where code = p_code;
  -- 用 PG 内置的 gen_random_uuid() 拼 token，不依赖 pgcrypto 的 gen_random_bytes
  t := replace((gen_random_uuid()::text || gen_random_uuid()::text), '-', '');
  insert into public.devices (user_id, token) values (uid, t);
  return t;
end $$;
grant execute on function public.bind_device(text) to anon, authenticated;

-- 6) 内部：token -> user_id（不直接暴露给客户端）
create or replace function public.device_user(p_token text)
returns uuid
language sql security definer set search_path = public stable
as $$
  select user_id from public.devices
   where token = p_token and revoked_at is null limit 1;
$$;
revoke all on function public.device_user(text) from public, anon, authenticated;

-- 7) 手环：拉取清单（返回列含 title/priority/due_date；列变化须 drop 再 create）
drop function if exists public.device_todos(text);
create function public.device_todos(p_token text)
returns table (id uuid, text text, title text, priority integer, due_date text, done boolean, "position" integer)
language sql security definer set search_path = public stable
as $$
  select t.id, t.text,
         coalesce(t.title, t.text) as title,
         coalesce(t.priority, 0)   as priority,
         t.due_date                as due_date,
         t.done, t."position"
    from public.todos t
   where t.user_id = public.device_user(p_token)
   order by t."position" asc, t.id asc;
$$;
grant execute on function public.device_todos(text) to anon, authenticated;

-- 8) 手环：点完成（只改 done，不覆盖其它端的文字/排序）
create or replace function public.device_set_done(p_token text, p_id uuid, p_done boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  update public.todos
     set done = p_done, updated_at = now(), device_source = 'quickapp'
   where id = p_id and user_id = uid;
end $$;
grant execute on function public.device_set_done(text, uuid, boolean) to anon, authenticated;

-- 9) 手环：新增 / 删除
create or replace function public.device_add(p_token text, p_id uuid, p_text text, p_position integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  insert into public.todos (id, user_id, text, done, "position", device_source)
  values (p_id, uid, p_text, false, coalesce(p_position, 0), 'quickapp');
end $$;
grant execute on function public.device_add(text, uuid, text, integer) to anon, authenticated;

-- 9.1) 手环：新增（带名称/优先级/截止日期）。独立函数名，不破坏旧 device_add。
create or replace function public.device_add_full(
  p_token text, p_id uuid, p_text text, p_position integer,
  p_title text, p_priority integer, p_due text)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  insert into public.todos (id, user_id, text, title, priority, due_date, done, "position", device_source)
  values (p_id, uid, coalesce(p_text, ''), coalesce(p_title, p_text), coalesce(p_priority, 0),
          nullif(p_due, ''), false, coalesce(p_position, 0), 'quickapp');
end $$;
grant execute on function public.device_add_full(text, uuid, text, integer, text, integer, text) to anon, authenticated;

create or replace function public.device_delete(p_token text, p_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare uid uuid;
begin
  uid := public.device_user(p_token);
  if uid is null then raise exception '设备未绑定或已解绑'; end if;
  delete from public.todos where id = p_id and user_id = uid;
end $$;
grant execute on function public.device_delete(text, uuid) to anon, authenticated;

-- 10) 网页 / 桌面：解绑全部手环（切换账号或退出登录前调用）
create or replace function public.revoke_devices()
returns void
language sql security definer set search_path = public
as $$
  update public.devices set revoked_at = now()
   where user_id = auth.uid() and revoked_at is null;
$$;
grant execute on function public.revoke_devices() to authenticated;

-- 11) 通知 PostgREST 立刻刷新 schema 缓存，避免新建函数短时间内仍报 PGRST202
notify pgrst, 'reload schema';
