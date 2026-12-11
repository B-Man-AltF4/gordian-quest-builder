-- Privacy tests for schema.sql: public / link-only (unlisted) / private builds. Run after shim.sql + schema.sql.
-- Each block runs as a different anonymous user, like the website does. Expected results are in the \echo lines.
\set ON_ERROR_STOP 0
\set A '''00000000-0000-0000-0000-0000000000a1'''
\set B '''00000000-0000-0000-0000-0000000000b1'''
\set C '''00000000-0000-0000-0000-0000000000c1'''
\set X '''00000000-0000-0000-0000-0000000000f1'''
create or replace function pg_temp.as_user(u uuid) returns void language plpgsql as $$ begin perform set_config('request.jwt.claim.sub', u::text, false); end $$;
set role authenticated;

select pg_temp.as_user(:A);
insert into builds (id, title, heroes, data, visibility) values ('11111111-1111-1111-1111-111111111111', 'A public', '{HeroCleric}', '{}', 'public');
select pg_temp.as_user(:B);
insert into builds (id, title, heroes, data, visibility) values ('22222222-2222-2222-2222-222222222222', 'B link only', '{HeroCleric}', '{}', 'unlisted');
select pg_temp.as_user(:C);
insert into builds (id, title, heroes, data, visibility) values ('33333333-3333-3333-3333-333333333333', 'C private', '{HeroCleric}', '{}', 'private');
\echo '--- 1. bad visibility value (expect: check constraint violation)'
select pg_temp.as_user(:X);
insert into builds (title, heroes, data, visibility) values ('Weird', '{HeroCleric}', '{}', 'friends');

\echo '--- 2. A lists builds (expect: only "A public")'
select pg_temp.as_user(:A);
select title from builds order by title;
\echo '--- 3. B lists builds (expect: "A public", "B link only")'
select pg_temp.as_user(:B);
select title from builds order by title;
\echo '--- 4. C lists builds (expect: "A public", "C private")'
select pg_temp.as_user(:C);
select title from builds order by title;
\echo '--- 5. anon (signed out) lists builds (expect: only "A public")'
reset role; set role anon; select set_config('request.jwt.claim.sub', '', false);
select title from builds order by title;
set role authenticated;

\echo '--- 6. A opens B''s link-only build by link (expect: B link only)'
select pg_temp.as_user(:A);
select get_build('22222222-2222-2222-2222-222222222222') ->> 'title' as title;
\echo '--- 7. A opens C''s private build by id (expect: empty / null)'
select get_build('33333333-3333-3333-3333-333333333333') ->> 'title' as title;
\echo '--- 8. C opens own private build (expect: C private)'
select pg_temp.as_user(:C);
select get_build('33333333-3333-3333-3333-333333333333') ->> 'title' as title;

\echo '--- 9. A votes and comments on the link-only build (ok); A comments on the private one (expect: this build is private)'
select pg_temp.as_user(:A);
insert into votes (build_id, value) values ('22222222-2222-2222-2222-222222222222', 1);
insert into comments (build_id, body) values ('22222222-2222-2222-2222-222222222222', 'nice link-only team');
insert into votes (build_id, value) values ('33333333-3333-3333-3333-333333333333', 1);
insert into comments (build_id, body) values ('33333333-3333-3333-3333-333333333333', 'sneaky');
\echo '--- 10. X looks for hidden ids through votes / totals / comments / counts (expect: no 2222 or 3333 ids anywhere)'
select pg_temp.as_user(:X);
select 'votes' as t, build_id from votes union all select 'vote_totals', build_id from vote_totals
union all select 'comments', build_id::text from comments union all select 'comment_counts', build_id::text from comment_counts;
\echo '--- 11. X reads comments of the link-only build by link (expect: 1 comment); of the private one (expect: none)'
select count(*) as link_only_comments from build_comments('22222222-2222-2222-2222-222222222222');
select count(*) as private_comments from build_comments('33333333-3333-3333-3333-333333333333');
\echo '--- 12. get_build carries the vote total and comment count (expect: score 1, votes 1, comments 1)'
select b ->> 'score' as score, b ->> 'votes' as votes, b ->> 'comments' as comments from get_build('22222222-2222-2222-2222-222222222222') b;

\echo '--- 13. X tries to make A''s build private (expect: UPDATE 0)'
update builds set visibility = 'private' where id = '11111111-1111-1111-1111-111111111111';
\echo '--- 14. A makes own build private (expect: UPDATE 1, updated_at stays empty = not shown as "edited")'
select pg_temp.as_user(:A);
update builds set visibility = 'private' where id = '11111111-1111-1111-1111-111111111111';
select visibility, updated_at is null as not_marked_edited from builds where id = '11111111-1111-1111-1111-111111111111';
\echo '--- 15. now B no longer sees it in the list or by link (expect: empty, null)'
select pg_temp.as_user(:B);
select title from builds where id = '11111111-1111-1111-1111-111111111111';
select get_build('11111111-1111-1111-1111-111111111111') ->> 'title' as title;
\echo '--- 16. A makes it public again (expect: B sees it again)'
select pg_temp.as_user(:A);
update builds set visibility = 'public' where id = '11111111-1111-1111-1111-111111111111';
select pg_temp.as_user(:B);
select title from builds where id = '11111111-1111-1111-1111-111111111111';
\echo '--- 17. A link-only build hidden by 3 reports cannot be opened by link any more (expect: null)'
select pg_temp.as_user(:A);  insert into reports (target_type, target_id, reason) values ('build', '22222222-2222-2222-2222-222222222222', 'spam');
select pg_temp.as_user(:C);  insert into reports (target_type, target_id, reason) values ('build', '22222222-2222-2222-2222-222222222222', 'spam');
select pg_temp.as_user(:X);  insert into reports (target_type, target_id, reason) values ('build', '22222222-2222-2222-2222-222222222222', 'spam');
select get_build('22222222-2222-2222-2222-222222222222') ->> 'title' as title;
\echo '--- 18. its author still sees it (expect: B link only, hidden true)'
select pg_temp.as_user(:B);
select get_build('22222222-2222-2222-2222-222222222222') ->> 'title' as title, get_build('22222222-2222-2222-2222-222222222222') ->> 'hidden' as hidden;
