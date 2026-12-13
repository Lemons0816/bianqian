-- ============================================================
-- 便签 · 云同步 数据表结构（在 Supabase 的 SQL Editor 里整段执行）
-- 作用：让 Windows 电脑 / 安卓手机 / iPhone 共用同一份待办清单
-- ============================================================

-- 待办事项表。每个用户(账号)一份清单。
create table if not exists public.todos (
  id            uuid        primary key default gen_random_uuid(),
  user_id       uuid        not null references auth.users (id) on delete cascade,
  text          text        not null,
  done          boolean     not null default false,
  position      integer     not null default 0,   -- 排序用，越小越靠前
  device_source text,                             -- 最后编辑来自哪台设备（仅展示）
  updated_at    timestamptz not null default now()
);

create index if not exists todos_user_idx on public.todos (user_id, position);

-- 行级安全：每个人只能看/改自己的数据
alter table public.todos enable row level security;

drop policy if exists "own_todos" on public.todos;
create policy "own_todos"
  on public.todos
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 开启 Realtime，手机/电脑才能"对方一改，这边立刻变"
-- 幂等写法：整段 SQL 可重复执行，不会因为表已在发布里而报错中断。
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'todos'
  ) then
    execute 'alter publication supabase_realtime add table public.todos';
  end if;
end $$;

-- 关键：DELETE 事件默认只广播主键，带 user_id 过滤器的订阅会收不到删除事件；
-- 设为 FULL 后旧行包含全部列，Realtime 才能按 RLS 正确投递删除事件。
alter table public.todos replica identity full;

-- 可选：让 updated_at 在更新时自动刷新（防止客户端时钟不一致）
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists todos_touch on public.todos;
create trigger todos_touch
  before update on public.todos
  for each row execute function public.touch_updated_at();

-- ============================================================
-- 手环端专用：只改「完成状态」的 RPC
-- 为什么要它：小米 Vela 的 @system.fetch 不支持 PATCH 方法
-- （官方只支持 OPTIONS/GET/HEAD/POST/PUT/DELETE/TRACE/CONNECT），
-- 用 PATCH 会让手环上的应用直接崩溃。所以手环改用 POST 调这个函数。
-- 这段可以单独重复执行，不会报错。
-- ============================================================
create or replace function public.set_todo_done(p_id uuid, p_done boolean)
returns void
language sql
as $$
  update public.todos
     set done = p_done,
         updated_at = now()
   where id = p_id;
$$;

-- 允许登录用户（含 anon 角色拿着用户 token）调用；RLS 仍然生效，只能改自己的数据
grant execute on function public.set_todo_done(uuid, boolean) to anon, authenticated;
