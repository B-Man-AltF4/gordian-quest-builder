import { D, art, specName } from "../data.js";
import { h, img, bindTooltip } from "../dom.js";
import { S, go } from "../app.js";
import { computeStats, fmtMod, deckOf, activeDeck } from "../stats.js";
import { itemTooltip, modLine } from "./gear.js";
import { progressChips } from "./saves.js";
import { renderCard } from "../cards.js";
import { diffView } from "./notes.js";
import { shareImageDialog } from "./shareimage.js";
import { richNote } from "./notesfmt.js";

const SLOT_ORDER = ["Headgear", "BodyArmor", "Gloves", "Boots", "MainHand", "Offhand", "Amulet", "Ring1", "Ring2", "Belt", "Talisman"];
const SLOT_ICON = { Headgear: "slot_icon_helmet", BodyArmor: "slot_icon_chest", Gloves: "slot_icon_glove", Boots: "slot_icon_boot", MainHand: "slot_icon_mainhand",
  Offhand: "slot_icon_offhand", Amulet: "slot_icon_amulet", Ring1: "slot_icons_ring", Ring2: "slot_icons_ring", Belt: "slot_icon_belt", Talisman: "slot_icon_curio" };

export function renderSummary() {
  const heroes = S.party.heroes.map((x, i) => x && { hero: x, i, st: computeStats(x) }).filter(Boolean);
  if (!heroes.length) return h("section", { class: "summary-screen" }, h("div", { class: "panel pad" }, h("p", {}, "Add heroes on the Party page first."), h("button", { class: "btn gold", onClick: () => go("#/party") }, "Go to party")));

  const rows = [
    ["Strength", s => statCell(s.str, s.strMod, "str")], ["Dexterity", s => statCell(s.dex, s.dexMod, "dex")], ["Intelligence", s => statCell(s.int, s.intMod, "int")],
    null,
    ["HP", s => s.hp, "icn_hp"], ["AP", s => s.ap, "icn_ap"], ["Max SP", s => s.sp.toFixed(2), "icn_sp"], ["Initiative", s => s.init, "icn_initiative"],
    ["SP at battle start", s => s.spStart ? s.spStart.toFixed(2) : "0"],
    null,
    ["Max hand draw", s => s.hand], ["Cards retained per turn", s => s.retained], ["Max summon count", s => s.summons], ["Minimum deck size", s => s.minDeck],
    ["Fury charges", s => s.charges.fury, "icn_charge_fury"], ["Agility charges", s => s.charges.agility, "icn_charge_agility"], ["Channel charges", s => s.charges.channel, "icn_charge_channel"],
    null,
    ["Physical resist", s => s.res.physical, "icn_dmg_physical_def"], ["Fire resist", s => s.res.fire, "icn_dmg_fire_def"], ["Cold resist", s => s.res.cold, "icn_dmg_cold_def"],
    ["Lightning resist", s => s.res.lightning, "icn_dmg_lightning_def"], ["Chaos resist", s => s.res.chaos, "icn_dmg_chaos_def"],
    null,
    ["Masteries", s => s.mastery], ["Synergy sockets", s => s.synergySockets],
  ];
  const statTable = heroes => h("table", { class: "sum-table" },
    h("thead", {}, h("tr", {}, h("th", {}), heroes.map(({ hero, i }) => h("th", {}, h("a", { href: `#/hero/${i}/gear`, class: "sum-hero" },
      h("div", { class: "portrait" }, img(art.hero(hero.id), "", "")),
      h("div", {}, h("b", {}, D.heroes[hero.id].name), h("div", { class: "muted small" }, `${specName(hero.id, hero.spec)} · Lv ${hero.level}`))))))),
    h("tbody", {}, rows.map(r => r ? h("tr", {}, h("td", { class: "sum-label" }, r[2] ? img(art.ui(r[2]), "ico") : null, r[0]),
      heroes.map(({ st }) => h("td", { class: "sum-val" }, r[1](st)))) : h("tr", { class: "sep" }, h("td", { colspan: heroes.length + 1 })))));
  const table = statTable(heroes);
  const bench = (S.party.bench || []).map((hero, j) => ({ hero, i: j + 3, st: computeStats(hero) }));

  const cols = h("div", { class: "sum-cols" }, heroes.map(({ hero, i, st }) => h("div", { class: "sum-col panel" },
    h("div", { class: "crest-name" }, img(art.crest(hero.id), "crest"), h("div", {}, h("h3", {}, D.heroes[hero.id].name), h("span", { class: "muted" }, specName(hero.id, hero.spec)))),
    h("h4", {}, "Talents"),
    st.talents.length ? h("div", { class: "sum-talents" }, st.talents.map(t => {
      const T = D.talents[t.id];
      const el = h("div", { class: "sum-talent" + (t.active ? "" : " inactive") }, img(art.talent(t.id), "", T?.name), h("span", {}, T?.name));
      bindTooltip(el, () => h("div", {}, h("div", { class: "tt-head" }, T?.name), h("div", { class: "tt-body", html: (T?.desc || "").replace(/\n/g, "<br>") }),
        t.from === "item" ? h("div", { class: "muted" }, `Granted by ${t.source}`) : null, t.active ? null : h("div", { class: "warn" }, "Requirements not met")));
      return el;
    })) : h("p", { class: "muted small" }, "No talents yet."),
    h("h4", {}, "Equipment"),
    h("div", { class: "sum-gear" }, SLOT_ORDER.map(slot => {
      const piece = hero.gear[slot];
      const item = piece && D.items[piece.item];
      const el = h("a", { class: "sum-slot" + (item ? " r-" + (piece.rarity || item.rarity).toLowerCase() : " empty"), href: `#/hero/${i}/gear` },
        img(item ? art.item(item.id) : art.ui(SLOT_ICON[slot]), item ? "" : "sil", ""), h("span", {}, item ? item.name : "—"));
      if (item) bindTooltip(el, () => itemTooltip(hero, piece));
      return el;
    })),
    activeDeck(hero).length ? h("div", {}, h("h4", {}, h("a", { href: `#/hero/${i}/deck` }, `Deck (${activeDeck(hero).length} cards${hero.deck?.length ? "" : ", automatic"}${deckOf(hero).some(c => c.off) ? ` · ${deckOf(hero).filter(c => c.off).length} on the sideboard` : ""})`)), h("div", { class: "deck-list" }, activeDeck(hero).map(c => {
      const el = h("span", { class: "deck-chip" + (c.mastered ? " mastered" : "") + (c.item ? " item" : "") },
        c.mastered ? h("b", { class: "chip-star" }, "✦ ") : null, D.cards[c.id]?.name || c.id, c.rank > 1 ? h("i", {}, ` ${"◆".repeat(c.rank)}`) : null);
      bindTooltip(el, () => renderCard(c.id, { rank: c.rank, mastered: c.mastered, mi: c.mi, extra: c.x }));
      return el;
    }))) : null,
    st.skills.length ? h("div", {}, h("h4", {}, "Skills learned on grid"), h("div", { class: "small" }, st.skills.map(c => D.cards[c]?.name || c).join(", "))) : null,
    hero.notes ? h("div", {}, h("h4", {}, "How to pilot"), richNote(hero.notes)) : null,
    diffView(hero) ? h("div", {}, h("h4", {}, "Improved over the played build"), diffView(hero, { compact: true })) : null,
    st.warnings.length ? h("div", { class: "warnings" }, st.warnings.map(w => h("div", {}, "⚠ " + w))) : null)));

  return h("section", { class: "summary-screen" },
    h("div", { class: "frame sum-frame" }, h("div", { class: "sum-title-row" }, h("h2", { class: "sum-title" }, S.party.name),
      h("div", { class: "row" }, h("button", { class: "btn", onClick: () => shareImageDialog() }, "🖼 Share as image"), h("a", { class: "btn", href: "#/compare" }, "⇄ Compare"))),
      S.party.source?.progress ? h("div", { class: "from-save" }, h("span", { class: "muted small" }, "Imported from a game save: "), progressChips(S.party.source.progress)) : null,
      S.party.teamNote ? h("div", { class: "sum-teamnote" }, h("h4", {}, "Team plan"), richNote(S.party.teamNote)) : null,
      table),
    bench.length ? h("div", { class: "frame sum-frame sum-bench" }, h("h2", { class: "sum-title" }, `Bench (${bench.length})`),
      h("p", { class: "muted small" }, "Heroes outside the team. Click a name to open their build."),
      h("div", { class: "sum-scroll" }, statTable(bench))) : null,
    cols);
}

const statCell = (v, m, k) => h("span", { class: "stat " + k }, img(art.ui(`icn_stat_${k}`), "ico"), h("b", {}, v), h("i", {}, ` (${fmtMod(m)})`));
void modLine;
