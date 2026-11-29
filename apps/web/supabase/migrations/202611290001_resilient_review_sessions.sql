create table public.review_resume_sessions (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.reviews(id) on delete cascade,
  secret_hash text not null unique,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);

create index review_resume_sessions_review_id_idx
  on public.review_resume_sessions(review_id);

alter table public.review_resume_sessions enable row level security;

insert into public.review_resume_sessions (review_id, secret_hash)
select id, resume_secret_hash
from public.reviews
where resume_secret_hash is not null
on conflict (secret_hash) do nothing;

comment on table public.review_resume_sessions is
  'Multiple long-lived browser credentials for one durable draft. Recovering a draft no longer invalidates another tab or preview origin.';
