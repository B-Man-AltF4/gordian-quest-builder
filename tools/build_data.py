"""Assemble the builder's data files from the Android extraction (source of truth) + Android English strings.

usage: build_data.py [android_data_dir] [strings.json] [out_dir]
defaults: extract/android/data  extract/android/strings_en.json  web/data
"""
import sys, os, json, re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
AD = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "extract", "android", "data")
SF = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "extract", "android", "strings_en.json")
OUT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, "web", "data")
os.makedirs(OUT, exist_ok=True)

S = json.load(open(SF))
load = lambda n: json.load(open(os.path.join(AD, n + "_raw.json")))
cards_raw, talents_raw, items_raw, mods_raw = load("cards"), load("talents"), load("items"), load("mods")
heroes_raw, tables = load("heroes"), load("tables")
SE = load("stateffects")


def t(key, default=None):
    v = S.get(key)
    return v.replace("\r\n", "\n") if isinstance(v, str) else default


def dump(name, obj):
    path = os.path.join(OUT, name + ".json")
    json.dump(obj, open(path, "w"), ensure_ascii=False, separators=(",", ":"))
    print(f"{name}.json  {os.path.getsize(path) / 1024:.0f} KB")


# ---------------- schools & pools ----------------
CF = tables["CardFactory"]
HERO_IDS = ["Swordhand", "Cleric", "Ranger", "Scoundrel", "Spellbinder", "Druid", "Bard", "Warlock", "Golemancer", "Monk"]
schools = {}
for h in HERO_IDS:
    for sc in heroes_raw[h]["schools"]:
        schools[sc] = {
            "id": sc, "hero": "Hero" + h, "name": t(f"Skills/{sc}", sc), "desc": t(f"Skills/{sc}_desc"),
            "path": t(f"Skills/{sc}_path"),
            "tiers": {str(n): CF.get(f"{sc}Tier{n}") or [] for n in (1, 2, 3)},
            "rankable": {str(n): CF.get(f"{sc}Tier{n}_Rankable") or [] for n in (1, 2, 3)},
            "codex": {str(n): CF.get(f"{sc}Tier{n}_Codex") or [] for n in (1, 2, 3)},
        }
extra_lists = {k: v for k, v in CF.items() if not re.search(r"Tier[123](_Rankable|_Codex)?$", k)}

# ---------------- cards ----------------
player = set()
for sc in schools.values():
    for lst in list(sc["tiers"].values()) + list(sc["codex"].values()):
        player.update(lst)
for h in heroes_raw.values():
    for sp in h["specializations"]:
        player.update(sp["deck"] or [])
for it in items_raw.values():
    player.update(it.get("cards") or [])
for cid, c in cards_raw.items():
    f = c.get("fields", {})
    if f.get("requiredHero1") not in (None, "None") or f.get("synergyRank"):
        player.add(cid)
rankable = {x for sc in schools.values() for lst in sc["rankable"].values() for x in lst}

KEEP = ["cardType", "tier", "school", "stat", "baseAPCost", "masteredAPCost", "baseSPCost", "baseSPCost2", "isExpendable",
        "isMasteredExpendable", "intent", "actionType", "selectPattern", "aoePattern", "targetGroup", "numHits",
        "damagePerHit", "requiredHero1", "requiredHero2", "synergyRank", "linkedSkill", "comboValue", "masteredComboValue",
        "variant1", "variant2", "variant3", "castDelay", "spendAllAP"]


def vals(d):
    if not d:
        return None
    out = {}
    for k, v in d.items():
        o = {kk: vv for kk, vv in v.items() if vv is not None and not (kk == "dmg" and vv == "Physical") and not (kk == "eff" and vv == 1.0)}
        for kk in list(o):
            if kk.startswith("set_"):
                o[kk[4:]] = o.pop(kk)
        out[k] = o
    return out


CARD_ART_DIR = os.path.join(OUT, "..", "assets", "cards")
CARD_ART = {f[:-5].lower(): f[:-5] for f in os.listdir(CARD_ART_DIR)} if os.path.isdir(CARD_ART_DIR) else {}


def card_art(cid, school):
    """SkillCard.LoadCardArt: art named after the card id, else the school's generic '_<School>' art."""
    if cid.lower() in CARD_ART:
        return CARD_ART[cid.lower()]
    sch = "Enemy" if school in (None, "EnemyDiscardable", "Ally", "None") else school
    return CARD_ART.get(f"_{sch}".lower(), "_Enemy")


cards = {}
for cid in sorted(player):
    c = cards_raw.get(cid)
    if not c:
        continue
    f = c.get("fields", {})
    rec = {"id": cid, "name": t(f"Skills/{cid}", cid), "desc": t(f"Skills/{cid}_desc"),
           "masteredDesc": t(f"Skills/{cid}_mastered_desc")}
    for k in KEEP:
        v = f.get(k)
        if v not in (None, "None", 0, False) or k in ("tier", "baseAPCost"):
            rec[k] = v if v is not None else 0
    rec.setdefault("stat", f.get("stat") or "Strength")
    rec.setdefault("cardType", f.get("cardType") or "Skill")
    rec["maxRank"] = 1 if rec["stat"] == "Universal" else 4
    rec["art"] = card_art(cid, f.get("school"))
    rec["rankable"] = cid in rankable
    for k in ("values", "masteredValues"):
        v = vals(c.get(k))
        if v:
            rec[k] = v
    for k in ("tags", "hoverTerms", "modifiers"):
        if c.get(k):
            rec[k] = c[k]
    cards[cid] = rec
dump("cards", cards)

# ---------------- keywords (status effects / modifiers / tags) ----------------
kw = {}
for c in cards.values():
    for term in (c.get("hoverTerms") or []) + (c.get("modifiers") or []):
        if term not in kw and t(f"UI/{term}"):
            kw[term] = {"name": t(f"UI/{term}"), "desc": t(f"UI/{term}_desc")}
dump("keywords", kw)

# ---------------- talents ----------------
TF = tables["TalentFactory"]
tier_of = {}
for n, key in ((1, "Tier1Talents"), (2, "Tier2Talents"), (3, "Tier3Talents")):
    for tid in TF.get(key) or []:
        tier_of.setdefault(tid, []).append(n)
camp_owner = {tid: "Hero" + h for h, hr in heroes_raw.items() for tid in hr["campTalents"]}
talents = {}
for tid, r in talents_raw.items():
    f = r["fields"]
    talents[tid] = {
        "id": tid, "name": t(f"Talents/{tid}", tid), "desc": t(f"Talents/{tid}_desc"),
        "tiers": tier_of.get(tid, []), "type": f.get("talentType", "Normal"),
        "req": {k[8:].lower()[:3]: f[k] for k in ("requiredStr", "requiredDex", "requiredInt") if f.get(k)},
        "hero": camp_owner.get(tid),
    }
    if SE["talents"].get(tid):
        talents[tid]["stats"] = {k: v["flat"] for k, v in SE["talents"][tid].items() if isinstance(v, dict) and "flat" in v}
# talents without an icon in the extracted art: the site shows the generic talent icon instead of requesting a missing file
TALENT_ART_DIR = os.path.join(OUT, "..", "assets", "talents")
if os.path.isdir(TALENT_ART_DIR):
    _have = {f[:-5] for f in os.listdir(TALENT_ART_DIR)}
    for _tid, _t in talents.items():
        if _tid not in _have:
            _t["noArt"] = True
dump("talents", talents)

# ---------------- affixes ----------------
CR = tables["CraftFactory"]
affixes = {}
for mid, r in mods_raw.items():
    f = r["fields"]
    affixes[mid] = {
        "id": mid, "text": t(f"ItemMods/ItemMod_{mid}"), "affixName": t(f"ItemMods/ItemMod_{mid}_affix"),
        "kind": f.get("affixType", "None"), "maxTiers": f.get("maxTiers", 1),
        "tiers": {k: v for k, v in r["tiers"].items() if v.get("min") is not None or v.get("max") is not None},
    }
    se = dict(SE["mods"].get(mid) or {})
    if se.pop("grantsTalent", None):
        affixes[mid]["grantsTalent"] = SE["mods"][mid]["grantsTalent"]
    se.pop("error", None)
    if se:
        affixes[mid]["stats"] = se
pools = {k: v for k, v in CR.items() if isinstance(v, dict)}
dump("affixes", {"affixes": affixes, "pools": pools})

# ---------------- items ----------------
EQUIP_SLOTS = {
    "Headgear": ["Headgear"], "LightArmor": ["BodyArmor"], "MediumArmor": ["BodyArmor"], "HeavyArmor": ["BodyArmor"],
    "Gloves": ["Gloves"], "Boots": ["Boots"], "Amulet": ["Amulet"], "Ring": ["Ring1", "Ring2"], "Belt": ["Belt"],
    "Talisman": ["Talisman"], "Dagger": ["MainHand", "Offhand"], "Sword": ["MainHand", "Offhand"], "TwoHandedSword": ["MainHand"],
    "BluntWeapon": ["MainHand", "Offhand"], "Spear": ["MainHand"], "Wand": ["MainHand", "Offhand"], "Scepter": ["MainHand", "Offhand"],
    "Staff": ["MainHand"], "Bow": ["MainHand"], "Crossbow": ["MainHand"], "Shield": ["Offhand"], "OffhandItem": ["Offhand"],
    "ArcaneFocus": ["Offhand"], "Quiver": ["Offhand"], "CombatGear": ["Offhand"], "SpecialTools": ["Offhand"], "Curio": ["Offhand"],
    "Rune": [], "AttunedGem": [],
}
ART_DIR = os.path.join(OUT, "..", "assets", "items")
ART = {f[:-5].lower(): f[:-5] for f in os.listdir(ART_DIR)} if os.path.isdir(ART_DIR) else {}
PLACEHOLDER = {"LightArmor": "CasterArmor", "TwoHandedSword": "Sword", "Spear": "Polearm", "Wand": "Staff", "Scepter": "BluntWeapon",
               "Bow": "Weapon", "Crossbow": "Weapon", "ArcaneFocus": "OffhandItem", "Quiver": "OffhandItem", "CombatGear": "OffhandItem",
               "SpecialTools": "OffhandItem", "Curio": "OffhandItem", "Talisman": "Amulet"}


def item_art(iid, et):
    if iid.lower() in ART:
        return ART[iid.lower()]
    ph = "placeholder_categories_" + PLACEHOLDER.get(et, et)
    return ph if ph.lower() in ART else "placeholder_categories_Weapon"


WEAPONS = {"Weapon", "BluntWeapon", "Bow", "Dagger", "Crossbow", "Scepter", "Staff", "Spear", "Sword", "TwoHandedSword", "Wand"}
OFFHAND = {"OffhandItem", "ArcaneFocus", "Shield", "CombatGear", "SpecialTools", "Quiver"}


def item_slots(et, two_handed):
    """ItemEntity.BelongsInSlot + FitsInOffhand (one-handed weapons may also go in the off-hand)."""
    if et in WEAPONS:
        return ["MainHand"] if two_handed else ["MainHand", "Offhand"]
    if et in OFFHAND:
        return ["Offhand"]
    if et in ("Ring", "Curio"):
        return ["Ring1", "Ring2"]
    return EQUIP_SLOTS.get(et, [])


items = {}
for iid, r in items_raw.items():
    f = r["fields"]
    et = f.get("equipType")
    if et not in EQUIP_SLOTS or not t(f"Items/{iid}"):   # no game text = unused/unreleased item
        continue
    rec = {"id": iid, "name": t(f"Items/{iid}", iid), "desc": t(f"Items/{iid}_desc"), "flavor": t(f"Items/{iid}_flavor"),
           "art": item_art(iid, et),
           "type": et, "slots": item_slots(et, bool(f.get("isTwoHanded"))), "rarity": f.get("rarity", "Common")}
    req = {k[8:].lower()[:3]: f[k] for k in ("requiredStr", "requiredDex", "requiredInt") if f.get(k)}
    if req:
        rec["req"] = req
    for k in ("isTwoHanded", "forHero", "runeRequiresAttachedCard", "isUnstable"):
        if f.get(k) not in (None, False, "None", 0):
            rec[k] = f[k]
    two = bool(f.get("isTwoHanded"))
    base = {"Headgear": "Headgear", "MediumArmor": "BodyArmor", "HeavyArmor": "BodyArmor", "LightArmor": "CasterBodyArmor",
            "Gloves": "Glove", "Boots": "Boot", "Bow": "Ranged2H" if two else "Ranged", "Crossbow": "Ranged2H" if two else "Ranged",
            "Dagger": "Melee2H" if two else "Melee", "Sword": "Melee2H" if two else "Melee", "TwoHandedSword": "Melee2H",
            "BluntWeapon": "Melee2H" if two else "Melee", "Spear": "Melee2H" if two else "Melee", "OffhandItem": "Melee",
            "ArcaneFocus": "ArcaneFocus", "CombatGear": "CombatGear", "SpecialTools": "SpecialTools", "Shield": "Shield",
            "Quiver": "Quiver", "Wand": "Caster2H" if two else "Caster", "Scepter": "Caster2H" if two else "Caster",
            "Staff": "Caster2H" if two else "Caster", "Amulet": "Amulet", "Ring": "Ring", "Belt": "Belt"}.get(et)
    if base:
        rec["pools"] = [base + "Prefixes", base + "Suffixes"]
    elif et == "Talisman":
        rec["pools"] = ["TalismanModPool1", "TalismanModPool2", "TalismanModPool3"]
    if r.get("cards"):
        rec["cards"] = r["cards"]
    if r.get("innateMods"):
        rec["innateMods"] = [{k: v for k, v in m.items() if v is not None and k != "tier"} for m in r["innateMods"] if m.get("mod")]
    items[iid] = rec
dump("items", items)

# ---------------- heroes ----------------
heroes = {}
for h in HERO_IDS:
    r = heroes_raw[h]; uid = "Hero" + h
    heroes[uid] = {
        "id": uid, "class": t(f"Units/{uid}", h), "name": t(f"Units/{uid}_name", h), "desc": t(f"Units/{uid}_desc"),
        "base": {k: r["stats"].get(k) for k in ("baseHp", "baseAp", "baseInitiative", "baseStrength", "baseDexterity", "baseIntelligence")},
        "row": ["Front", "Mid", "Back"][r["stats"].get("preferredRow", 0) or 0] if isinstance(r["stats"].get("preferredRow", 0), int) else r["stats"].get("preferredRow"),
        "schools": r["schools"],
        "specializations": [{"index": s["index"], "stats": s["stats"], "deck": s["deck"],
                             "focus": None if s["index"] == 0 else r["schools"][s["index"] - 1]} for s in r["specializations"]],
        "campTalents": r["campTalents"],
    }
dump("heroes", heroes)
dump("schools", schools)

# ---------------- grid rules (verified identical on Android & PC) ----------------
grid = {
    "nodeCost": 1, "skillPointsPerLevel": 1, "maxLevel": 100,
    "blockThresholds": [4, 8, 12, 17, 22, 27, 33, 39, 45, 53, 61, 70, 79, 89, 99], "thresholdEveryAfter100": 10,
    "blockShape": {"rows": [[0], [1, 2, 3], [4, 5, 6, 7, 8], [9, 10, 11], [12]], "center": 6},
    "links": [[0, 2], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [5, 6], [5, 9], [6, 7], [6, 10], [7, 8], [7, 11], [9, 10], [10, 11], [10, 12]],
    "crossLinks": {"tr": [[0, 4], [3, 9], [8, 12]], "br": [[8, 0], [11, 1], [12, 4]], "bl": [[4, 0], [9, 3], [12, 8]], "tl": [[0, 8], [1, 11], [4, 12]]},
    "startBlock": {"6": "StartNode", "corners": [0, 4, 8, 12], "cornerPool": ["TalentTier1", "IncreaseSkillRank", "IncreaseSkillRank", "HP"],
                   "edges": [1, 3, 9, 11], "edgePool": ["RandomSkillFromAllSchools", "HP", "Initiative", "RandomSkillFromAllSchools"],
                   "inner": [2, 5, 7, 10], "innerPool": ["AddStatPoint", "AddStatPoint", "HP", "Initiative"]},
    "specialPools": {
        "2": ["MasteryPoint", "Add2StatPoints", "TalentTier1", "RareSkill", "RefineSkill", "ReducedMinimumDeckSize"],
        "3": ["TalentTier1", "MasteryPoint", "RareSkill", "RefineSkill", "ReducedMinimumDeckSize"],
        "4": ["SynergySocket", "TalentTier2", "EpicSkill", "MasteryPoint", "RareSkill"],
        "5": ["AP", "Add2StatPoints", "RareSkill", "RefineSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "6": ["TalentTier3", "EpicSkill", "RareSkill", "MasteryPoint", "RefineSkill"],
        "7": ["Add2StatPoints", "RareSkill", "RefineSkill", "AssimilateSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "8": ["TalentTier2", "RareSkill", "MasteryPoint"],
        "9": ["AP", "Add2StatPoints", "CloneSkill", "RareSkill", "AssimilateSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "10": ["TalentTier1", "EpicSkill", "RareSkill", "MasteryPoint", "SynergySocket"],
        "11": ["Add2StatPoints", "RareSkill", "AssimilateSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "12": ["TalentTier3", "EpicSkill", "CloneSkill", "RareSkill", "MasteryPoint"],
        "13": ["Add2StatPoints", "AssimilateSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "14": ["Add2StatPoints", "TalentTier2", "MasteryPoint"],
        "15": ["Add2StatPoints", "AssimilateSkill", "ReducedMinimumDeckSize", "MasteryPoint"],
        "16+": ["Add2StatPoints"],
    },
    "fillerPool": ["IncreaseSkillRank"] * 5 + ["RandomSkillFromAllSchools"] * 2 + ["HP", "Initiative", "AddStatPoint", "AddStatPoint", "RareSkill"],
    "nodeValues": {"HP": 5, "Initiative": 3, "AP": 1, "AddStatPoint": 1, "Add2StatPoints": 2},
    "nodeText": {k: {"name": t(n), "desc": t(d)} for k, (n, d) in {
        "RareSkill": ("UI/Rare Skill", "UI/rare_skill_desc"), "ReducedMinimumDeckSize": ("UI/Reduced Minimum Deck Size", "UI/reduced_minimum_deck_size_desc"),
        "AssimilateSkill": ("UI/Assimilate Skill", "UI/assimilate_skill_desc"), "SynergySocket": ("UI/Synergy Socket", "UI/synergy_socket_desc"),
        "RandomSkillFromAllSchools": ("UI/Learn Skill", "UI/learn_skill_desc2"), "MasteryPoint": ("UI/Skill Mastery", "UI/skill_mastery_desc"),
        "RefineSkill": ("UI/Refine", "UI/refine_skill_desc"), "IncreaseSkillRank": ("UI/Increase Skill Rank", "UI/increase_skill_rank_desc"),
        "AddStatPoint": ("UI/Add Stat Point", "UI/add_stat_point_desc"), "Add2StatPoints": ("UI/Add Stat Point", "UI/add_stat_point2_desc"),
        "TalentTier1": ("UI/Tier 1 Talent Socket", "UI/unlock_talent_socket_desc"), "TalentTier2": ("UI/Tier 2 Talent Socket", "UI/unlock_talent_socket_desc"),
        "TalentTier3": ("UI/Tier 3 Talent Socket", "UI/unlock_talent_socket_desc"), "CloneSkill": ("UI/Clone Skill", "UI/clone_skill_desc"),
        "HP": ("UI/Increase HP", "UI/hp_skill_desc"), "AP": ("UI/Increased AP", "UI/increased_ap_desc"),
        "Initiative": ("UI/Increase Initiative", "UI/initiative_skill_desc"),
    }.items()},
    "talentPointLevels": [3, 6, 9, 12, 15, 18, 21, 24, 27, 30],
}
dump("grid", grid)

# ---------------- sockets ----------------
sockets = {
    "maxPerItem": 3, "colors": ["Red", "Green", "Blue", "White"],
    "types": ["Rune", "MeleeAttackSkill", "RangedAttackSkill", "DefenseSkill", "MoveSkill", "SpellSkill", "AnySkill"],
    "byType": {
        "LightArmor|MediumArmor|HeavyArmor": {"min": 2, "max": 3, "minSkill": 1},
        "Headgear|Boots|Gloves": {"min": 2, "max": 2, "minSkill": 1},
        "Amulet|Belt|Ring|ArcaneFocus|CombatGear|SpecialTools": {"min": 1, "max": 1, "minSkill": 0},
        "Dagger|Sword|BluntWeapon|Spear|OffhandItem|Shield|Wand|Scepter|Quiver|Bow|Crossbow": {"min": 2, "max": 2, "minSkill": 1},
        "TwoHanded": {"min": 2, "max": 3, "minSkill": 1},
    },
    "legendaryMinSkill": 0,
    "runes": {iid: {"id": iid, "name": t(f"Items/{iid}", iid), "desc": t(f"Items/{iid}_desc"),
                    "requiresAttachedCard": bool(r["fields"].get("runeRequiresAttachedCard")),
                    "color": {"Strength": "R", "Dexterity": "G", "Intelligence": "B"}.get(r.get("runeType"), "W"),
                    "tier": r.get("runeTier"), "art": item_art(iid, "Rune"),
                    **({"actualEffects": r["runeEffects"]} if r.get("runeEffects") else {}),
                    **({"stats": SE["runes"][iid]} if SE["runes"].get(iid) else {})}
              for iid, r in items_raw.items() if r["fields"].get("equipType") == "Rune"},
}
dump("sockets", sockets)

# ---------------- enums needed to read game saves (identical numbering in the PC and Android builds) ----------------
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import il2cpp_meta as _M
dump("enums", {e: {str(k): v for k, v in _M.enum(e).items()} for e in (
    "UnitId", "CardSchool", "SkillNodeType", "TalentId", "CardId", "ItemId", "ItemModId", "CoreStat", "SocketType", "SocketColor",
    "ItemRarity", "PropertyType", "CampaignId", "Difficulty", "GameMode", "RealmModeVariant", "RenownMilestoneId", "ProfileState")})
print("player cards:", len(cards), "schools:", len(schools), "talents:", len(talents), "items:", len(items), "affixes:", len(affixes))
