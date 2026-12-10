"""Extract game data from the Android (IL2CPP) build by emulating Init() methods.

usage: extract_android.py <android_unpacked_dir> <out_dir> [cards|talents|items|mods|heroes|all]
Requires Cpp2IL outputs in extract/android/{isil,cs} (see REFERENCE.md).
"""
import sys, os, json, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import il2cpp_emu as E
import il2cpp_meta as M

NS = "GordianQuest."
OBJ_NEW, ARR_NEW, WBARRIER, CLINIT = 0x1bcd8fc, 0x1bcd758, 0x1bcd620, 0x1bcd674
RVE_CTOR1 = "GordianQuest.ResultValueEntity::.ctor"   # (typeInfo, value, float eff, damageType) / (typeInfo, statusId, value, tags)

PRIMS = {"int", "float", "bool", "string", "long", "short", "byte", "double", "uint"}


def enum_name(typ, v):
    if not isinstance(v, int) or typ in PRIMS:
        return v
    names = M.enum(typ)
    if not names:
        return v
    if v >= 1 << 31:
        v -= 1 << 32
    return names.get(v, v)


def clean(v):
    if isinstance(v, float):
        return round(v, 4)
    if isinstance(v, (E.Obj, E.Sym, E.Ptr)) or v is None:
        return None
    if isinstance(v, tuple):
        return None
    return v


def decode_fields(cls, mem, sizes=None):
    F = M.class_fields(cls); T = M.field_types(cls)
    out = {}
    sizes = sizes or {}
    # bool/byte fields written as part of a wider store
    for off, name in F.items():
        if off in mem or T.get(name) != "bool":
            continue
        for k in (off - 1, off - 2, off - 3, off - 4, off - 5, off - 6, off - 7):
            if k in mem and isinstance(mem[k], int) and sizes.get(k, 4) > off - k:
                b = (mem[k] >> (8 * (off - k))) & 0xFF
                if b:
                    out[name] = True
                break
    for off, v in sorted(mem.items()):
        name = F.get(off)
        if not name:
            continue
        typ = T.get(name, "")
        if typ == "float" and isinstance(v, int):
            v = E._f32(v)
        elif typ not in ("float", "bool", "string") and isinstance(v, int) and v >= 1 << 31 and v < 1 << 32:
            v -= 1 << 32
        if typ == "bool" and isinstance(v, int):
            v = bool(v & 0xFF)
        v = clean(v)
        if v is None:
            continue
        out[name] = enum_name(typ, v)
    return out


def array_vals(obj, elem_type="int", size=4):
    if not isinstance(obj, E.Obj):
        return None
    vals = []
    for off in sorted(k for k in obj.mem if k >= 0x20):
        vals.append(enum_name(elem_type, obj.mem[off]))
    return vals


def emulate(cls, method="Init", args=None, fargs=None):
    addr = M.find_method(NS + cls, method)
    if addr is None:
        return None
    return E.Emu(addr, args=args or {"x1": 0}, fargs=fargs).run()


def rve_from_calls(emu):
    """map ResultValueEntity Obj id -> decoded dict, using ctor calls"""
    rv = {}
    for c in emu.calls:
        if c["target"] == RVE_CTOR1:
            a = c["args"]; obj = a[0]
            if not isinstance(obj, E.Obj):
                continue
            # distinguish overloads by whether arg[4] is an array/None and float arg present
            ctor_addr = c["addr"]
            ctors = [x for n, s, x in M.method_map()[1]["GordianQuest.ResultValueEntity"] if n == ".ctor"]
            if ctor_addr == ctors[0]:
                d = {"type": enum_name("EffectTypeInfo", a[1]), "value": clean(a[2]),
                     "eff": clean(c["fargs"][0]) if c["fargs"][0] is not None else 1.0,
                     "dmg": enum_name("DamageType", a[3])}
            else:
                d = {"type": enum_name("EffectTypeInfo", a[1]), "status": enum_name("StatusEffectId", a[2]),
                     "value": clean(a[3]), "tags": array_vals(a[4], "CardTag")}
            rv[obj.id] = (obj, d)
    # post-ctor field writes on the RVE object (e.g. rve.addedValueEffectiveness = x)
    rf = M.class_fields("ResultValueEntity"); rt = M.field_types("ResultValueEntity")
    for oid, (obj, d) in rv.items():
        for off, v in obj.mem.items():
            n = rf.get(off)
            if n and n not in ("typeInfo",):
                if rt.get(n) == "float" and isinstance(v, int):
                    v = E._f32(v)
                v = clean(v)
                if v is not None:
                    d.setdefault("set_" + n, enum_name(rt.get(n, ""), v))
    return rv


DICTS = {0x88: "values", 0x90: "masteredValues", 0x98: "aiValues", 0xA0: "masteredAIValues"}


def extract_card(cls):
    emu = emulate(cls)
    if emu is None:
        return None
    rec = {"class": cls, "fields": decode_fields(cls, emu.this.mem, emu.this.sizes)}
    rv = rve_from_calls(emu)
    other = []
    for c in emu.calls:
        a = c["args"]; t = c["target"]
        if isinstance(a[0], E.Sym) and isinstance(a[0].desc, tuple) and a[0].desc[0] == "this" and a[0].desc[1] in DICTS \
                and isinstance(a[2], E.Obj) and a[2].id in rv:
            key = enum_name("ValueId", a[1])
            rec.setdefault(DICTS[a[0].desc[1]], {})[key] = rv[a[2].id][1]
            continue
        short = t.split("::")[-1]
        if t.startswith("GordianQuest.SkillEntity::SetTags"):
            rec["tags"] = array_vals(a[1], "CardTag")
        elif t.startswith("GordianQuest.SkillEntity::SetHoverTerms"):
            rec.setdefault("hoverTerms", []).extend(array_vals(a[1], "StatusEffectId") or [])
        elif t.startswith("GordianQuest.SkillEntity::AddModifier"):
            rec.setdefault("modifiers", []).append(enum_name("SkillModifierId", a[1]))
        elif t.startswith("GordianQuest.SkillEntity::SetMasteryModifiers") or "Mastery" in short:
            rec.setdefault("masteryCalls", []).append({"fn": short, "args": [enum_name("SkillModifierId", x) if isinstance(x, int) else None for x in a[1:4]]})
        elif c["addr"] in (OBJ_NEW, ARR_NEW, WBARRIER, CLINIT) or t == RVE_CTOR1 or t.endswith("SkillEntity::Init"):
            continue
        else:
            other.append({"fn": t.replace(NS, ""), "args": [clean(x) for x in a[1:4]]})
    if other:
        rec["otherCalls"] = other
    return rec


def list_classes(prefix):
    return sorted(t[len(NS):] for t in M.method_map()[1] if t.startswith(NS + prefix) and "/" not in t and "<" not in t)


def _short(t):
    return t.replace(NS, "")


def is_this_field(v, cls, field):
    F = {n: o for o, n in M.class_fields(cls).items()}
    return isinstance(v, E.Sym) and isinstance(v.desc, tuple) and v.desc[0] == "this" and v.desc[1] == F.get(field)


# ---------------- talents ----------------
def extract_talent(cls):
    emu = emulate(cls, "Init", {"x1": 0})
    if emu is None:
        return None
    rec = {"class": cls, "fields": decode_fields(cls, emu.this.mem, emu.this.sizes)}
    calls = [{"fn": _short(c["target"]), "args": [clean(x) for x in c["args"][1:3]]} for c in emu.calls
             if c["addr"] not in (OBJ_NEW, ARR_NEW, WBARRIER, CLINIT) and not c["target"].endswith("TalentEntity::Init")]
    if calls:
        rec["calls"] = calls
    # stat-type effects: GQ_PrecalculateStats(unit) adds constants to unit.stats fields
    pre = M.find_method(NS + cls, "GQ_PrecalculateStats")
    if pre:
        rec["hasPrecalc"] = True
    return rec


# ---------------- items ----------------
def extract_item(cls, tier=1):
    emu = emulate(cls, "Init", {"x1": 0, "x2": tier})
    if emu is None:
        return None
    rec = {"class": cls, "fields": decode_fields(cls, emu.this.mem, emu.this.sizes)}
    mods_by_obj = {}
    cards = []
    for c in emu.calls:
        t = c["target"]; a = c["args"]
        if t.endswith("CraftFactory::Create"):
            mods_by_obj[c["ret"].id] = {"mod": enum_name("ItemModId", clean(a[0])), "tier": clean(a[1])}
        elif t.endswith("ItemEntity::AddCard") or t.endswith("ItemEntity::AddNativeCard"):
            cards.append(enum_name("CardId", a[1]))
        elif is_this_field(a[0], cls, "nativeCards") and isinstance(a[1], int):
            cards.append(enum_name("CardId", a[1]))
    # inlined nativeCards.Add: int stores into <this.nativeCards>._items[idx]
    nc_off = {n: o for o, n in M.class_fields(cls).items()}.get("nativeCards")
    def _mentions(desc, key):
        if desc == key:
            return True
        if isinstance(desc, tuple):
            return any(_mentions(d, key) for d in desc)
        return False
    for kind, desc, val in emu.log:
        if isinstance(val, int) and isinstance(desc, tuple) and _mentions(desc, "idx") and _mentions(desc, ("this", nc_off)):
            cards.append(enum_name("CardId", val))
    # innate mods: every CraftFactory.Create result (List.Add is inlined)
    innate = []
    mf = M.class_fields("ItemModEntity"); mt = M.field_types("ItemModEntity")
    for c in emu.calls:
        if c["ret"].id in mods_by_obj:
            m = dict(mods_by_obj[c["ret"].id])
            ov = decode_fields("ItemModEntity", c["ret"].mem, c["ret"].sizes)
            if "type" in ov:
                m["type"] = ov.pop("type")
            m.update({k: v for k, v in ov.items() if k in ("min", "max", "value")})
            innate.append(m)
    if cards:
        rec["cards"] = cards
    if innate:
        rec["innateMods"] = innate
    if rec["fields"].get("equipType") == "Rune":
        iid = {v: k for k, v in M.enum("ItemId").items()}.get(cls[5:])
        ga = M.find_method(NS + "ItemEntity", "GetRuneType")
        if iid is not None and ga:
            e = E.Emu(ga, args={"x0": iid}).run()
            rt = e.r.get("x0")
            if isinstance(rt, int):
                rec["runeType"] = enum_name("CoreStat", rt & 0xFFFFFFFF)
        gt = M.find_method(NS + "RuneSelectionDock", "GetRuneTier") or M.find_method(NS + "ItemEntity", "GetRuneTier")
        if iid is not None and gt:
            e = E.Emu(gt, args={"x0": iid, "x1": iid}).run()
            if isinstance(e.r.get("x0"), int):
                rec["runeTier"] = e.r["x0"] & 0xFFFFFFFF
        eff = []
        for name, sig, addr in M.method_map()[1].get(NS + cls, []):
            if not name.startswith("GQ_"):
                continue
            e = E.Emu(addr, args={"x1": E.Obj("instance"), "x2": E.Obj("arg2")}).run()
            for c in e.calls:
                if c["target"].endswith("CardEffectManager::ApplyEffect") and isinstance(c["args"][1], int):
                    eff.append({"hook": name, "status": enum_name("StatusEffectId", c["args"][1]), "value": clean(c["args"][2])})
        if eff:
            rec["runeEffects"] = eff
    other = [{"fn": _short(c["target"]), "args": [clean(x) for x in c["args"][:3]]} for c in emu.calls
             if c["addr"] not in (OBJ_NEW, ARR_NEW, WBARRIER, CLINIT) and "::" in c["target"]
             and not c["target"].endswith(("ItemEntity::Init", "CraftFactory::Create", "ItemEntity::AddCard"))]
    if other:
        rec["otherCalls"] = other
    return rec


# ---------------- item mods (affixes) ----------------
def extract_mod(cls):
    F = {n: o for o, n in M.class_fields(cls).items()}
    tiers = {}
    base = None
    for tier in range(1, 6):
        addr = M.find_method(NS + cls, "Init")
        if addr is None:
            return None
        emu = E.Emu(addr, args={"x1": tier})
        emu.this.mem[F["tier"]] = tier
        emu.run()
        f = decode_fields(cls, emu.this.mem, emu.this.sizes)
        f.pop("tier", None)
        if base is None:
            base = {k: v for k, v in f.items() if k not in ("min", "max")}
        tiers[tier] = {k: f.get(k) for k in ("min", "max")}
    rec = {"class": cls, "fields": base}
    mt = base.get("maxTiers") or 1
    rec["tiers"] = {t: v for t, v in tiers.items() if t <= max(1, mt)}
    return rec


# ---------------- static tables ----------------
def static_tables(cls, method):
    addr = M.find_method(NS + cls, method) or M.find_method(cls, method)
    emu = E.Emu(addr, max_steps=3000000).run()
    SF = M.static_fields(cls)
    out = {}
    for kind, key, obj in emu.log:
        if not isinstance(obj, E.Obj) or not isinstance(key, tuple):
            continue
        off = key[1]
        if off not in SF:
            continue
        name, typ = SF[off]
        if typ.endswith("[]"):
            out[name] = array_vals(obj, typ[:-2])
        elif typ.startswith("Dictionary<"):
            kt, vt = [x.strip() for x in typ[11:-1].split(",")]
            d = {}
            for c in emu.calls:
                if c["args"][0] is obj and isinstance(c["args"][1], int):
                    val = c["fargs"][0] if vt in ("Single", "float") else enum_name(vt, c["args"][2])
                    d[enum_name(kt, c["args"][1])] = clean(val)
            out[name] = d
        elif typ.startswith("List<"):
            et = typ[5:-1]
            out[name] = [enum_name(et, c["args"][1]) for c in emu.calls if c["args"][0] is obj and isinstance(c["args"][1], int)]
    return out


# ---------------- heroes ----------------
HEROES = ["Swordhand", "Cleric", "Ranger", "Scoundrel", "Spellbinder", "Druid", "Bard", "Warlock", "Golemancer", "Monk"]


def extract_hero(h):
    cls = "Unit_Hero" + h
    uid = {v: k for k, v in M.enum("UnitId").items()}["Hero" + h]
    emu = emulate(cls, "Init", {"x1": uid})
    rec = {"class": cls, "unitId": "Hero" + h, "fields": decode_fields(cls, emu.this.mem, emu.this.sizes)}
    F = M.class_fields(cls)
    stats_off = {n: o for o, n in F.items()}["stats"]
    so = emu.this.mem.get(stats_off)
    if isinstance(so, E.Obj):
        rec["stats"] = decode_fields("UnitStatsData", so.mem, so.sizes)
    specs = []
    for i in range(4):
        e = emulate(cls, "GetStartingStats", {"x1": i})
        x0, x1 = e.r.get("x0"), e.r.get("x1")
        st = None
        if isinstance(x0, int) and isinstance(x1, int):
            st = {"strength": x0 & 0xFFFFFFFF, "dexterity": (x0 >> 32) & 0xFFFFFFFF, "intelligence": x1 & 0xFFFFFFFF}
        e2 = emulate(cls, "GetStartingHeroCards", {"x1": i})
        deck = [enum_name("CardId", c["args"][0]) for c in e2.calls if c["target"].endswith("CardFactory::Create")] if e2 else None
        specs.append({"index": i, "stats": st, "deck": deck})
    rec["specializations"] = specs
    # schools + camp talents (UnitSkillsData.SetDefaultSkills(unitId))
    e3 = E.Emu(M.find_method(NS + "UnitSkillsData", "SetDefaultSkills"), args={"x1": uid}).run()
    rec["schools"] = [enum_name("CardSchool", c["args"][1]) for c in e3.calls if c["target"].endswith("UnitSkillsData::AddSchool")]
    rec["campTalents"] = [enum_name("TalentId", c["args"][0]) for c in e3.calls if c["target"].endswith("TalentFactory::Create")]
    return rec


# ---------------- stat effects (GQ_PrecalculateStats / PostcalculateStats / rune hooks) ----------------
STAT_HOOKS = ("GQ_PrecalculateStats", "GQ_PostcalculateStats", "GQ_ApplyRuneEffectToPrecalculateStats")


def _probe(cls, hook_addr, value=None, color=None, level=0):
    SF = M.class_fields("UnitStatsData"); ST = M.field_types("UnitStatsData")
    stats = E.Obj("stats")
    for off, n in SF.items():
        if ST.get(n) in ("int", "float"):
            stats.mem[off] = 0
            stats.sizes[off] = 4
    lvl = {n: o for o, n in SF.items()}.get("level")
    if lvl is not None:
        stats.mem[lvl] = level
    unit = E.Obj("unit")
    unit.mem[{n: o for o, n in M.class_fields("UnitEntity").items()}["stats"]] = stats
    sock = E.Obj("socket")
    if color is not None:
        sock.mem[{n: o for o, n in M.class_fields("ItemSocketEntity").items()}["color"]] = color
    emu = E.Emu(hook_addr, args={"x1": unit, "x2": sock})
    if value is not None:
        vo = {n: o for o, n in M.class_fields(cls).items()}.get("value")
        if vo is not None:
            emu.this.mem[vo] = value
    stats_ptr_field = {n: o for o, n in M.class_fields("UnitEntity").items()}["stats"]
    emu.sym_objs = False
    emu.run()
    out = {}
    for off, v in stats.mem.items():
        n = SF.get(off)
        if n is None:
            continue
        if ST.get(n) == "float" and isinstance(v, int):
            v = E._f32(v)
        if isinstance(v, (int, float)) and v != 0 and n != "level":
            if isinstance(v, int) and v >= 1 << 31:
                v -= 1 << 32
            out[n] = round(v, 4)
    return out


def extract_stat_effects():
    res = {"mods": {}, "talents": {}, "runes": {}}
    for prefix, key in (("ItemMod_", "mods"), ("Talent_", "talents"), ("Item_", "runes")):
        for cls in list_classes(prefix):
            hooks = [(n, a) for n, sig, a in M.method_map()[1].get(NS + cls, []) if n in STAT_HOOKS]
            if not hooks:
                continue
            rec = {}
            # talents granted by the affix (ItemMod_Talent_X -> unit.skills.AddTalentFromItem(X))
            for n, a in hooks:
                e = E.Emu(a, args={"x1": E.Obj("unit")}).run()
                for c in e.calls:
                    if c["target"].endswith("AddTalentFromItem") and isinstance(c["args"][1], int):
                        rec.setdefault("grantsTalent", enum_name("TalentId", c["args"][1]))
            for n, a in hooks:
                try:
                    if key == "mods":
                        d1, d2 = _probe(cls, a, value=10), _probe(cls, a, value=20)
                        d3 = _probe(cls, a, value=10, level=60)
                        if d3 != d1:   # "unit.stats.level / value" style
                            for f in d3:
                                rec[f] = {"levelDivValue": True, "sign": 1 if d3[f] > 0 else -1}
                            continue
                        for f in set(d1) | set(d2):
                            c = (d2.get(f, 0) - d1.get(f, 0)) / 10
                            k = d1.get(f, 0) - 10 * c
                            rec[f] = {"perValue": round(c, 4), "flat": round(k, 4)}
                    elif key == "runes":
                        per = {}
                        for col, cname in enumerate(["Red", "Green", "Blue", "White"]):
                            d = _probe(cls, a, color=col)
                            if d:
                                per[cname] = d
                        if per:
                            vals = list(per.values())
                            rec.update(vals[0] if all(v == vals[0] for v in vals) else {"byColor": per})
                    else:
                        d = _probe(cls, a)
                        rec.update({f: {"flat": v} for f, v in d.items()})
                except Exception as ex:
                    rec["error"] = repr(ex)
            if rec:
                res[key][cls.split("_", 1)[1]] = rec
    return res


def run_all(prefix, fn, strip):
    res = {}
    for cls in list_classes(prefix):
        try:
            r = fn(cls)
        except Exception as ex:
            import traceback
            r = {"class": cls, "error": repr(ex), "tb": traceback.format_exc()[-400:]}
        if r:
            res[cls[strip:]] = r
    return res


def main():
    lib_dir, out = sys.argv[1], sys.argv[2]
    what = sys.argv[3] if len(sys.argv) > 3 else "all"
    E.load(os.path.join(lib_dir, "lib", "arm64-v8a", "libil2cpp.so"))
    mpath = os.path.join(lib_dir, "assets", "bin", "Data", "Managed", "Metadata", "global-metadata.dat")
    import il2cpp_metadata
    md = il2cpp_metadata.Metadata(mpath)
    pid = max(md.find_type("<PrivateImplementationDetails>"), key=lambda t: t[1]["field_count"])[1]["fieldStart"]
    E.load_metadata(mpath, pid)
    import pickle
    cache = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "extract", "android", "statics.pkl")
    if os.path.exists(cache):
        E.STATICS.update(pickle.load(open(cache, "rb")))
    else:
        print("static ctors emulated:", E.run_static_ctors())
        pickle.dump(dict(E.STATICS), open(cache, "wb"))
    print("statics:", len(E.STATICS))
    os.makedirs(out, exist_ok=True)
    if what in ("cards", "all"):
        res = {}
        for cls in list_classes("Card_"):
            try:
                r = extract_card(cls)
            except Exception as ex:
                r = {"class": cls, "error": repr(ex)}
            if r:
                res[cls[5:]] = r
        json.dump(res, open(os.path.join(out, "cards_raw.json"), "w"), indent=1)
        print("cards", len(res), "errors", sum(1 for r in res.values() if "error" in r))
    jobs = {
        "talents": lambda: run_all("Talent_", extract_talent, 7),
        "items": lambda: run_all("Item_", extract_item, 5),
        "mods": lambda: run_all("ItemMod_", extract_mod, 8),
        "heroes": lambda: {h: extract_hero(h) for h in HEROES},
        "stateffects": extract_stat_effects,
        "tables": lambda: {"CardFactory": static_tables("CardFactory", ".cctor"),
                           "TalentFactory": static_tables("TalentFactory", ".cctor"),
                           "CraftFactory": static_tables("CraftFactory", "Init")},
    }
    for name, job in jobs.items():
        if what in (name, "all"):
            res = job()
            json.dump(res, open(os.path.join(out, name + "_raw.json"), "w"), indent=1)
            errs = [k for k, v in res.items() if isinstance(v, dict) and "error" in v]
            print(name, len(res), "errors", len(errs), errs[:5])


if __name__ == "__main__":
    main()
