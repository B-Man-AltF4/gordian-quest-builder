-- Gordian Quest Party Builder: community tables (run once in the Supabase SQL editor).
-- Requires Authentication -> Providers -> "Allow anonymous sign-ins" so every browser gets its own user id.

create table if not exists public.builds (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  author_id   uuid not null default auth.uid(),
  title       text not null check (char_length(title) between 3 and 80),
  author      text not null default 'Anonymous' check (char_length(author) <= 40),
  description text not null default '' check (char_length(description) <= 2000),
  heroes      text[] not null check (cardinality(heroes) between 1 and 10),   -- team (<=3) + optional bench (other heroes)
  data        jsonb not null check (pg_column_size(data) < 150000),            -- a full 10-hero late-game roster is ~70 KB of JSON
  tags        jsonb not null default '{}'::jsonb check (pg_column_size(tags) < 2000)   -- {complexity, modes[], difficulty[]}
);
alter table public.builds add column if not exists tags jsonb not null default '{}'::jsonb;
-- upgrades for tables created by an older version of this file (team + bench builds):
alter table public.builds drop constraint if exists builds_heroes_check;
alter table public.builds add constraint builds_heroes_check check (cardinality(heroes) between 1 and 10);
alter table public.builds drop constraint if exists builds_data_check;
alter table public.builds add constraint builds_data_check check (pg_column_size(data) < 150000);

-- Who can see a build: 'public' (listed in Community), 'unlisted' (anyone with the link, not listed),
-- 'private' (only the browser that published it). The author can switch at any time; votes and comments are kept.
alter table public.builds add column if not exists visibility text not null default 'public';
alter table public.builds drop constraint if exists builds_visibility_check;
alter table public.builds add constraint builds_visibility_check check (visibility in ('public', 'unlisted', 'private'));
alter table public.builds add column if not exists hidden boolean not null default false;   -- set by reports (see below)

-- true when a vote/comment target may be shown in public lists: curated ids (not uuids), public builds, or my own.
-- Keeps unlisted/private build ids out of vote_totals, comment_counts, votes and comments (so they cannot be found by listing).
create or replace function public.build_listed(bid text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when bid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then true
    else exists (select 1 from public.builds b where b.id = bid::uuid
                 and ((b.visibility = 'public' and not b.hidden) or b.author_id = auth.uid())) end
$$;
-- true when a build can be opened by its link: public or unlisted (and not hidden by reports), or my own.
create or replace function public.build_open(bid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.builds b where b.id = bid
                 and ((b.visibility <> 'private' and not b.hidden) or b.author_id = auth.uid()))
$$;

-- Word filter used by the guards below (kept in sync with web/js/moderation.js). Whole words, case-insensitive.
create or replace function public.text_is_clean(t text) returns boolean language sql immutable as $$
  select coalesce(t, '') !~* '\m(fuck\w*|shit\w*|cunt\w*|nigg\w*|fag|fags|faggot\w*|retard\w*|whore\w*|slut\w*|bitch\w*|rape|rapes|raped|rapist\w*|kys|porn\w*|cock|cocks|dick|dicks|pussy|nazi\w*)\M'
$$;

create table if not exists public.votes (
  build_id   text not null,                         -- curated build/team id or builds.id
  voter      uuid not null default auth.uid(),
  value      smallint not null check (value in (-1, 1)),
  created_at timestamptz not null default now(),
  primary key (build_id, voter)
);

create or replace view public.vote_totals as
  select build_id, sum(value)::int as score, count(*)::int as votes from public.votes where public.build_listed(build_id) group by build_id;

alter table public.builds enable row level security;
alter table public.votes  enable row level security;

drop policy if exists "builds readable" on public.builds;
create policy "builds readable"  on public.builds for select using ((visibility = 'public' and not hidden) or author_id = auth.uid());
drop policy if exists "builds insert own" on public.builds;
create policy "builds insert own" on public.builds for insert to authenticated with check (author_id = auth.uid());
drop policy if exists "builds delete own" on public.builds;
create policy "builds delete own" on public.builds for delete to authenticated using (author_id = auth.uid());

drop policy if exists "votes readable" on public.votes;
create policy "votes readable" on public.votes for select using (voter = auth.uid() or public.build_listed(build_id));
drop policy if exists "votes write own" on public.votes;
create policy "votes write own" on public.votes for all to authenticated using (voter = auth.uid()) with check (voter = auth.uid());

grant select on public.vote_totals to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Free-tier guard rails (Supabase free: 500 MB database). Stored (compressed) size: a 3-hero team is
-- ~4-6 KB, a team + 7 bench heroes ~10-20 KB. Two caps: 40,000 builds, and the builds table may not grow
-- past 400 MB (leaves room for votes, indexes and auth). Whichever comes first stops new publishes.
-- ---------------------------------------------------------------------------------------------
create index if not exists builds_author_idx on public.builds (author_id, created_at desc);

create or replace function public.builds_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare n int; last timestamptz;
begin
  if new.author_id is distinct from auth.uid() then
    raise exception 'you can only publish as yourself' using errcode = '42501';
  end if;
  select count(*), max(created_at) into n, last from public.builds where author_id = new.author_id;
  if n >= 25 then
    raise exception 'build limit reached: each player can publish 25 builds (delete one first)' using errcode = 'P0001';
  end if;
  if last is not null and last > now() - interval '20 seconds' then
    raise exception 'please wait a few seconds before publishing again' using errcode = 'P0001';
  end if;
  if (select count(*) from public.builds) >= 40000
     or pg_total_relation_size('public.builds') > 400 * 1024 * 1024 then
    raise exception 'the community database is full right now' using errcode = 'P0001';
  end if;
  if not public.text_is_clean(new.title || ' ' || new.author || ' ' || new.description || ' ' || new.data::text) then
    raise exception 'please remove offensive words from the title, name or notes' using errcode = 'P0001';
  end if;
  new.created_at := now();          -- clients cannot backdate
  new.hidden := false;
  return new;
end $$;

drop trigger if exists builds_guard on public.builds;
create trigger builds_guard before insert on public.builds for each row execute function public.builds_guard();

-- Authors may edit their own builds (title, author name, description, heroes, data, tags). Votes stay attached.
-- Ownership, id and created_at cannot change; every edit is stamped with updated_at; at most one edit per 5 s.
alter table public.builds add column if not exists updated_at timestamptz;
revoke update on public.builds from anon, authenticated;
grant update (title, author, description, heroes, data, tags, visibility) on public.builds to authenticated;
drop policy if exists "builds update own" on public.builds;
create policy "builds update own" on public.builds for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());

create or replace function public.builds_edit_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('gq.moderation', true) = 'on' then return new; end if;   -- hiding by reports is not an author edit
  if not public.text_is_clean(new.title || ' ' || new.author || ' ' || new.description || ' ' || new.data::text) then
    raise exception 'please remove offensive words from the title, name or notes' using errcode = 'P0001';
  end if;
  if old.updated_at is not null and old.updated_at > now() - interval '5 seconds' then
    raise exception 'please wait a few seconds before saving again' using errcode = 'P0001';
  end if;
  new.id := old.id; new.author_id := old.author_id; new.created_at := old.created_at;
  -- switching public / link only / private is not an edit of the build ("edited" date stays)
  new.updated_at := case when (new.title, new.author, new.description, new.heroes, new.data, new.tags)
    is not distinct from (old.title, old.author, old.description, old.heroes, old.data, old.tags) then old.updated_at else now() end;
  return new;
end $$;
drop trigger if exists builds_edit_guard on public.builds;
create trigger builds_edit_guard before update on public.builds for each row execute function public.builds_edit_guard();

-- deleting a build also removes its votes (votes.build_id is text so curated ids can be voted on too; no FK)
create or replace function public.builds_cleanup_votes() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.votes where build_id = old.id::text;
  return old;
end $$;
drop trigger if exists builds_cleanup_votes on public.builds;
create trigger builds_cleanup_votes after delete on public.builds for each row execute function public.builds_cleanup_votes();

-- ---------------------------------------------------------------------------------------------
-- Moderation and comments
--   reports:  one report per person per build/comment; 3 different reporters hide it automatically
--             (the author still sees it, with a notice). Restore by setting hidden = false in the dashboard.
--   comments: anyone can read; signed-in (anonymous) users post; authors and the build's owner can delete.
-- ---------------------------------------------------------------------------------------------
create index if not exists builds_visible_idx on public.builds (hidden, created_at desc);

create table if not exists public.comments (
  id          uuid primary key default gen_random_uuid(),
  build_id    uuid not null references public.builds(id) on delete cascade,
  author_id   uuid not null default auth.uid(),
  author      text not null default 'Anonymous' check (char_length(author) <= 40),
  body        text not null check (char_length(body) between 1 and 1000),
  created_at  timestamptz not null default now(),
  hidden      boolean not null default false
);
create index if not exists comments_build_idx on public.comments (build_id, created_at);
alter table public.comments enable row level security;
drop policy if exists "comments readable" on public.comments;
create policy "comments readable" on public.comments for select using ((not hidden or author_id = auth.uid()) and public.build_listed(build_id::text));
drop policy if exists "comments insert own" on public.comments;
create policy "comments insert own" on public.comments for insert to authenticated with check (author_id = auth.uid());
drop policy if exists "comments delete own or on my build" on public.comments;
create policy "comments delete own or on my build" on public.comments for delete to authenticated
  using (author_id = auth.uid() or exists (select 1 from public.builds b where b.id = build_id and b.author_id = auth.uid()));
revoke update on public.comments from anon, authenticated;

create or replace view public.comment_counts as
  select build_id, count(*)::int as comments from public.comments where not hidden and public.build_listed(build_id::text) group by build_id;
grant select on public.comment_counts to anon, authenticated;

create or replace function public.comments_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare last timestamptz;
begin
  if new.author_id is distinct from auth.uid() then
    raise exception 'you can only comment as yourself' using errcode = '42501';
  end if;
  if not public.build_open(new.build_id) then
    raise exception 'this build is private' using errcode = 'P0001';
  end if;
  select max(created_at) into last from public.comments where author_id = new.author_id;
  if last is not null and last > now() - interval '10 seconds' then
    raise exception 'please wait a few seconds before commenting again' using errcode = 'P0001';
  end if;
  if (select count(*) from public.comments where build_id = new.build_id) >= 300 then
    raise exception 'this build has reached the comment limit' using errcode = 'P0001';
  end if;
  if (select count(*) from public.comments) >= 200000 then
    raise exception 'the community database is full right now' using errcode = 'P0001';
  end if;
  if not public.text_is_clean(new.author || ' ' || new.body) then
    raise exception 'please remove offensive words from your comment' using errcode = 'P0001';
  end if;
  if new.body ~* '(https?://|www\.)' then
    raise exception 'links are not allowed in comments' using errcode = 'P0001';
  end if;
  new.created_at := now(); new.hidden := false;
  return new;
end $$;
drop trigger if exists comments_guard on public.comments;
create trigger comments_guard before insert on public.comments for each row execute function public.comments_guard();

create table if not exists public.reports (
  target_type text not null check (target_type in ('build', 'comment')),
  target_id   uuid not null,
  reporter    uuid not null default auth.uid(),
  reason      text not null check (reason in ('spam', 'offensive', 'broken', 'other')),
  note        text not null default '' check (char_length(note) <= 300),
  created_at  timestamptz not null default now(),
  primary key (target_type, target_id, reporter)
);
alter table public.reports enable row level security;
drop policy if exists "reports insert own" on public.reports;
create policy "reports insert own" on public.reports for insert to authenticated with check (reporter = auth.uid());
drop policy if exists "reports read own" on public.reports;
create policy "reports read own" on public.reports for select to authenticated using (reporter = auth.uid());

create or replace function public.reports_apply() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.reports where reporter = new.reporter and created_at > now() - interval '1 day') > 30 then
    raise exception 'too many reports today' using errcode = 'P0001';
  end if;
  if (select count(*) from public.reports where target_type = new.target_type and target_id = new.target_id) >= 3 then
    perform set_config('gq.moderation', 'on', true);
    if new.target_type = 'build' then update public.builds set hidden = true where id = new.target_id;
    else update public.comments set hidden = true where id = new.target_id; end if;
    perform set_config('gq.moderation', 'off', true);
  end if;
  return new;
end $$;
drop trigger if exists reports_apply on public.reports;
create trigger reports_apply after insert on public.reports for each row execute function public.reports_apply();

-- ---------------------------------------------------------------------------------------------
-- Opening one build by its link (works for public and unlisted builds, and for all of my own), with its
-- vote total and comment count, and reading its comments. Unlisted builds are never returned by the lists above.
-- ---------------------------------------------------------------------------------------------
create or replace function public.get_build(bid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(b) || jsonb_build_object(
      'score', coalesce((select sum(v.value) from public.votes v where v.build_id = b.id::text), 0),
      'votes', (select count(*) from public.votes v where v.build_id = b.id::text),
      'comments', (select count(*) from public.comments c where c.build_id = b.id and not c.hidden))
  from public.builds b where b.id = bid and public.build_open(bid)
$$;
create or replace function public.build_comments(bid uuid) returns setof public.comments
language sql stable security definer set search_path = public as $$
  select c.* from public.comments c
  where c.build_id = bid and public.build_open(bid) and (not c.hidden or c.author_id = auth.uid())
  order by c.created_at limit 300
$$;

-- ---------------------------------------------------------------------------------------------
-- Explicit API permissions (needed when the project was created WITHOUT "Grant API access to new tables
-- automatically"; harmless otherwise). Row-level security above still decides which rows each user may touch.
-- ---------------------------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.builds, public.votes, public.comments to anon, authenticated;
grant select on public.vote_totals, public.comment_counts to anon, authenticated;
grant insert, delete on public.builds to authenticated;
grant update (title, author, description, heroes, data, tags, visibility) on public.builds to authenticated;
grant insert, update, delete on public.votes to authenticated;
grant insert, delete on public.comments to authenticated;
grant select, insert on public.reports to authenticated;
grant execute on function public.build_listed(text), public.build_open(uuid), public.get_build(uuid), public.build_comments(uuid) to anon, authenticated;
notify pgrst, 'reload schema';
