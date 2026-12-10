import { D, art, richText, typeLabel, RARITY } from "../data.js";
import { h, img, bindTooltip, openModal, showTip, hideTip } from "../dom.js";
import { S, heroAt, commit } from "../app.js";
import { newGearPiece, itemSocketRule, modRange, affixSlots } from "../model.js";
import { modValue, computeStats, deckSize } from "../stats.js";
import { renderCard, cardKeywords } from "../cards.js";
import { statsPanel } from "./hero.js";

const SLOT_INFO = {
  Headgear: ["slot_icon_helmet", "Headgear"], Gloves: ["slot_icon_glove", "Gloves"], BodyArmor: ["slot_icon_chest", "Body Armor"],
  MainHand: ["slot_icon_mainhand", "Main Hand"], Boots: ["slot_icon_boot", "Boots"], Consumable1: ["slot_icon_consumable", "Consumable"],
  Talisman: ["slot_icon_curio", "Talisman"], Amulet: ["slot_icon_amulet", "Amulet"], Ring1: ["slot_icons_ring", "Ring"],
  Offhand: ["slot_icon_offhand", "Off-hand"], Ring2: ["slot_icons_ring", "Ring"], Consumable2: ["slot_icon_consumable", "Consumable"],
  Belt: ["slot_icon_belt", "Belt"],
};
const LEFT = [["Headgear", "Gloves"], ["BodyArmor", "MainHand"], ["Boots", "Consumable1"], [null, "Talisman"]];
const RIGHT = [["Amulet", "Ring1"], ["Offhand", "Ring2"], ["Consumable2", "Belt"]];
const ROMAN = ["", "I", "II", "III", "IV", "V"];
const SOCKET_COLORS = { R: ["Red", "socket_str"], G: ["Green", "socket_dex"], B: ["Blue", "socket_int"], W: ["White", "socket_w"] };
const SKILL_SOCKETS = { MeleeAttackSkill: "Melee attack", RangedAttackSkill: "Ranged attack", DefenseSkill: "Defense", MoveSkill: "Movement", SpellSkill: "Spell", AnySkill: "Any" };

export function renderEquipment(idx, st) {
  const hero = heroAt(idx);
  const twoHanded = hero.gear.MainHand && D.items[hero.gear.MainHand.item]?.isTwoHanded;
  const col = rows => h("div", { class: "slot-cols" }, rows.map(r => h("div", { class: "slot-row" }, r.map(s => slotBox(hero, s, s === "Offhand" && twoHanded)))));
  return h("div", { class: "equip-view" },
    h("div", { class: "doll" },
      col(LEFT),
      h("div", { class: "doll-hero" }, img(art.hero(hero.id), "", "")),
      col(RIGHT)),
    statsPanel(st),
    runBonusBox(hero),
    st.warnings.length ? h("div", { class: "warnings" }, st.warnings.map(w => h("div", {}, "⚠ " + w))) : null);
}

// slots nothing in the game data can go into (the game keeps a Talisman slot; curios use the ring slots)
const UNUSED_SLOT = slot => slot.startsWith("Consumable") || !Object.values(D.items).some(it => it.slots?.includes(slot));

function slotBox(hero, slot, blocked) {
  if (!slot) return h("div", { class: "slot-wrap spacer" }, h("div", { class: "slot spacer" }));
  const [icon, label] = SLOT_INFO[slot];
  const unused = UNUSED_SLOT(slot);
  const consumable = slot.startsWith("Consumable");
  const piece = hero.gear[slot];
  const item = piece && D.items[piece.item];
  const rarity = item ? (piece.rarity || item.rarity) : null;
  const why = consumable ? "Consumables are not part of the planner" : unused ? `${label}: no item in the game data goes here (curios use the ring slots)` : blocked ? "Blocked by the two-handed weapon in the main hand" : null;
  const box = h("button", { class: `slot ${item ? "filled r-" + rarity.toLowerCase() : "empty-slot"} ${blocked || unused ? "disabled" : ""}`,
    title: why || (item ? null : `${label} — click to equip an item`), "aria-label": item ? `${label}: ${item.name}` : `${label}: empty`,
    onClick: () => { if (!blocked && !unused) openItemEditor(hero, slot); } },
    item ? img(art.item(item.id), "slot-item", item.name) : img(art.ui(icon), "slot-sil", label),
    !item && !blocked && !unused ? h("span", { class: "slot-add", "aria-hidden": "true" }, "+") : null,
    item ? h("span", { class: "slot-tier", title: `Tier ${ROMAN[piece.tier]}` }, ROMAN[piece.tier]) : null,
    item && piece.sockets?.length ? h("div", { class: "slot-sockets" }, piece.sockets.map(s => socketDot(s))) : null);
  const caption = h("div", { class: "slot-cap" + (item ? " r-" + rarity.toLowerCase() : "") },
    item ? h("span", { class: "sc-name" }, displayName(piece)) : h("span", { class: "sc-slot" }, unused || blocked ? (consumable ? "Consumable" : blocked ? "Blocked (2-handed)" : `${label} · unused`) : label));
  const wrap = h("div", { class: "slot-wrap" }, box, caption);
  if (item) {
    bindTooltip(box, () => itemTooltip(hero, piece));
    // each socket has its own tooltip while hovered; moving back onto the item shows the item again
    box.querySelectorAll(".slot-sockets .sock").forEach((dot, i) => {
      dot.addEventListener("mouseenter", e => { e.stopPropagation(); showTip(socketTooltip(piece, i), e); });
      dot.addEventListener("mouseleave", e => { if (box.contains(e.relatedTarget)) showTip(itemTooltip(hero, piece), e); else hideTip(); });
    });
  }
  return wrap;
}

function socketDot(s) {
  if (SOCKET_COLORS[s.k]) {
    return h("span", { class: "sock " + s.k }, s.r ? img(art.item(s.r), "", "") : null);
  }
  return h("span", { class: "sock skill" });
}

// ---------------- sockets explained ----------------
const COLOR_WORD = { R: "Red", G: "Green", B: "Blue", W: "White" };
const COLOR_FITS = { R: "Strength (red) runes and universal (white) runes", G: "Dexterity (green) runes and universal (white) runes",
  B: "Intelligence (blue) runes and universal (white) runes", W: "any rune" };
/** What an "Attached skills …" rune affects on this item: the skill in its skill socket, else the card the item grants. */
function attachedTarget(piece) {
  const item = D.items[piece.item];
  const skillSock = (piece.sockets || []).find(x => !SOCKET_COLORS[x.k]);
  if (skillSock) return `the ${SKILL_SOCKETS[skillSock.k] || "skill"} skill you attach in this item's skill socket`;
  if (item?.cards?.length) return item.cards.map(c => D.cards[c]?.name || c).join(" and ") + " (the card this item grants)";
  return null;
}
/** One line describing what a socket does (used in the item tooltip and the socket tooltip). */
function socketEffect(piece, s) {
  if (!SOCKET_COLORS[s.k]) return `Holds one of your ${SKILL_SOCKETS[s.k] || ""} skills; this item's runes then work on it.`;
  const rune = s.r && D.runes[s.r];
  if (!rune) return `Empty — fits ${COLOR_FITS[s.k]}.`;
  const byColor = rune.stats?.byColor;
  if (byColor) {
    const line = (rune.desc || "").split("\n").find(l => l.toLowerCase().startsWith(COLOR_WORD[s.k].toLowerCase()));
    return line ? `In this ${COLOR_WORD[s.k].toLowerCase()} socket: ${line.split(":").slice(1).join(":").trim()} +${Object.values(byColor[COLOR_WORD[s.k]] || {})[0] ?? ""}` : (rune.desc || "").split("\n")[0];
  }
  return (rune.desc || "").split("\n")[0];
}
export function socketTooltip(piece, i) {
  const s = piece.sockets[i];
  const rune = s.r && D.runes[s.r];
  if (!SOCKET_COLORS[s.k]) {
    const runes = (piece.sockets || []).filter(x => x.r && D.runes[x.r]?.requiresAttachedCard).map(x => D.runes[x.r]);
    return h("div", { class: "sock-tt" },
      h("div", { class: "tt-head" }, `${SKILL_SOCKETS[s.k] || "Skill"} skill socket`),
      h("div", { class: "tt-body" },
        h("p", {}, `Attach one of your ${(SKILL_SOCKETS[s.k] || "").toLowerCase()} skills here. The runes in this item's rune sockets then support that skill.`),
        runes.length ? h("div", {}, h("div", { class: "muted small" }, "Runes on this item that will work on it:"),
          runes.map(r => h("div", { class: "tt-rune" }, img(art.item(r.id), "ico"), h("b", {}, r.name), ` — ${(r.desc || "").split("\n")[0]}`))) : null,
        h("p", { class: "muted small" }, "An item with a skill socket does not add its own card to the deck.")));
  }
  if (!rune) return h("div", { class: "sock-tt" },
    h("div", { class: "tt-head" }, `Empty ${COLOR_WORD[s.k].toLowerCase()} rune socket`),
    h("div", { class: "tt-body" }, h("p", {}, `Fits ${COLOR_FITS[s.k]}.`), h("p", { class: "muted small" }, "Click the item to insert a rune.")));
  const target = rune.requiresAttachedCard ? attachedTarget(piece) : null;
  const byColor = rune.stats?.byColor;
  return h("div", { class: "sock-tt" },
    h("div", { class: "tt-head" }, img(art.item(rune.id), "ico"), " ", rune.name),
    h("div", { class: "tt-sub muted small" }, `${COLOR_WORD[s.k]} socket · ${{ R: "red", G: "green", B: "blue", W: "universal" }[rune.color] || ""} rune`),
    h("div", { class: "tt-body" },
      byColor ? h("div", {}, (rune.desc || "").split("\n").map((l, k) => h("div", { class: k && l.toLowerCase().startsWith(COLOR_WORD[s.k].toLowerCase()) ? "hl" : k ? "muted" : "" }, l)))
        : h("div", { html: richText(rune.desc || "") }),
      rune.requiresAttachedCard ? (target ? h("p", { class: "small" }, "On this item it affects ", h("b", {}, target), ".")
        : h("p", { class: "warn small" }, "This item has no card and no skill socket, so this rune does nothing here.")) : null));
}

// ---------------- tooltip ----------------
export function heroMods(hero) {
  const st = computeStats(hero);
  const best = Math.max(st.strMod, st.dexMod, st.intMod);
  return { str: st.strMod, dex: st.dexMod, int: st.intMod, highest: st.strMod === best ? "Strength" : st.dexMod === best ? "Dexterity" : "Intelligence" };
}

export function itemTooltip(hero, piece) {
  const item = D.items[piece.item];
  const mods = heroMods(hero);
  const rarity = piece.rarity || item.rarity;
  const req = item.req || {};
  const lines = [];
  (item.cards || []).forEach(c => lines.push(h("div", { class: "tt-grant" }, "Grants ", h("b", { class: "gold" }, D.cards[c]?.name || c))));
  const perDeck = (id, v) => {   // "+1 Strength per X cards in deck": show what it gives right now
    if (!/^Added(Strength|Dexterity|Intelligence)PerXCardsInDeck$/.test(id) || !(v > 0)) return null;
    const d = deckSize(hero);
    return h("div", { class: "muted small" }, `${d.exact ? "" : "≈"}${d.n} cards in deck → +${Math.floor(d.n / v)}${d.exact ? "" : " (estimated deck size)"}`);
  };
  (item.innateMods || []).forEach((m, i) => { const v = modValue(m.mod, piece.tier, piece.innate?.[i], m); lines.push(modLine(m.mod, v, true), perDeck(m.mod, v)); });
  (piece.mods || []).forEach(m => { if (!m?.id) return; const v = modValue(m.id, piece.tier, m.v); lines.push(modLine(m.id, v, false), perDeck(m.id, v)); });
  const sockets = piece.sockets || [];
  return h("div", { class: "item-tt" },
    h("div", { class: "tt-head r-" + rarity.toLowerCase() }, displayName(piece)),
    h("div", { class: "tt-sub" }, h("span", { class: "tier-badge" }, img(art.ui(`tier_${piece.tier}`), "", "")),
      h("div", {}, `${rarity} ${typeLabel(item.type)}${item.isTwoHanded ? " (two-handed)" : ""}`,
        Object.keys(req).length ? h("div", {}, "Requires ", Object.entries(req).map(([k, v]) => h("span", { class: "req " + k }, img(art.ui(`icn_stat_${k}`), "ico"), v))) : null)),
    h("div", { class: "tt-body" }, lines),
    sockets.length ? h("div", { class: "tt-sockets" }, `Has ${sockets.length} socket${sockets.length > 1 ? "s" : ""}`,
      sockets.map(s => h("div", { class: "tt-rune" }, s.r ? img(art.item(s.r), "ico") : h("span", { class: "sock mini " + (SOCKET_COLORS[s.k] ? s.k : "skill") }),
        h("b", {}, s.r ? D.runes[s.r]?.name : SOCKET_COLORS[s.k] ? `Empty ${COLOR_WORD[s.k].toLowerCase()} socket` : `${SKILL_SOCKETS[s.k] || "Skill"} skill socket`),
        h("div", { class: "tt-rune-eff" }, socketEffect(piece, s)))),
      h("div", { class: "muted small" }, "Hover a socket on the item for details.")) : null,
    item.flavor ? h("div", { class: "tt-flavor" }, item.flavor) : null,
    (item.cards || []).length ? h("div", { class: "tt-cards" }, item.cards.map(c => renderCard(c, { mods }))) : null,
    (item.cards || []).length ? item.cards.map(c => cardKeywords(c)) : null,
    (item.cards || []).length ? h("div", { class: "muted small center" }, `Card values include ${D.heroes[hero.id].name}'s stat bonuses (rank 1).`) : null);
}

function displayName(piece) {
  const item = D.items[piece.item];
  if (piece.rarity === "Magic") {
    const m = (piece.mods || []).find(x => x?.id);
    const a = m && D.affixes[m.id];
    if (a?.affixName) return a.kind === "Suffix" ? `${item.name} ${a.affixName}` : `${a.affixName} ${item.name}`;
  }
  return item.name;
}

export function modLine(modId, value, innate) {
  const a = D.affixes[modId];
  const text = a?.text || modId;
  return h("div", { class: "tt-mod" + (innate ? " innate" : ""), html: richText(text, { "{0}": value ?? "?" }) });
}

// ---------------- editor ----------------
function openItemEditor(hero, slot) {
  let close;
  const wrap = h("div", { class: "item-editor" });
  const state = { q: "", rarity: "all" };
  const draw = () => {
    wrap.innerHTML = "";
    const piece = hero.gear[slot];
    wrap.append(itemList(hero, slot, state, draw), piece ? pieceEditor(hero, slot, piece, draw, () => close()) :
      h("div", { class: "editor-empty muted" }, "Choose an item from the list."));
  };
  draw();
  close = openModal(`${SLOT_INFO[slot][1]}`, wrap, { wide: true, onClose: () => commit() });
}

function itemsForSlot(slot) {
  const key = slot.replace(/\d$/, "");
  return Object.values(D.items).filter(it => it.slots.includes(slot) || it.slots.includes(key))
    .sort((a, b) => RARITY.indexOf(a.rarity) - RARITY.indexOf(b.rarity) || a.name.localeCompare(b.name));
}

// "Best for" finder: what each item would change compared with the piece equipped now
const FIND_STATS = [
  ["", "Name (A–Z)"], ["str", "Strength", s => s.str], ["dex", "Dexterity", s => s.dex], ["int", "Intelligence", s => s.int],
  ["hp", "Max HP", s => s.hp], ["ap", "AP", s => s.ap], ["sp", "Max SP", s => +s.sp.toFixed(2)], ["init", "Initiative", s => s.init],
  ["hand", "Max hand draw", s => s.hand], ["physical", "Physical resist", s => s.res.physical], ["fire", "Fire resist", s => s.res.fire],
  ["cold", "Cold resist", s => s.res.cold], ["lightning", "Lightning resist", s => s.res.lightning], ["chaos", "Chaos resist", s => s.res.chaos],
];
const SHOW_KEYS = ["str", "dex", "int", "hp", "ap", "sp", "init", "hand", "physical", "fire", "cold", "lightning", "chaos"];
const SHORT = { str: "Str", dex: "Dex", int: "Int", hp: "HP", ap: "AP", sp: "SP", init: "Init", hand: "Draw", physical: "Phys", fire: "Fire", cold: "Cold", lightning: "Ltng", chaos: "Chaos" };
const getStat = k => FIND_STATS.find(f => f[0] === k)?.[2];

function itemList(hero, slot, state, redraw) {
  const all = itemsForSlot(slot);
  const list = h("div", { class: "il-items" });
  state.tier ||= hero.gear[slot]?.tier || 3;
  const base = computeStats(hero);
  const deltaFor = it => {
    const piece = { ...newGearPiece(it.id), tier: it.rarity === "Legendary" ? state.tier : state.tier };
    const gear = { ...hero.gear, [slot]: piece };
    if (it.isTwoHanded && slot === "MainHand") delete gear.Offhand;
    const st = computeStats({ ...hero, gear });
    const d = {};
    for (const k of SHOW_KEYS) { const v = +(getStat(k)(st) - getStat(k)(base)).toFixed(2); if (v) d[k] = v; }
    return d;
  };
  const meets = it => Object.entries(it.req || {}).every(([k, v]) => (base[k] ?? 0) >= v);
  const fill = () => {
    list.innerHTML = "";
    const q = state.q.toLowerCase();
    let items = all.filter(it => (state.rarity === "all" || (state.rarity === "Legendary") === (it.rarity === "Legendary"))
      && (!q || it.name.toLowerCase().includes(q) || (it.cards || []).some(c => (D.cards[c]?.name || "").toLowerCase().includes(q))
        || (it.innateMods || []).some(m => (D.affixes[m.mod]?.text || "").toLowerCase().includes(q)))
      && (!state.reqOnly || meets(it)));
    const rows = items.map(it => ({ it, d: state.sort ? deltaFor(it) : null }));
    if (state.sort) rows.sort((a, b) => (b.d[state.sort] || 0) - (a.d[state.sort] || 0) || a.it.name.localeCompare(b.it.name));
    rows.forEach(({ it, d }) => {
      const cur = hero.gear[slot]?.item === it.id;
      const ok = meets(it);
      const chips = d ? Object.entries(d).sort((a, b) => (b[0] === state.sort) - (a[0] === state.sort) || Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4)
        .map(([k, v]) => h("span", { class: "dchip " + (v > 0 ? "up" : "down") + (k === state.sort ? " key" : "") }, `${v > 0 ? "+" : ""}${v} ${SHORT[k]}`)) : null;
      const row = h("button", { class: "il-row r-" + it.rarity.toLowerCase() + (cur ? " current" : "") + (ok ? "" : " unmet"),
        onClick: () => { hero.gear[slot] = { ...newGearPiece(it.id), tier: state.tier }; if (it.isTwoHanded && slot === "MainHand") delete hero.gear.Offhand; redraw(); } },
        img(art.item(it.id), "il-ico"),
        h("div", { class: "il-text" }, h("b", {}, it.name, cur ? h("span", { class: "il-cur" }, " · equipped") : null),
          h("span", { class: "muted" }, `${it.rarity === "Legendary" ? "Legendary " : ""}${typeLabel(it.type)}`,
            it.cards?.length ? ` · ${it.cards.map(c => D.cards[c]?.name || c).join(", ")}` : ""),
          chips?.length ? h("span", { class: "il-deltas" }, chips) : d ? h("span", { class: "il-deltas muted small" }, "no stat change") : null),
        it.req ? h("span", { class: "il-req", title: ok ? "Requirement met" : "You don't meet this requirement yet" }, Object.entries(it.req).map(([k, v]) => h("span", { class: "req " + k + ((base[k] ?? 0) >= v ? "" : " unmet") }, v))) : null);
      bindTooltip(row, () => itemTooltip(hero, { ...newGearPiece(it.id), tier: state.tier }));
      list.append(row);
    });
    if (!list.children.length) list.append(h("div", { class: "muted pad" }, "No items match."));
  };
  fill();
  const search = h("input", { class: "search", placeholder: "Search items, cards or affixes…", value: state.q,
    onInput: e => { state.q = e.target.value; fill(); } });
  const filt = h("div", { class: "seg" }, [["all", "All"], ["base", "Base items"], ["Legendary", "Legendary"]].map(([k, l]) =>
    h("button", { class: state.rarity === k ? "active" : "", onClick: () => { state.rarity = k; redraw(); } }, l)));
  const sortSel = h("select", { "aria-label": "Sort items by", onChange: e => { state.sort = e.target.value; fill(); } },
    FIND_STATS.map(([k, l]) => h("option", { value: k, selected: (state.sort || "") === k }, k ? `Best for: ${l}` : `Sort: ${l}`)));
  const tierSel = h("select", { "aria-label": "Compare at item tier", title: "Item tier used for the comparison (affix and legendary values grow with tier)",
    onChange: e => { state.tier = +e.target.value; fill(); } }, [1, 2, 3, 4, 5].map(t => h("option", { value: t, selected: state.tier === t }, `Tier ${ROMAN[t]}`)));
  const reqOnly = h("label", { class: "check small" }, h("input", { type: "checkbox", checked: !!state.reqOnly, onChange: e => { state.reqOnly = e.target.checked; fill(); } }), "Only items I can use");
  return h("div", { class: "il" }, search, filt,
    h("div", { class: "il-finder" }, sortSel, tierSel, reqOnly),
    h("p", { class: "muted small il-hint" }, state.sort ? "Changes compared with what is equipped now (at the chosen tier)." : "Tip: pick “Best for …” to rank items by what they would change."),
    list);
}

function pieceEditor(hero, slot, piece, redraw, close) {
  const item = D.items[piece.item];
  const legendary = item.rarity === "Legendary";
  const set = fn => { fn(); redraw(); };

  // tier
  const tiers = h("div", { class: "tier-pick" }, [1, 2, 3, 4, 5].map(t =>
    h("button", { class: piece.tier === t ? "active" : "", title: `Item tier ${ROMAN[t]} (affix ranges)`, onClick: () => set(() => (piece.tier = t)) },
      img(art.ui(`tier_${t}`), "", ROMAN[t]))));

  // rarity (base items only)
  const rarity = legendary ? h("span", { class: "r-legendary-text" }, "Legendary") :
    h("div", { class: "seg" }, ["Common", "Magic", "Rare"].map(r => h("button", { class: (piece.rarity === r ? "active " : "") + "r-" + r.toLowerCase(),
      onClick: () => set(() => { piece.rarity = r; piece.mods = (piece.mods || []).slice(0, affixSlots(piece).length); }) }, r)));
  const augment = legendary ? null : h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!piece.augmented,
    onChange: e => set(() => { piece.augmented = e.target.checked; piece.mods = (piece.mods || []).slice(0, affixSlots(piece).length); }) }), "Augmented (+1 prefix)");

  // innate mods
  piece.innate = piece.innate || [];
  const innate = (item.innateMods || []).map((m, i) => valueRow(m.mod, piece.tier, piece.innate[i], m, v => { piece.innate[i] = v; }, redraw, true));

  // affix slots
  const slots = affixSlots(piece);
  piece.mods = piece.mods || [];
  const affixRows = slots.map((kind, i) => affixRow(item, piece, kind, i, redraw));

  // sockets
  const rule = itemSocketRule(item);
  const sockets = socketEditor(piece, rule, redraw, item);

  return h("div", { class: "pe" },
    h("div", { class: "pe-head" }, img(art.item(item.id), "pe-art"),
      h("div", {}, h("h3", { class: "r-" + (piece.rarity || item.rarity).toLowerCase() }, displayName(piece)),
        h("div", { class: "muted" }, `${typeLabel(item.type)}${item.isTwoHanded ? " · two-handed" : ""}`),
        item.req ? h("div", {}, "Requires ", Object.entries(item.req).map(([k, v]) => h("span", { class: "req " + k }, img(art.ui(`icn_stat_${k}`), "ico"), v))) : null)),
    h("div", { class: "pe-section" }, h("label", {}, "Item tier"), tiers),
    h("div", { class: "pe-section" }, h("label", {}, "Rarity"), rarity, augment),
    (item.cards || []).length ? h("div", { class: "pe-section" }, h("label", {}, "Grants"),
      h("div", { class: "pe-cards" }, item.cards.map(c => { const el = h("div", {}, renderCard(c, { mods: heroMods(hero) })); bindTooltip(el, () => cardKeywords(c)); return el; }))) : null,
    innate.length ? h("div", { class: "pe-section" }, h("label", {}, legendary ? "Unique properties" : "Base property"), innate) : null,
    slots.length ? h("div", { class: "pe-section" }, h("label", {}, "Affixes"), affixRows) : null,
    h("div", { class: "pe-section" }, h("label", {}, "Sockets"), sockets),
    h("div", { class: "pe-actions" },
      h("button", { class: "btn danger", onClick: () => { delete hero.gear[slot]; close(); } }, "Unequip"),
      h("button", { class: "btn gold", onClick: close }, "Done")));
}

function valueRow(modId, tier, chosen, override, setV, redraw, innate) {
  const r = modRange(modId, tier, override);
  const val = modValue(modId, tier, chosen, override);
  const a = D.affixes[modId];
  const line = h("div", { class: "vr-text", html: richText(a?.text || modId, { "{0}": val ?? "" }) });
  if (!r || r.min === r.max) return h("div", { class: "vr" + (innate ? " innate" : "") }, line, r ? h("span", { class: "muted" }, `fixed`) : null);
  const lo = Math.min(r.min, r.max), hi = Math.max(r.min, r.max);
  const slider = h("input", { type: "range", min: lo, max: hi, value: val, onInput: e => { setV(+e.target.value); line.innerHTML = richText(a?.text || modId, { "{0}": e.target.value }); },
    onChange: () => redraw() });
  return h("div", { class: "vr" + (innate ? " innate" : "") }, line, h("div", { class: "vr-ctl" }, h("span", { class: "muted" }, lo), slider, h("span", { class: "muted" }, hi)));
}

function affixRow(item, piece, kind, i, redraw) {
  const pools = (item.pools || []).map(p => [p, D.affixPools[p] || {}]);
  const opts = [];
  for (const [pname, pool] of pools) {
    const pk = pname.endsWith("Prefixes") ? "Prefix" : pname.endsWith("Suffixes") ? "Suffix" : "Any";
    if (kind !== "Any" && pk !== kind && pk !== "Any") continue;
    for (const [id, w] of Object.entries(pool)) {
      if (!D.affixes[id] || opts.some(o => o.id === id)) continue;
      opts.push({ id, w, kind: pk });
    }
  }
  const total = opts.reduce((a, o) => a + o.w, 0) || 1;
  const cur = piece.mods[i];
  const sel = h("select", { onChange: e => { piece.mods[i] = e.target.value ? { id: e.target.value, v: null } : null; redraw(); } },
    h("option", { value: "" }, `— ${kind === "Any" ? "prefix or suffix" : kind.toLowerCase()} —`),
    opts.sort((a, b) => (D.affixes[a.id].text || a.id).localeCompare(D.affixes[b.id].text || b.id)).map(o => {
      const r = modRange(o.id, piece.tier);
      const text = (D.affixes[o.id].text || o.id).replace(/<[^>]+>/g, "").replace(/\*/g, "").replace("{0}", r ? (r.min === r.max ? r.min : `(${r.min}–${r.max})`) : "X");
      return h("option", { value: o.id, selected: cur?.id === o.id }, `${text}  [${Math.round(o.w / total * 1000) / 10}%]`);
    }));
  const used = new Set(piece.mods.filter((m, j) => m && j !== i).map(m => m.id));
  [...sel.options].forEach(o => { if (used.has(o.value)) o.disabled = true; });
  return h("div", { class: "affix-row" }, h("span", { class: "affix-kind" }, kind === "Any" ? "Affix" : kind), sel,
    cur?.id ? valueRow(cur.id, piece.tier, cur.v, null, v => { cur.v = v; }, redraw, false) : null);
}

/** RuneSelectionDock: Str runes -> red/white, Dex -> green/white, Int -> blue/white, universal -> any; card runes need a granted card. */
function runeFits(rune, socketKey, item) {
  if (!rune) return false;
  if (rune.requiresAttachedCard && !(item.cards || []).length) return false;
  return rune.color === "W" || socketKey === "W" || rune.color === socketKey;
}

function socketEditor(piece, rule, redraw, item) {
  piece.sockets = piece.sockets || [];
  const count = h("div", { class: "seg" }, Array.from({ length: (rule.max || 0) + 1 }, (_, n) => n).map(n =>
    h("button", { class: piece.sockets.length === n ? "active" : "", onClick: () => {
      while (piece.sockets.length < n) piece.sockets.push({ k: ["R", "G", "B"][piece.sockets.length % 3] });
      piece.sockets.length = n; redraw();
    } }, String(n))));
  if (!rule.max) return h("span", { class: "muted" }, "This item type has no sockets.");
  const rows = piece.sockets.map((s, i) => {
    const typeSel = h("select", { onChange: e => { s.k = e.target.value; if (!SOCKET_COLORS[s.k] || (s.r && !runeFits(D.runes[s.r], s.k, item))) delete s.r; redraw(); } },
      h("optgroup", { label: "Rune socket" }, Object.entries(SOCKET_COLORS).map(([k, [name]]) => h("option", { value: k, selected: s.k === k }, `${name} rune socket`))),
      h("optgroup", { label: "Skill socket" }, Object.entries(SKILL_SOCKETS).map(([k, name]) => h("option", { value: k, selected: s.k === k }, `${name} skill socket`))));
    let second = null;
    if (SOCKET_COLORS[s.k]) {
      const runes = Object.values(D.runes).filter(r => runeFits(r, s.k, item));
      second = h("select", { onChange: e => { s.r = e.target.value || undefined; redraw(); } },
        h("option", { value: "" }, "— empty —"),
        [1, 2, 3].map(t => h("optgroup", { label: ["", "Lesser", "Greater", "Grand"][t] + " runes" },
          runes.filter(r => (r.tier || 1) === t).sort((a, b) => a.name.localeCompare(b.name))
            .map(r => h("option", { value: r.id, selected: s.r === r.id }, r.name)))));
    }
    const rune = s.r && D.runes[s.r];
    let runeText = null;
    if (rune) {
      let desc = rune.desc || "";
      (rune.actualEffects || []).forEach(e => { desc += `\n(Actual in-game value: ${e.value} ${e.status})`; });
      runeText = h("div", { class: "rune-desc", html: richText(desc) });
    }
    return h("div", { class: "socket-row" }, h("span", { class: "sock big " + (SOCKET_COLORS[s.k] ? s.k : "skill") }, rune ? img(art.item(rune.id), "", "") : null),
      h("div", { class: "socket-ctl" }, h("div", { class: "row" }, typeSel, second), runeText));
  });
  return h("div", { class: "sockets" }, h("div", { class: "row" }, h("span", { class: "muted" }, `Number of sockets (${rule.min}–${rule.max} when dropped)`), count), rows,
    h("p", { class: "muted small" }, "Red sockets take Strength runes, green Dexterity, blue Intelligence; white sockets and universal runes fit anywhere. Runes marked \u201cattached skills\u201d need an item that grants a card."));
}

// ---------------- run bonuses (artifacts / relics) ----------------
const RUN_LABELS = [["str", "Strength"], ["dex", "Dexterity"], ["int", "Intelligence"], ["hp", "Max HP"], ["init", "Initiative"], ["sp", "Max SP"],
  ["physical", "Physical resist"], ["fire", "Fire resist"], ["cold", "Cold resist"], ["lightning", "Lightning resist"], ["chaos", "Chaos resist"]];
function runBonusBox(hero) {
  const rb = hero.runBonus || {};
  const active = RUN_LABELS.filter(([k]) => rb[k]);
  const set = (k, v) => {
    hero.runBonus = { ...(hero.runBonus || {}) };
    if (v) hero.runBonus[k] = v; else delete hero.runBonus[k];
    if (!Object.keys(hero.runBonus).length) delete hero.runBonus;
    commit();
  };
  return h("details", { class: "run-bonus panel", open: active.length > 0 },
    h("summary", {}, "Run bonuses (artifacts & relics)",
      h("span", { class: "muted small" }, active.length ? ` — ${active.map(([k, l]) => `${rb[k] > 0 ? "+" : ""}${rb[k]} ${l}`).join(", ")}` : " — none")),
    h("p", { class: "muted small" }, "Relics found during a run give the whole party small stat bonuses. They are imported from your save so the numbers match the game; leave them at 0 for a general build."),
    h("div", { class: "rb-grid" }, RUN_LABELS.map(([k, label]) => h("label", { class: "rb-field" }, h("span", {}, label),
      h("input", { type: "number", class: "num", step: k === "sp" ? "0.1" : "1", min: -50, max: 100, value: rb[k] || 0,
        onChange: e => set(k, Math.round((+e.target.value || 0) * (k === "sp" ? 100 : 1)) / (k === "sp" ? 100 : 1)) })))),
    active.length ? h("button", { class: "btn small", onClick: () => { delete hero.runBonus; commit(); } }, "Clear run bonuses") : null);
}
