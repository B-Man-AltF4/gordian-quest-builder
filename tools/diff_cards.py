"""Diff PC vs Android card records. usage: diff_cards.py pc.json android.json"""
import sys, json, collections
pc = json.load(open(sys.argv[1])); an = json.load(open(sys.argv[2]))
def norm_v(d):
    return {k: {kk: vv for kk, vv in v.items() if vv is not None and not kk.startswith("set_")} for k, v in (d or {}).items()}
diffs = collections.Counter(); examples = collections.defaultdict(list); same = 0
for k in sorted(set(pc) & set(an)):
    p, a = pc[k], an[k]; ok = True
    for f in (set(p["fields"]) | set(a["fields"])) - {"description","sfxId","targetVFXId","targetVFXId2","masteredDescription","statusDescription","id","IsTemporary","isTemporary"}:
        pv, av = p["fields"].get(f), a["fields"].get(f)
        if pv != av and not (pv in (0, False, None, "None") and av in (0, False, None, "None")):
            diffs["field:" + f] += 1; examples["field:" + f].append((k, pv, av)); ok = False
    for dk in ("values", "masteredValues", "aiValues", "masteredAIValues"):
        if norm_v(p.get(dk)) != norm_v(a.get(dk)):
            diffs[dk] += 1; examples[dk].append((k, p.get(dk), a.get(dk))); ok = False
    for lk in ("tags", "hoverTerms", "modifiers"):
        if (p.get(lk) or []) != (a.get(lk) or []):
            diffs[lk] += 1; examples[lk].append((k, p.get(lk), a.get(lk))); ok = False
    same += ok
print("common", len(set(pc) & set(an)), "identical", same, "only pc", len(set(pc) - set(an)), "only android", len(set(an) - set(pc)))
for k, n in diffs.most_common():
    print(f"{n:5d} {k}")
    for e in examples[k][:3]:
        print("        ", json.dumps(e)[:400])
