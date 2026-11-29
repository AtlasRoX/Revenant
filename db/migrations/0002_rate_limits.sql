-- Per-IP fixed-window rate limits (security.md). No in-memory state.
-- ip holds HMAC-SHA-256(client ip, RATE_LIMIT_SECRET) as hex, never the raw address.
create table if not exists rate_limits (
  ip           text        not null,
  bucket       text        not null,                -- 'lookup', 'jobs', 'seance', 'mcp'
  window_start timestamptz not null,
  count        int         not null default 0,
  primary key (ip, bucket, window_start)
);

-- Counts one hit and reports whether it is allowed.
-- Called as: select * from hit_rate_limit($1, $2, $3, $4)
-- No security definer and no RLS: only server code holds DATABASE_URL.
create or replace function hit_rate_limit(
  p_ip text,
  p_bucket text,
  p_limit int,
  p_window_seconds int
)
returns table (allowed boolean, retry_after_seconds int)
language plpgsql
as $$
declare
  v_window_start timestamptz;
  v_count int;
begin
  if p_window_seconds is null or p_window_seconds <= 0 then
    raise exception 'p_window_seconds must be positive';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'p_limit must be at least 1';
  end if;

  v_window_start := to_timestamp(
    (floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds)::double precision
  );

  insert into rate_limits as r (ip, bucket, window_start, count)
  values (p_ip, p_bucket, v_window_start, 1)
  on conflict (ip, bucket, window_start) do update set count = r.count + 1
  returning r.count into v_count;

  delete from rate_limits as old
  where old.ip = p_ip
    and old.bucket = p_bucket
    and old.window_start < now() - interval '1 day';

  allowed := v_count <= p_limit;
  if allowed then
    retry_after_seconds := 0;
  else
    retry_after_seconds := greatest(
      1,
      ceil(extract(epoch from (v_window_start + make_interval(secs => p_window_seconds) - now())))::int
    );
  end if;
  return next;
end;
$$;
