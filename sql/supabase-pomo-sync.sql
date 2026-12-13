-- ============================================================
-- 便签 · 番茄钟三端同步表（在 Supabase 的 SQL Editor 里整段执行）
-- 作用：网页 PWA / Windows 桌面端 / 手环 共用同一份番茄钟数据：
--       ① 专注统计（今日 / 历史分钟）
--       ② 当前计时状态（模式分钟、类型、剩余秒、是否运行、开始时间戳）
-- 幂等：可重复执行，不会因表/策略/发布已存在而报错。
-- ============================================================

create table if not exists public.pomo_state (
  user_id       uuid        primary key references auth.users (id) on delete cascade,
  min           integer     not null default 25,      -- 当前设定时长（分钟）
  kind          text        not null default 'focus', -- focus=专注 / break=休息
  left_sec      integer     not null default 1500,    -- 剩余秒数
  running       boolean     not null default false,   -- 是否正在计时
  started_at    bigint,                               -- 本次开始的时间戳（毫秒），暂停时为空
  day           text,                                 -- 今日专注对应的日期 YYYY-MM-DD
  today_min     integer     not null default 0,       -- 今日专注分钟
  history_min   integer     not null default 0,       -- 历史专注分钟
  last_min      integer     not null default 0,       -- 最近一次结算分钟（界面提示）
  updated_at    timestamptz not null default now(),
  device_source text                                  -- 最后写入来自哪端（仅展示）
);

-- 行级安全：每个人只能看/改自己的那一行
alter table public.pomo_state enable row level security;

drop policy if exists "own_pomo_state" on public.pomo_state;
create policy "own_pomo_state"
  on public.pomo_state
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Realtime：一端改了，另一端立刻收到（网页桌面实时同步）
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pomo_state'
  ) then
    execute 'alter publication supabase_realtime add table public.pomo_state';
  end if;
end $$;

alter table public.pomo_state replica identity full;

-- updated_at 自动刷新
create or replace function public.pomo_touch_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists pomo_state_touch on public.pomo_state;
create trigger pomo_state_touch
  before update on public.pomo_state
  for each row execute function public.pomo_touch_updated_at();
