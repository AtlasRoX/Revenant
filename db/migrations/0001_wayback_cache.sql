-- Cache of every Wayback response (wayback-etiquette.md).
-- The body lives in the private Vercel Blob store; body_ref is its Blob URL
-- and is never sent to the browser (security.md).
create table if not exists wayback_cache (
  key          text primary key,                   -- sha256(request url), hex
  request_url  text        not null,
  status       int         not null check (status between 200 and 599),  -- 2xx or 404
  content_type text,                               -- real media type; the blob itself is octet-stream
  final_url    text        not null,               -- after archive.org redirects
  body_ref     text        not null,               -- private Vercel Blob URL
  fetched_at   timestamptz not null default now()
);
