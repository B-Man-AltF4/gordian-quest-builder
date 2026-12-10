"""Card mastery options -> web/data/mastery.json, computed by the game's own code.

The game builds a list of upgrades per card (CardMasteringView.GetMasteryList) and offers the FIRST TWO when you
master it; the save stores the pick as masteryIndex (0/1) and the chosen modifier in the card's `modifiers`.
This script compiles tools/mastery/Mastery.cs against the PC Assembly-CSharp.dll (Mono, readable), runs it with the
system Mono runtime, and merges the Android English text (UI/Mastery_<id>, UI/Mastery_<id>_desc).

Checked 2026-12-10: on 5 real saves, 117 of 117 mastered cards match (options[masteryIndex] is the modifier the
card actually gained). SkillModifierId numbering is identical in the PC and Android builds.

usage: python3 tools/extract_mastery.py [PC GordianQuest_Data dir]   (needs `mcs` and `mono`)
"""
import json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PC_DATA = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("PC_DATA", os.path.expanduser("~/Lutris/Gordian Quest/GordianQuest_Data"))
MANAGED = os.path.join(PC_DATA, "Managed")
STRINGS = os.path.join(ROOT, "extract", "android", "strings_en.json")
ENUM_CS = os.path.join(ROOT, "extract", "android", "cs", "DiffableCs", "Assembly-CSharp", "GordianQuest", "SkillModifierId.cs")
OUT = os.path.join(ROOT, "web", "data", "mastery.json")


def run_harness():
    work = tempfile.mkdtemp(prefix="gq-mastery-")
    libs = os.path.join(work, "libs")
    os.makedirs(libs)
    # game assemblies only; the game's own (Windows) mscorlib/System*.dll must not shadow the system Mono ones
    for f in os.listdir(MANAGED):
        if f.endswith(".dll") and not re.match(r"(mscorlib|System(\..*)?|netstandard|Mono\..*|Microsoft\..*)\.dll$", f):
            shutil.copy(os.path.join(MANAGED, f), libs)
    exe = os.path.join(work, "Mastery.exe")
    refs = [f"-r:{os.path.join(libs, d)}" for d in ("Assembly-CSharp.dll", "UnityEngine.dll", "UnityEngine.CoreModule.dll")]
    subprocess.run(["mcs", "-nologo", "-nowarn:618", f"-out:{exe}", *refs, os.path.join(ROOT, "tools", "mastery", "Mastery.cs")], check=True)
    r = subprocess.run(["mono", exe], env={**os.environ, "MONO_PATH": libs}, capture_output=True, text=True, timeout=600)
    print(r.stderr.strip().splitlines()[-1] if r.stderr.strip() else "")
    # Unity's logger is not available outside the engine; Mono prints a warning around the JSON, so cut the block out
    m = re.search(r"^\{\n.*?^\}$", r.stdout, re.S | re.M)
    shutil.rmtree(work, ignore_errors=True)
    return json.loads(m.group(0))


def modifier_ids():
    t = open(ENUM_CS).read()
    body = t[t.index("{", t.index("enum SkillModifierId")) + 1:t.index("}", t.index("enum SkillModifierId"))]
    out, n = {}, -1
    for part in body.split(","):
        m = re.match(r"(?:\[.*?\]\s*)*(\w+)\s*(?:=\s*(-?\d+))?", re.sub(r"//.*", "", part).strip())
        if not m:
            continue
        n = int(m.group(2)) if m.group(2) else n + 1
        out[m.group(1)] = n
    return out


def title_of(label, mid):
    if not label:
        return re.sub(r"(?<=[a-z])(?=[A-Z])", " ", mid)
    m = re.match(r"(Gain|Add) modifier\s*:\s*(.+)", label)
    if m:
        return m.group(2).strip()
    m = re.match(r"Remove modifier\s*:\s*(.+)", label)
    if m:
        return f"No {m.group(1).strip()}"
    return label.strip()


def main():
    raw = run_harness()
    S = json.load(open(STRINGS))
    K = json.load(open(os.path.join(ROOT, "web", "data", "keywords.json")))
    cards = json.load(open(os.path.join(ROOT, "web", "data", "cards.json")))
    ids = modifier_ids()
    used, out_cards = set(), {}
    for cid in cards:
        r = raw.get(cid)
        if not r or r.get("err"):
            continue
        rec = {}
        if r["native"]:
            rec["n"] = r["native"]
        if r["opts"]:
            rec["o"] = r["opts"][:2]          # the game offers the first two
        used.update(rec.get("n", []) + rec.get("o", []))
        if rec:
            out_cards[cid] = rec
    mods = {}
    for mid, num in ids.items():
        label = S.get(f"UI/Mastery_{mid}")
        desc = S.get(f"UI/Mastery_{mid}_desc")
        kw = K.get(mid, {}).get("desc")
        if mid not in used and not label:
            continue
        mods[mid] = {"id": num, "title": title_of(label, mid), **({"desc": desc} if desc else {}), **({"kw": kw} if kw else {})}
    json.dump({"note": "First two entries of the game's mastery list per card; n = built-in modifiers.", "mods": mods, "cards": out_cards},
              open(OUT, "w"), indent=1, ensure_ascii=False)
    print(f"mastery.json: {len(out_cards)} cards, {len(mods)} modifiers")


if __name__ == "__main__":
    main()
