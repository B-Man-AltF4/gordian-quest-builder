# Setup — running, testing and publishing the site

## 1. Run it locally
```bash
python3 tools/serve.py          # http://127.0.0.1:8765  (no-cache; community runs OFFLINE so tests never touch the live DB — GQB_LIVE=1 to use it)
python3 tools/stamp_version.py  # after changing web/: open pages then show "a newer version is available"
```

## 2. Publish on GitHub Pages (free)
1. Create a **public** repository on GitHub and push this folder.
   `.gitignore` keeps private / copyrighted material out: `samples/` (real save files), `extract/` (decompiled game code and raw data), APK files.
2. Repository **Settings → Pages → Source: GitHub Actions**.
3. Every push to `main` runs `.github/workflows/deploy.yml` (**deploy-site**): syntax check → `tools/build_site.py` → Pages.
   The build adds `?v=<commit>` to every file so visitors always get a consistent version.
4. Put the repository name in `web/config.js` → `githubRepo: "your-name/your-repo"` (footer link + 🐞 Report a bug).

## 3. Community database (Supabase, free tier)
1. Create a project at https://supabase.com (free plan).
2. **SQL editor → New query**: paste all of `web/supabase/schema.sql` and run it. (Safe to run again after updates.)
3. **Authentication → Sign In / Providers → Anonymous sign-ins: ON.**
4. **Project Settings → API**: copy the **Project URL** and the **anon public** key into `web/config.js`
   (`supabaseUrl`, `supabaseAnonKey`). The anon key is meant to be public — the row-level security in the schema protects the data.
5. Keep-alive: free projects pause after 7 days without traffic. In GitHub **Settings → Secrets and variables → Actions** add
   `SUPABASE_URL` and `SUPABASE_ANON_KEY`; `.github/workflows/supabase-keepalive.yml` then pings twice a week.

What the database enforces (see the comments in `schema.sql`):
- 25 builds per player, 20 s between publishes, 150 KB per build, 40,000 builds / 400 MB total;
- only the browser that published a build can edit or delete it;
- builds are public, link-only (`unlisted`: opened by id through `get_build`, never listed) or private (author only) — see `visibility`;
- word filter on titles, names, notes and comments; no links in comments; comment rate limit;
- **3 reports from different people hide a build or comment** (the author still sees it). To restore one: Table editor → `builds` (or `comments`) → set `hidden` to false. Reports are in the `reports` table.

## 4. Optional: visit counts (GoatCounter, no cookies)
Create a free site at https://www.goatcounter.com, then set `goatcounter: "<your code>"` in `web/config.js`.

## 5. Tests
```bash
python3 tools/validate_saves.py <folder with Profile/Campaign/Realm .autosave files> [...]   # builder vs the game's own numbers
```
Database (needs podman or docker): start Postgres 16 + PostgREST, apply `tools/dbtest/shim.sql` and `web/supabase/schema.sql`,
then `psql < tools/dbtest/scenarios.sql` and `psql < tools/dbtest/privacy.sql` (public / link-only / private). `tools/dbtest/mock_supabase.py` + `GQB_CONFIG='{"supabaseUrl":"http://127.0.0.1:8766","supabaseAnonKey":"x"}' python3 tools/serve.py 8767`
runs the real website against that database (publish, vote, comment, report as several anonymous users).

## 6. Regenerating game data
`tools/run_pipeline.sh` rebuilds `web/data/*.json` from the Android XAPK (and card mastery options from the PC build).
After a data change: `python3 tools/gen_limitations.py` (updates docs/KNOWN_LIMITATIONS.md).
