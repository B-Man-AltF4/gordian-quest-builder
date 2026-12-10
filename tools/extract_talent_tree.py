"""Extract the in-game talent tree layout (TalentTreeView prefab: #StrGrid/#DexGrid/#IntGrid TalentNodes) from the
Android build -> web/data/talenttree.json.   usage: extract_talent_tree.py <android_unpacked_dir> <out.json>
TalentNode.id lives at raw offset 112 in this Unity 2022 build (GameObject names are unreliable copy-pastes)."""
import sys, os, json, struct, collections
import UnityPy
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import il2cpp_meta as M

src, out = sys.argv[1], sys.argv[2]
TID = M.enum("TalentId")
env = UnityPy.load(os.path.join(src, "assets", "bin", "Data"))
GRIDS = {"#StrGrid": "str", "#DexGrid": "dex", "#IntGrid": "int"}
nodes = []
for o in env.objects:
    if o.type.name != "MonoBehaviour":
        continue
    try:
        mb = o.read(check_read=False)
        if mb.m_Script.read().m_ClassName != "TalentNode":
            continue
    except Exception:
        continue
    tid = TID.get(struct.unpack_from("<i", o.get_raw_data(), 112)[0])
    go = mb.m_GameObject.read()
    rt = next(c.read() for c in go.m_Components if c.type.name == "RectTransform")
    if not rt.m_Father or rt.m_Father.path_id == 0:
        continue
    grid = rt.m_Father.read().m_GameObject.read().m_Name
    if grid not in GRIDS or tid in (None, "None"):
        continue
    ap = rt.m_AnchoredPosition
    nodes.append({"id": tid, "col": GRIDS[grid], "x": round(ap.x), "y": round(ap.y)})

ys = sorted({n["y"] for n in nodes}, reverse=True)
# row labels / tiers as shown in game: tier 1 = 10,12,14,(hybrid) ; tier 2 = 16,19 ; tier 3 = 21,25
LABELS = ["10", "12", "14", "", "16", "19", "21", "25"]
TIERS = [1, 1, 1, 1, 2, 2, 3, 3]
rows = []
for i, y in enumerate(ys):
    row = {"label": LABELS[i] if i < len(LABELS) else "", "tier": TIERS[i] if i < len(TIERS) else 3, "cols": {}}
    for c in ("str", "dex", "int"):
        row["cols"][c] = [n["id"] for n in sorted((n for n in nodes if n["y"] == y and n["col"] == c), key=lambda n: n["x"])]
    rows.append(row)
json.dump({"rows": rows}, open(out, "w"), indent=1)
print("talent tree:", len(nodes), "nodes,", len(rows), "rows")
for r in rows:
    print(r["label"] or "hybrid", r["tier"], {k: len(v) for k, v in r["cols"].items()})
