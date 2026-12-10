-- Minimal stand-in for Supabase so web/supabase/schema.sql can be tested on plain PostgreSQL (+ PostgREST).
create role anon nologin;
create role authenticated nologin;
create role authenticator noinherit login password 'authpw';
grant anon, authenticated to authenticator;
create schema auth;
-- like Supabase: the user id comes from the JWT "sub" claim (PostgREST v12 puts all claims in request.jwt.claims)
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
