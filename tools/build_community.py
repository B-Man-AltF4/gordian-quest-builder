"""Turn tools/community_sources.json into web/data/community.json (names -> game IDs, spec from school focus).
usage: build_community.py                  -> community.json with NO curated builds (only tag values; the site shows player builds)
       build_community.py --with-curated   -> also publish the researched guide builds/teams (reports any name it cannot match)
The curated guide builds were taken off the site on 2026-12-09: player builds imported from real saves are more complete.
community_sources.json is kept so they can be restored with --with-curated."""
import os, sys, json, re, collections

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
W = os.path.join(ROOT, "web", "data")
src = json.load(open(os.path.join(ROOT, "tools", "community_sources.json")))
cards = json.load(open(os.path.join(W, "cards.json")))
talents = json.load(open(os.path.join(W, "talents.json")))
items = json.load(open(os.path.join(W, "items.json")))
runes = json.load(open(os.path.join(W, "sockets.json")))["runes"]
heroes = json.load(open(os.path.join(W, "heroes.json")))

norm = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())


def index(d, extra=()):
    ix = {}
    for k, v in d.items():
        ix.setdefault(norm(k), k)
        if v.get("name"):
            ix.setdefault(norm(v["name"]), k)
    return ix


CIX, TIX, IIX, RIX = index(cards), index(talents), index(items), index(runes)
for k, v in runes.items():          # "Agility Rune" -> AgilityRune ; "Lesser Blade Rune" etc.
    RIX.setdefault(norm(k), k)
missing = collections.defaultdict(list)


def resolve(names, ix, kind, bid):
    out = []
    for n in names:
        k = ix.get(norm(n))
        if k:
            out.append(k)
        else:
            missing[kind].append(f"{bid}: {n}")
    return out


builds = {}
for b in src["builds"]:
    H = heroes[b["hero"]]
    c = resolve(b.get("cards", []), CIX, "card", b["id"])
    spec = b.get("spec")
    if spec is None:   # school with most of the build's cards -> that tree's specialization
        cnt = collections.Counter(cards[x].get("school") for x in c if cards[x].get("school") in H["schools"])
        spec = H["schools"].index(cnt.most_common(1)[0][0]) + 1 if cnt else 0
    builds[b["id"]] = {
        "id": b["id"], "hero": b["hero"], "title": b["title"], "source": b["source"], "stat": b.get("stat"), "spec": spec,
        "summary": b["summary"], "talents": resolve(b.get("talents", []), TIX, "talent", b["id"]), "cards": c,
        "items": resolve(b.get("items", []), IIX, "item", b["id"]), "runes": resolve(b.get("runes", []), RIX, "rune", b["id"]),
        "tags": b.get("tags", {}),
    }
teams = []
for t in src["teams"]:
    assert all(x in builds for x in t["builds"]), t
    teams.append(t)
if "--with-curated" not in sys.argv:
    print(f"(resolved {len(builds)} curated builds / {len(teams)} teams OK, but not publishing them; pass --with-curated to include)")
    builds, teams, src["sources"] = {}, [], {}
json.dump({"sources": src["sources"], "tagValues": src["_tags"], "builds": builds, "teams": teams}, open(os.path.join(W, "community.json"), "w"), indent=1, ensure_ascii=False)
print("builds:", len(builds), "teams:", len(teams), "heroes covered:", len({b["hero"] for b in builds.values()}))
for k, v in missing.items():
    print("UNMATCHED", k, v)
