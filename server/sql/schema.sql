-- Chat With Your Documents: database schema.
-- Run this whole file once in Supabase: Dashboard -> SQL Editor -> New query -> Run.
-- It is safe to re-run.

-- 1. pgvector extension (stores embeddings and does similarity search)
create extension if not exists vector with schema extensions;

-- 2. Documents: one row per uploaded file version
create table if not exists public.documents (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null,
  version      int  not null default 1,
  status       text not null default 'processing'
               check (status in ('processing', 'ready', 'failed')),
  storage_path text not null,
  page_count   int,
  created_at   timestamptz not null default now(),
  unique (user_id, name, version)
);

create index if not exists documents_user_name_idx on public.documents (user_id, name);

-- 2a. File size and chunk count, shown in the document list. Added after launch, so existing
--     rows are back-filled from Storage (file size) and the chunks table. Safe to re-run.
alter table public.documents add column if not exists size_bytes  bigint;
alter table public.documents add column if not exists chunk_count int;

-- 3. Chunks: pieces of a document's text, each with its location and embedding.
--    location is human-readable and used in citations: "page 3" (PDF/TXT/MD),
--    "rows 51–100" (CSV), or a top-level JSON path such as "$.users".
create table if not exists public.chunks (
  id          bigint generated always as identity primary key,
  document_id uuid not null references public.documents (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  content     text not null,
  location    text not null,
  chunk_index int  not null,
  embedding   extensions.vector(768) not null
);

-- 3a. Migration for databases created before CSV/JSON support:
--     replace the old integer `page` column with `location` ("page N"). Does nothing on new databases.
alter table public.chunks add column if not exists location text;
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'chunks' and column_name = 'page'
  ) then
    update public.chunks set location = 'page ' || page where location is null;
    alter table public.chunks drop column page;
  end if;
end $$;
alter table public.chunks alter column location set not null;

create index if not exists chunks_document_id_idx on public.chunks (document_id);
create index if not exists chunks_user_id_idx on public.chunks (user_id);

-- HNSW index for fast cosine-similarity search
create index if not exists chunks_embedding_idx
  on public.chunks using hnsw (embedding extensions.vector_cosine_ops);

-- 3a-2. Back-fill size_bytes and chunk_count for documents uploaded before 2a.
update public.documents d
set size_bytes = (o.metadata->>'size')::bigint
from storage.objects o
where o.bucket_id = 'documents' and o.name = d.storage_path and d.size_bytes is null;

update public.documents d
set chunk_count = (select count(*) from public.chunks c where c.document_id = d.id)
where d.status = 'ready' and d.chunk_count is null;

-- 3b. Table privileges. Newer Supabase projects don't grant these automatically.
--     service_role (the Express server) gets full access; signed-in users get read-only
--     access, further limited to their own rows by the RLS policies below. anon gets nothing.
grant usage on schema public to service_role, authenticated;
grant select, insert, update, delete on public.documents, public.chunks to service_role;
grant select on public.documents, public.chunks to authenticated;

-- 4. Row Level Security
-- The Express server uses the service-role key (which bypasses RLS) and always
-- filters by user_id itself. RLS is the second safety net: with the public
-- anon key, a signed-in user can only READ their own rows and cannot write.
alter table public.documents enable row level security;
alter table public.chunks    enable row level security;

drop policy if exists "Users read own documents" on public.documents;
create policy "Users read own documents" on public.documents
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Users read own chunks" on public.chunks;
create policy "Users read own chunks" on public.chunks
  for select to authenticated
  using (user_id = (select auth.uid()));

-- 5. Similarity search, limited to one user's latest ready version of each document.
--    Similarity = 1 - cosine distance (1.0 = identical meaning).
--    Dropped first because Postgres can't change a function's return columns in place.
drop function if exists public.match_chunks(extensions.vector, uuid, int);
create function public.match_chunks(
  query_embedding extensions.vector(768),
  match_user_id   uuid,
  match_count     int default 5
)
returns table (
  id            bigint,
  document_id   uuid,
  document_name text,
  location      text,
  content       text,
  similarity    float
)
language sql
stable
set search_path = public, extensions
-- Keep scanning the index until enough rows survive the user_id filter
-- (otherwise HNSW can return fewer than match_count results).
set hnsw.iterative_scan = 'relaxed_order'
as $$
  with latest as (
    select distinct on (d.name) d.id, d.name
    from documents d
    where d.user_id = match_user_id
      and d.status = 'ready'
    order by d.name, d.version desc
  )
  select
    c.id,
    c.document_id,
    l.name as document_name,
    c.location,
    c.content,
    1 - (c.embedding <=> query_embedding) as similarity
  from chunks c
  join latest l on l.id = c.document_id
  where c.user_id = match_user_id
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

-- Only the server (service role) may call match_chunks.
revoke execute on function public.match_chunks(extensions.vector, uuid, int) from public, anon, authenticated;
grant  execute on function public.match_chunks(extensions.vector, uuid, int) to service_role;

-- 6. Private storage bucket: 20 MB max, PDF / TXT / MD / CSV / JSON / HTML / DOCX only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'documents', 'documents', false, 20971520,
  array[
    'application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json', 'text/html',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Signed-in users may upload and read files only inside their own folder: {user_id}/...
-- (Deletes are done by the server.)
drop policy if exists "Users upload to own folder" on storage.objects;
create policy "Users upload to own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users read own folder" on storage.objects;
create policy "Users read own folder" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
