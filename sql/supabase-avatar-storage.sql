-- ============================================================
-- 便签 · 头像存储桶（跨设备同步头像）
-- 在 Supabase SQL Editor 整段执行；幂等，可重复运行。
--
-- 作用：建一个公开读的 avatars 桶，用户只能在自己 user_id 目录下
--       上传/覆盖/删除头像；图片地址存进账号的 user_metadata.avatar_url，
--       换设备登录后自动拉回同一张头像。
-- ============================================================

-- 1) 创建存储桶（public=true 表示可用公开 URL 直接访问，便于 <img> 加载）
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do update set public = true;

-- 2) 行级策略：所有人可读；写/改/删仅限自己 user_id 目录
drop policy if exists "avatars_read"   on storage.objects;
drop policy if exists "avatars_insert" on storage.objects;
drop policy if exists "avatars_update" on storage.objects;
drop policy if exists "avatars_delete" on storage.objects;

create policy "avatars_read" on storage.objects
  for select using (bucket_id = 'avatars');

create policy "avatars_insert" on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "avatars_update" on storage.objects
  for update using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "avatars_delete" on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
