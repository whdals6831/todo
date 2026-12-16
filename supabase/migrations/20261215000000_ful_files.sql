-- FUL 메모 첨부파일: 목록은 fuls.files 에 ([{name, path, size}]), 파일은 Storage 의 비공개 attachments 통에 "본인 id/..." 로 둔다
alter table public.fuls add column if not exists files jsonb;

insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 20971520)
on conflict (id) do nothing;

create policy "본인 첨부 보기" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "본인 첨부 올리기" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "본인 첨부 지우기" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
