import { D, art, specName } from "../data.js";
import { h, img, openModal, toast } from "../dom.js";
import { S, go, heroAt, isBench, commit } from "../app.js";
import { computeStats, fmtMod } from "../stats.js";
import { renderEquipment } from "./gear.js";
import { renderGrid } from "./grid.js";
import { renderTalents } from "./talents.js";
import { renderNotes } from "./notes.js";
import { renderDeck } from "./deck.js";
import { activeDeck } from "../stats.js";
import { improvedCount } from "../compare.js";

export function heroHeader(hero, st) {
  const H = D.heroes[hero.id];
  return h("div", { class: "hero-header" },
    img(art.crest(hero.id), "crest"),
    h("div", { class: "hh-name" }, h("h1", {}, H.name, h("span", { class: "hh-spec" }, ` (${specName(hero.id, hero.spec)})`)),
      h("div", { class: "hh-stats" }, ["str", "dex", "int"].map(k =>
        h("span", { class: "hh-stat" }, img(art.ui(`icn_stat_${k}`), "ico"), h("b", {}, st[k]), h("i", {}, ` (${fmtMod(st[k + "Mod"])})`))))),
    improvedCount(hero) ? h("a", { class: "improved-chip", href: location.hash.replace(/\/(gear|grid|talents|notes|deck)$/, "") + "/notes", title: "Changes compared to the build as played" },
      `Improved · ${improvedCount(hero)} change${improvedCount(hero) > 1 ? "s" : ""}`) : null,
    h("div", { class: "hh-level" }, h("span", {}, "Lv "), h("b", {}, hero.level)));
}

export function renderHero(idx, tab) {
  const hero = heroAt(idx);
  const st = computeStats(hero);
  const portrait = (x, i, small) => {
    const xs = i === idx ? st : computeStats(x);
    return h("a", { class: "side-portrait" + (small ? " small" : "") + (i === idx ? " active" : ""), href: `#/hero/${i}/${tab}`, title: D.heroes[x.id].name + (small ? " (bench)" : "") },
      img(art.hero(x.id), "", D.heroes[x.id].name), h("span", { class: "hp-badge" }, xs.hp));
  };
  const bench = S.party.bench || [];
  const side = h("div", { class: "party-side" },
    S.party.heroes.map((x, i) => x ? portrait(x, i, false) : null),
    bench.length ? h("div", { class: "side-bench-label" }, "Bench") : null,
    bench.map((x, j) => portrait(x, j + 3, true)));
  const tabs = h("div", { class: "hero-tabs" },
    tabBtn("Equipment", "gear", "icn_hero_equipment_active", idx, tab),
    tabBtn("Skill Grid", "grid", "icn_hero_skills_active", idx, tab),
    tabBtn("Talents", "talents", "icn_node_talent_activated", idx, tab),
    tabBtn(`Deck (${activeDeck(hero).length})`, "deck", "icn_skills", idx, tab),
    tabBtn(hero.notes ? "Notes ✎" : "Notes", "notes", "icn_general_crown", idx, tab));
  let body;
  if (tab === "grid") body = renderGrid(idx, st);
  else if (tab === "talents") body = renderTalents(idx, st);
  else if (tab === "notes") body = renderNotes(idx);
  else if (tab === "deck") body = renderDeck(idx);
  else body = renderEquipment(idx, st);
  const benchBar = isBench(idx) ? h("div", { class: "bench-bar" },
    h("span", {}, `${D.heroes[hero.id].name} is on the bench — not part of the 3-hero team.`),
    h("button", { class: "btn gold", onClick: () => swapIntoTeam(idx) }, "Move to team…")) : null;
  return h("section", { class: "hero-screen" }, side,
    h("div", { class: "hero-main frame" }, benchBar, heroHeader(hero, st), tabs, body));
}

function tabBtn(label, key, icon, idx, tab) {
  return h("button", { class: "hero-tab" + (tab === key ? " active" : ""), onClick: () => go(`#/hero/${idx}/${key}`) },
    img(art.ui(icon), "ico"), label);
}

/** Bottom stat panel, as on the game's equipment page. */
export function statsPanel(st) {
  const row = (icon, label, val, cls = "") => h("div", { class: "sp-row " + cls }, img(art.ui(icon), "ico"), h("span", {}, label), h("b", {}, val));
  const kv = (label, val) => h("div", { class: "sp-kv" }, h("span", {}, label), h("b", {}, val));
  const res = [["icn_dmg_physical_def", "Physical", st.res.physical], ["icn_dmg_fire_def", "Fire", st.res.fire],
    ["icn_dmg_cold_def", "Cold", st.res.cold], ["icn_dmg_lightning_def", "Lightning", st.res.lightning], ["icn_dmg_chaos_def", "Chaos", st.res.chaos]];
  return h("div", { class: "stats-panel" },
    h("div", { class: "sp-col" },
      row("icn_hp", "HP", `${st.hp} / ${st.hp}`), row("icn_ap", "AP", st.ap), row("icn_sp", "SP", `0.00 / ${st.sp.toFixed(2)}`),
      row("icn_initiative", "Initiative", st.init), row("icn_exhaustion", "Exhaustion", "0 / 20", "dim")),
    h("div", { class: "sp-col" },
      kv("Max hand draw", st.hand), kv("Cards retained per turn", st.retained), kv("Max summon count", st.summons),
      kv("Minimum deck size", st.minDeck),
      h("div", { class: "sp-icons" },
        [["icn_charge_fury", "Fury charges", st.charges.fury], ["icn_charge_agility", "Agility charges", st.charges.agility], ["icn_charge_channel", "Channel charges", st.charges.channel]]
          .map(([i, t, v]) => h("div", { class: "sp-ic", title: t }, img(art.ui(i), "ico"), h("b", {}, v))),
        res.map(([i, t, v]) => h("div", { class: "sp-ic res", title: `${t} resist` }, img(art.ui(i), "ico"), h("b", {}, v))))));
}

/** Swap bench hero (route index >= 3) with a team slot (or fill an empty one). Returns via a small chooser modal. */
export function swapIntoTeam(idx, after) {
  const j = idx - 3;
  const b = S.party.bench[j];
  let close;
  const pick = slot => {
    const out = S.party.heroes[slot];
    S.party.heroes[slot] = b;
    if (out) S.party.bench[j] = out; else S.party.bench.splice(j, 1);
    if (!S.party.bench.length) delete S.party.bench;
    close(); commit({ rerender: false });
    toast(out ? `${D.heroes[b.id].name} swapped with ${D.heroes[out.id].name}` : `${D.heroes[b.id].name} joined the team`);
    go(after || `#/hero/${slot}/gear`);
  };
  close = openModal(`Move ${D.heroes[b.id].name} to the team`, h("div", { class: "swap-pick" },
    h("p", { class: "muted" }, "Pick a team slot. The hero there moves to the bench."),
    h("div", { class: "row" }, [0, 1, 2].map(i => {
      const x = S.party.heroes[i];
      return h("button", { class: "swap-slot panel", onClick: () => pick(i) },
        x ? img(art.hero(x.id), "", "") : h("span", { class: "plus" }, "+"),
        h("b", {}, x ? D.heroes[x.id].name : "Empty slot"), h("span", { class: "muted small" }, `Slot ${i + 1}`));
    }))));
}
