"""Export game art used by the builder into web/assets/ (LOCAL USE ONLY — the art belongs to Mixed Realms;
get permission before publishing it).

usage: extract_art.py [GordianQuest_Data dir] [web/assets]
"""
import sys, os, re
import UnityPy

DATA = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/Lutris/Gordian Quest/GordianQuest_Data")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web", "assets")
SA = os.path.join(DATA, "StreamingAssets")

UI_PATTERNS = re.compile(r"^(slot_icon_\w+|slot_icons_ring|crest_hero_\w+|btn_node_\w+|icn_node_\w+|icn_stat_\w+|icn_hp|icn_hp_big|icn_sp|icn_ap|"
                         r"icn_initiative|icn_exhaustion|icn_charge_\w+|icn_dmg_\w+_def|socket_\w+|talent_\w+|tier_\d|tier\d_normal\w*|"
                         r"card_frame_(skill|passive|trigger)_(tier\d|purple|turquoise)|card_ap_orb|card_sch_orb|card_back_tier\d|panel_\w+|frame_\w+|"
                         r"bg_skillgrid_bw|bg_page_stats|bg_generic|bg_tavern|lock|icn_lock|icn_locked|icn_hero_\w+|icn_talent|icn_skills|icn_items|"
                         r"icn_unequip|icn_trash|icn_general_\w+|RankPip|RankPipCurrent|skill_node_\w+|skill_block_connectors_base|grid_bg|"
                         r"icn_row_\w+|icn_skillblock_normal|icn_level_up|stat_\w+|card_addstat_\w+)$")


def save(img, path, max_side):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if max_side and max(img.size) > max_side:
        img = img.copy()
        img.thumbnail((max_side, max_side))
    img.save(path, "WEBP", quality=84, method=4)


def export_bundle(bundle, sub, max_side, name_fn=lambda n: n, keep=lambda n: True):
    env = UnityPy.load(os.path.join(SA, bundle))
    n = 0
    for o in env.objects:
        if o.type.name != "Sprite":
            continue
        try:
            sp = o.read()
            name = sp.m_Name
            if not keep(name):
                continue
            out = os.path.join(OUT, sub, name_fn(name) + ".webp")
            if os.path.exists(out):
                continue
            save(sp.image, out, max_side)
            n += 1
        except Exception:
            pass
    print(f"{sub}: {n}")


def export_ui():
    env = UnityPy.load(DATA)
    n = 0
    for o in env.objects:
        if o.type.name != "Sprite":
            continue
        try:
            sp = o.read()
            if not UI_PATTERNS.match(sp.m_Name):
                continue
            out = os.path.join(OUT, "ui", sp.m_Name + ".webp")
            if os.path.exists(out):
                continue
            big = sp.m_Name.startswith(("bg_", "panel_", "frame_"))
            save(sp.image, out, 1600 if big else 256)
            n += 1
        except Exception:
            pass
    print(f"ui: {n}")


if __name__ == "__main__":
    export_ui()
    export_bundle("itemart", "items", 192)
    export_bundle("talents", "talents", 128)
    export_bundle("skilltreeicons", "schools", 128)
    export_bundle("statusicons", "status", 64)
    export_bundle("headshots", "heroes", 320, keep=lambda n: re.fullmatch(r"headshot_Hero[A-Za-z]+", n) is not None,
                  name_fn=lambda n: n.replace("headshot_", ""))
    export_bundle("battlecardart", "cards", 256)
