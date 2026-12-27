-- Editorial publication only. No path to worker events, delivery or member data.
-- Apply once as postgres. The web server reads through its existing pool.
create table alpha_intelligence.bulletins (
  slug text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) between 4 and 96),
  severity text not null check (severity in ('high','critical')),
  en jsonb not null, ar jsonb not null, he jsonb not null,
  sources text[] not null,
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  check (updated_at >= published_at),
  check (cardinality(sources) between 1 and 5 and array_ndims(sources)=1 and array_lower(sources,1)=1
    and array_position(sources,null) is null and array_to_string(sources,'') !~ '[[:space:]<>@\\]'
    and array_to_string(sources,' ') ~ '^https://[^ ]+( https://[^ ]+){0,4}$'
    and length(array_to_string(sources,' ')) <= 10000 and octet_length(sources[1]) <= 1600
    and octet_length(en->>'title') <= 700),
  check (jsonb_typeof(en) = 'object' and jsonb_typeof(ar) = 'object' and jsonb_typeof(he) = 'object'),
  check (en ?& array['title','summary','impact','result'] and ar ?& array['title','summary','impact','result']
    and he ?& array['title','summary','impact','result']),
  check (octet_length(en::text) + octet_length(ar::text) + octet_length(he::text) <= 48000)
);
alter table alpha_intelligence.bulletins enable row level security;
revoke all on alpha_intelligence.bulletins from public, anon, authenticated, service_role, alpha_intelligence_worker;
create index bulletins_recent on alpha_intelligence.bulletins(updated_at desc, slug) where withdrawn_at is null;
create unique index bulletins_source_title on alpha_intelligence.bulletins((sources[1]),(lower(en->>'title'))) where withdrawn_at is null;
