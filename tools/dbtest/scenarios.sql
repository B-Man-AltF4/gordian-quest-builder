-- Scenario tests for schema.sql. Each block runs as a different (anonymous) user, like the website does.
\set ON_ERROR_STOP 0
\set A '''00000000-0000-0000-0000-00000000000a'''
\set B '''00000000-0000-0000-0000-00000000000b'''
\set C '''00000000-0000-0000-0000-00000000000c'''
\set E '''00000000-0000-0000-0000-00000000000e'''
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', u::text, false); end $$;

set role authenticated;
select pg_temp.as_user(:A);
\echo '--- 1. A publishes a build (ok)'
insert into builds (title, author, heroes, data, tags) values ('Poison Squad', 'Al', '{HeroScoundrel}', '{"heroes":[]}', '{}') returning title, author_id = auth.uid() as mine;
\echo '--- 2. A publishes again immediately (expect: wait a few seconds)'
insert into builds (title, heroes, data) values ('Second', '{HeroCleric}', '{}');
\echo '--- 3. B tries an offensive title (expect: offensive words)'
select pg_temp.as_user(:B);
insert into builds (title, heroes, data) values ('fuck this', '{HeroCleric}', '{}');
\echo '--- 4. B tries to spoof author_id (expect: RLS violation)'
insert into builds (title, heroes, data, author_id) values ('Spoof', '{HeroCleric}', '{}', :A);
\echo '--- 5. B edits A''s build (expect: 0 rows)'
update builds set title = 'hacked' where title = 'Poison Squad';
\echo '--- 6. B deletes A''s build (expect: 0 rows)'
delete from builds where title = 'Poison Squad';
\echo '--- 7. B sets hidden directly (expect: permission denied)'
update builds set hidden = true where title = 'Poison Squad';
\echo '--- 8. B comments (ok), then again at once (expect: wait), then a link (expect: links not allowed)'
insert into comments (build_id, author, body) select id, 'Bee', 'Great team, Epidemic is nuts' from builds where title = 'Poison Squad';
insert into comments (build_id, body) select id, 'second' from builds where title = 'Poison Squad';
select pg_temp.as_user(:C);
insert into comments (build_id, body) select id, 'visit www.spam.com' from builds where title = 'Poison Squad';
\echo '--- 9. Three different users report the build -> hidden'
select pg_temp.as_user(:B); insert into reports (target_type, target_id, reason) select 'build', id, 'spam' from builds where title = 'Poison Squad';
select pg_temp.as_user(:C); insert into reports (target_type, target_id, reason) select 'build', id, 'spam' from builds where title = 'Poison Squad';
\echo '    C reports twice (expect: duplicate key)'
insert into reports (target_type, target_id, reason) select 'build', id, 'spam' from builds where title = 'Poison Squad';
select pg_temp.as_user(:E); insert into reports (target_type, target_id, reason) select 'build', id, 'offensive' from builds where title = 'Poison Squad';
\echo '    E (a stranger) can no longer see it:'
select count(*) as visible_to_E from builds where title = 'Poison Squad';
\echo '    A (the author) still sees it, marked hidden:'
select pg_temp.as_user(:A); select title, hidden from builds where title = 'Poison Squad';
\echo '--- 10. A deletes B''s comment on A''s own build (ok, 1 row)'
delete from comments where author = 'Bee';
\echo '--- 11. comment counts view + vote totals'
select pg_temp.as_user(:B); insert into votes (build_id, value) select id::text, 1 from builds limit 1;
select count(*) >= 0 as counts_ok from comment_counts; select count(*) as vote_rows from vote_totals;
\echo '--- 12. A edits own build (ok) then deletes it; votes/comments cascade'
select pg_temp.as_user(:A);
update builds set title = 'Poison Squad v2' where title = 'Poison Squad' returning title, updated_at is not null as stamped;
delete from builds where title = 'Poison Squad v2' returning title;
reset role;
select (select count(*) from votes) as votes_left, (select count(*) from comments) as comments_left;
