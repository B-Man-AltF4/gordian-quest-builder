"""Parse the decompiled PC (Mono) C# for the same records extract_android.py produces, for diffing.

usage: extract_pc.py <pc-decompiled dir> <out_dir>
"""
import sys, os, re, json

ASSIGN = re.compile(r"^\t\t(\w+) = (.+?);\s*$")
ADD = re.compile(r"^\t\t(valueDict|masteredValueDict|aiValueDict|masteredAIValueDict)\.Add\(ValueId\.(\w+), new ResultValueEntity\((.*)\)\);\s*$")
DICTMAP = {"valueDict": "values", "masteredValueDict": "masteredValues", "aiValueDict": "aiValues", "masteredAIValueDict": "masteredAIValues"}


def lit(s):
    s = s.strip()
    if s in ("true", "false"):
        return s == "true"
    m = re.fullmatch(r"-?\d+", s)
    if m:
        return int(s)
    m = re.fullmatch(r"(-?\d*\.?\d+(?:E[-+]?\d+)?)f", s)
    if m:
        return round(float(m.group(1)), 4)
    m = re.fullmatch(r"\(?\w+\)?\s*\(?(-?\d+)\)?", s)  # (CardTag)5 style casts
    if m and s.startswith("("):
        return int(m.group(1))
    m = re.fullmatch(r"[\w.]+\.(\w+)", s)
    if m:
        return m.group(1)
    return s


def split_args(s):
    out, depth, cur = [], 0, ""
    for ch in s:
        if ch in "([{":
            depth += 1
        elif ch in ")]}":
            depth -= 1
        if ch == "," and depth == 0:
            out.append(cur); cur = ""
        else:
            cur += ch
    if cur.strip():
        out.append(cur)
    return [a.strip() for a in out]


def init_body(src, sig="public override void Init("):
    i = src.find(sig)
    if i < 0:
        return None
    j = src.find("\n\t{", i)
    depth = 0; k = j + 2
    for k in range(j + 2, len(src)):
        if src[k] == "{":
            depth += 1
        elif src[k] == "}":
            depth -= 1
            if depth == 0:
                break
    return src[j + 3:k]


def parse_rve(args):
    a = [lit(x) for x in split_args(args)]
    if len(a) >= 2 and isinstance(a[1], str) and not isinstance(a[1], bool) and len(a) >= 3 and isinstance(a[2], int) and len(split_args(args)) >= 3 and "StatusEffectId" in split_args(args)[1]:
        tags = [lit(t) for t in a[3:]] if len(a) > 3 else None
        return {"type": a[0], "status": a[1], "value": a[2], "tags": tags or None}
    d = {"type": a[0], "value": a[1], "eff": float(a[2]) if len(a) > 2 else 1.0, "dmg": a[3] if len(a) > 3 else "Physical"}
    return d


def parse_card(path):
    src = open(path, encoding="utf-8").read()
    body = init_body(src)
    if body is None:
        return None
    rec = {"fields": {}}
    for line in body.split("\n"):
        m = ADD.match(line)
        if m:
            rec.setdefault(DICTMAP[m.group(1)], {})[m.group(2)] = parse_rve(m.group(3))
            continue
        m = ASSIGN.match(line)
        if m and "(" not in m.group(2) and "." not in m.group(1):
            rec["fields"][m.group(1)] = lit(m.group(2))
            continue
        m = re.match(r"^\t\tSetTags\((.*)\);", line)
        if m:
            rec["tags"] = [lit(x) for x in split_args(m.group(1))]
        m = re.match(r"^\t\tSetHoverTerms\((.*)\);", line)
        if m:
            rec.setdefault("hoverTerms", []).extend(lit(x) for x in split_args(m.group(1)))
        m = re.match(r"^\t\tAddModifier\(SkillModifierId\.(\w+)", line)
        if m:
            rec.setdefault("modifiers", []).append(m.group(1))
    return rec


def parse_item(path):
    src = open(path, encoding="utf-8").read()
    body = init_body(src)
    if body is None:
        return None
    rec = {"fields": {}, "cards": [], "innateMods": []}
    cur = None
    for line in body.split("\n"):
        m = re.match(r"^\t\t(?:ItemModEntity )?(\w+) = CraftFactory\.Create\(ItemModId\.(\w+), (\w+)\);", line)
        if m:
            cur = {"mod": m.group(2)}
            rec["innateMods"].append(cur)
            continue
        m = re.match(r"^\t\t\w+\.(type|min|max) = (.+?);", line)
        if m and cur is not None:
            cur[m.group(1)] = lit(m.group(2))
            continue
        m = re.match(r"^\t\t(?:AddCard|nativeCards\.Add)\(CardId\.(\w+)", line)
        if m:
            rec["cards"].append(m.group(1))
            continue
        m = ASSIGN.match(line)
        if m and "(" not in m.group(2) and "." not in m.group(1):
            rec["fields"][m.group(1)] = lit(m.group(2))
    return rec


def parse_mod(path):
    src = open(path, encoding="utf-8").read()
    body = init_body(src, "public override void Init(int tier)")
    if body is None:
        return None
    rec = {"fields": {}, "tiers": {}}
    t = None
    for line in body.split("\n"):
        m = re.match(r"^\t+case (\d+):", line) or re.match(r"^\t\tif \(\w*\.?tier == (\d+)\)", line)
        if m:
            t = int(m.group(1)); continue
        m = re.match(r"^\t\t\t*(min|max) = (.+?);", line)
        if m:
            rec["tiers"].setdefault(t or 1, {})[m.group(1)] = lit(m.group(2)); continue
        m = ASSIGN.match(line)
        if m and "(" not in m.group(2):
            rec["fields"][m.group(1)] = lit(m.group(2))
    return rec


def parse_talent(path):
    src = open(path, encoding="utf-8").read()
    body = init_body(src, "public override void Init(TalentId id)")
    rec = {"fields": {}}
    for line in (body or "").split("\n"):
        m = ASSIGN.match(line)
        if m and "(" not in m.group(2):
            rec["fields"][m.group(1)] = lit(m.group(2))
    return rec


def main():
    root, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    gq = os.path.join(root, "GordianQuest")
    for prefix, fn_, name in (("Card_", parse_card, "cards"), ("Item_", parse_item, "items"),
                              ("ItemMod_", parse_mod, "mods"), ("Talent_", parse_talent, "talents")):
        res = {}
        for fn in sorted(os.listdir(gq)):
            if fn.startswith(prefix) and fn.endswith(".cs"):
                r = fn_(os.path.join(gq, fn))
                if r:
                    res[fn[len(prefix):-3]] = r
        json.dump(res, open(os.path.join(out, name + "_raw.json"), "w"), indent=1)
        print("pc", name, len(res))


if __name__ == "__main__":
    main()
