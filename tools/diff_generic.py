"""Diff PC vs Android raw records (items / mods / talents). usage: diff_generic.py <kind> pc.json android.json"""
import sys, json, collections

kind, pcf, anf = sys.argv[1:4]
pc = json.load(open(pcf)); an = json.load(open(anf))
IGN = {"description", "itemName", "flavor", "customPickSFXId", "customDropSFXId", "id"}


def eq(a, b):
    if a == b:
        return True
    if a in (0, False, None, "None", 0.0) and b in (0, False, None, "None", 0.0):
        return True
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(a - b) < 1e-3
    return False


diffs = collections.Counter(); ex = collections.defaultdict(list); same = 0
for k in sorted(set(pc) & set(an)):
    p, a = pc[k], an[k]; ok = True
    for f in (set(p.get("fields", {})) | set(a.get("fields", {}))) - IGN:
        if not eq(p["fields"].get(f), a.get("fields", {}).get(f)):
            diffs["field:" + f] += 1; ex["field:" + f].append((k, p["fields"].get(f), a.get("fields", {}).get(f))); ok = False
    if kind == "items":
        if sorted(p.get("cards") or []) != sorted(a.get("cards") or []):
            diffs["cards"] += 1; ex["cards"].append((k, p.get("cards"), a.get("cards"))); ok = False
        pm = [(m["mod"], m.get("min"), m.get("max")) for m in p.get("innateMods") or []]
        am = [(m["mod"], m.get("min"), m.get("max")) for m in a.get("innateMods") or []]
        if pm != am:
            diffs["innateMods"] += 1; ex["innateMods"].append((k, pm, am)); ok = False
    if kind == "mods":
        mt = int((a.get("fields") or {}).get("maxTiers") or 1)
        pt = {str(t): v for t, v in (p.get("tiers") or {}).items() if int(t) <= mt}
        at = {str(t): v for t, v in (a.get("tiers") or {}).items()}
        for t in set(pt) | set(at):
            if not all(eq((pt.get(t) or {}).get(x), (at.get(t) or {}).get(x)) for x in ("min", "max")):
                diffs["tiers"] += 1; ex["tiers"].append((k, pt, at)); ok = False; break
    same += ok
print(kind, "common", len(set(pc) & set(an)), "identical", same, "only pc", sorted(set(pc) - set(an))[:12], "only android", sorted(set(an) - set(pc))[:12])
for k, n in diffs.most_common():
    print(f"{n:5d} {k}")
    for e in ex[k][:4]:
        print("        ", json.dumps(e)[:300])
