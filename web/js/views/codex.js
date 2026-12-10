// Encyclopedia (#/codex/<tab>): every card, item, talent, rune and keyword in the game data, searchable and filterable.
import { D, art, richText, typeLabel } from "../data.js";
import { h, img, bindTooltip, openModal } from "../dom.js";
import { S, commit, go } from "../app.js";
import { renderCard, cardKeywords } from "../cards.js";
import { newHero, newGearPiece } from "../model.js";
import { itemTooltip } from "./gear.js";
import { masteryOptions, modInfo, nativeMods } from "../mastery.js";

const TABS = [["cards", "Cards"], ["items", "Items"], ["talents", "Talents"], ["runes", "Runes"], ["keywords", "Keywords"]];
const UI = { q: "", hero: "all", school: "all", tier: "all", type: "all", stat: "all", slot: "all", rarity: "all", page: 1 };
const PAGE = 60;

const viewer = () => S.party.heroes.find(Boolean) || newHero("HeroSwordhand", 0);   // whose stats card numbers use
const heroesForSchool = sc => D.heroOrder.filter(id => D.heroes[id].schools.includes(sc));
let CARD_ITEMS = null;   // card id -> items that grant it
const itemsGranting = id => { CARD_ITEMS ||= Object.values(D.items).reduce((m, it) => { (it.cards || []).forEach(c => (m[c] ||= []).push(it)); return m; }, {}); return CARD_ITEMS[id] || []; };
const match = (q, ...texts) => !q || q.toLowerCase().split(/\s+/).filter(Boolean).every(w => texts.some(t => String(t || "").toLowerCase().includes(w)));

export function renderCodex(r) {
  const tab = TABS.some(t => t[0] === r.tab) ? r.tab : "cards";
  if (UI.lastTab !== tab) { Object.assign(UI, { q: "", hero: "all", school: "all", tier: "all", type: "all", stat: "all", slot: "all", rarity: "all", page: 1, lastTab: tab }); }
  const set = (k, v) => { UI[k] = v; UI.page = 1; commit(); };
  const sel = (k, label, opts) => h("select", { "aria-label": label, onChange: e => set(k, e.target.value) },
    opts.map(([v, l]) => h("option", { value: v, selected: UI[k] === v }, l)));
  const search = h("input", { class: "search codex-search", type: "search", value: UI.q, placeholder: `Search ${tab}…`,
    onInput: e => { UI.q = e.target.value; UI.page = 1; clearTimeout(UI._t); UI._t = setTimeout(() => { commit(); const el = document.querySelector(".codex-search"); el?.focus(); el?.setSelectionRange(UI.q.length, UI.q.length); }, 200); } });
  let filters = [], body;
  if (tab === "cards") {
    const schools = Object.keys(D.schools);
    filters = [
      sel("hero", "Hero", [["all", "Any hero"], ...D.heroOrder.map(id => [id, D.heroes[id].name])]),
      sel("school", "School", [["all", "Any school"], ...schools.map(sc => [sc, D.schools[sc].name])]),
      sel("tier", "Tier", [["all", "Any tier"], ["1", "Tier I (bronze)"], ["2", "Tier II (silver)"], ["3", "Tier III (gold)"]]),
      sel("stat", "Stat", [["all", "Any colour"], ["Strength", "Strength (red)"], ["Dexterity", "Dexterity (green)"], ["Intelligence", "Intelligence (blue)"], ["Universal", "Universal (white)"]]),
      sel("type", "Type", [["all", "Any type"], ...[...new Set(Object.values(D.cards).map(c => c.cardType || "Skill"))].sort().map(t => [t, t])]),
    ];
    const list = Object.entries(D.cards)
      .filter(([, c]) => (UI.hero === "all" || D.heroes[UI.hero].schools.includes(c.school))
        && (UI.school === "all" || c.school === UI.school) && (UI.tier === "all" || String(c.tier) === UI.tier)
        && (UI.stat === "all" || c.stat === UI.stat || (UI.stat === "Universal" && c.stat === "White")) && (UI.type === "all" || (c.cardType || "Skill") === UI.type)
        && match(UI.q, c.name, c.desc, (c.tags || []).join(" "), D.schools[c.school]?.name))
      .sort((a, b) => (a[1].tier || 0) - (b[1].tier || 0) || a[1].name.localeCompare(b[1].name));
    body = paged(list, ([id]) => h("button", { class: "codex-card", title: "Details, mastery options and who can learn it", onClick: () => cardDetail(id) }, renderCard(id, {})));
  } else if (tab === "items") {
    const types = [...new Set(Object.values(D.items).map(it => it.type))].sort();
    filters = [
      sel("slot", "Type", [["all", "Any type"], ...types.map(t => [t, typeLabel(t)])]),
      sel("rarity", "Rarity", [["all", "Any rarity"], ["base", "Base items"], ["Legendary", "Legendary"]]),
      sel("hero", "Usable by", [["all", "Anyone"], ...D.heroOrder.map(id => [id, `${D.heroes[id].name}'s current stats`])]),
    ];
    const list = Object.values(D.items).filter(it => it.slots?.length && !/Rune$/.test(it.id))
      .filter(it => (UI.slot === "all" || it.type === UI.slot) && (UI.rarity === "all" || (UI.rarity === "Legendary") === (it.rarity === "Legendary"))
        && match(UI.q, it.name, typeLabel(it.type), it.flavor, ...(it.cards || []).map(c => D.cards[c]?.name), ...(it.innateMods || []).map(m => D.affixes[m.mod]?.text)))
      .sort((a, b) => (a.rarity === "Legendary") - (b.rarity === "Legendary") || a.name.localeCompare(b.name));
    const hero = viewer();
    body = paged(list, it => {
      const row = h("button", { class: "il-row r-" + it.rarity.toLowerCase(), onClick: () => openModal(it.name, itemTooltip(hero, { ...newGearPiece(it.id), tier: 5 })) },
        img(art.item(it.id), "il-ico"),
        h("div", { class: "il-text" }, h("b", {}, it.name), h("span", { class: "muted" }, `${it.rarity === "Legendary" ? "Legendary " : ""}${typeLabel(it.type)}`,
          it.cards?.length ? ` · grants ${it.cards.map(c => D.cards[c]?.name || c).join(", ")}` : "")),
        it.req ? h("span", { class: "il-req" }, Object.entries(it.req).map(([k, v]) => h("span", { class: "req " + k }, v))) : null);
      bindTooltip(row, () => itemTooltip(hero, { ...newGearPiece(it.id), tier: 5 }));
      return row;
    }, "codex-items");
  } else if (tab === "talents") {
    filters = [sel("type", "Kind", [["all", "Grid talents"], ["camp", "Camp talents"]]),
      sel("stat", "Stat", [["all", "Any stat"], ["str", "Strength"], ["dex", "Dexterity"], ["int", "Intelligence"]]),
      sel("tier", "Tier", [["all", "Any tier"], ["1", "Tier I"], ["2", "Tier II"], ["3", "Tier III"]])];
    const list = Object.entries(D.talents).filter(([, t]) => t.name && (UI.type === "camp" ? t.type === "Camp" : t.type === "Normal"))
      .filter(([, t]) => (UI.stat === "all" || t.req?.[UI.stat]) && (UI.tier === "all" || (t.tiers || []).includes(+UI.tier)) && match(UI.q, t.name, t.desc))
      .sort((a, b) => a[1].name.localeCompare(b[1].name));
    body = paged(list, ([id, t]) => h("div", { class: "codex-row" }, img(art.talent(id), "codex-ico", ""),
      h("div", {}, h("b", {}, t.name), h("span", { class: "muted small" }, [Object.entries(t.req || {}).map(([k, v]) => `${v} ${k.toUpperCase()}`).join(", "),
        t.tiers?.length ? `Tier ${["", "I", "II", "III"][Math.min(...t.tiers)]}+` : ""].filter(Boolean).join(" · ")),
        h("div", { class: "small", html: richText(t.desc || "") }))), "codex-rows");
  } else if (tab === "runes") {
    filters = [sel("stat", "Colour", [["all", "Any colour"], ["R", "Red (Strength)"], ["G", "Green (Dexterity)"], ["B", "Blue (Intelligence)"], ["W", "White (universal)"]])];
    const list = Object.values(D.runes).filter(r => (UI.stat === "all" || r.color === UI.stat) && match(UI.q, r.name, r.desc))
      .sort((a, b) => a.color.localeCompare(b.color) || (a.tier || 0) - (b.tier || 0) || a.name.localeCompare(b.name));
    body = paged(list, r => h("div", { class: "codex-row" }, img(art.item(r.id), "codex-ico", ""),
      h("div", {}, h("b", {}, r.name), h("span", { class: "muted small" }, `${{ R: "Red", G: "Green", B: "Blue", W: "White" }[r.color]} rune · tier ${r.tier || 1}${r.requiresAttachedCard ? " · works on the item's card / attached skill" : ""}`),
        h("div", { class: "small" }, (r.desc || "").split("\n").map(l => h("div", {}, l))))), "codex-rows");
  } else {
    const list = Object.entries(D.keywords).filter(([k, v]) => match(UI.q, v.name, v.desc)).sort((a, b) => a[1].name.localeCompare(b[1].name));
    body = paged(list, ([k, v]) => h("div", { class: "codex-row kw-row" }, h("div", {}, h("b", {}, v.name), h("div", { class: "small", html: richText(v.desc || "", { "{0}": "X" }) }))), "codex-rows");
  }
  return h("section", { class: "codex" },
    h("div", { class: "frame codex-head" },
      h("h2", {}, "Encyclopedia"),
      h("p", { class: "muted" }, "Everything in the game data — numbers come straight from the game files (Android 1.0.1)."),
      h("div", { class: "seg big codex-tabs" }, TABS.map(([k, l]) => h("a", { class: k === tab ? "active" : "", href: `#/codex/${k}` }, l))),
      h("div", { class: "row codex-filters" }, search, filters)),
    body);
}

function paged(list, render, cls = "codex-cards") {
  const shown = list.slice(0, UI.page * PAGE);
  return h("div", {},
    h("p", { class: "muted small" }, `${list.length} result${list.length === 1 ? "" : "s"}`),
    h("div", { class: cls }, shown.map(render)),
    list.length > shown.length ? h("div", { class: "center" }, h("button", { class: "btn", onClick: () => { UI.page++; commit(); } }, `Show more (${list.length - shown.length} left)`)) : null);
}

function cardDetail(id) {
  const c = D.cards[id];
  const opts = masteryOptions(id), native = nativeMods(id);
  const heroes = heroesForSchool(c.school);
  const items = itemsGranting(id);
  openModal(c.name, h("div", { class: "codex-detail" },
    h("div", { class: "cd-card" }, renderCard(id, {}), cardKeywords(id)),
    h("div", { class: "cd-info" },
      h("p", {}, h("b", {}, "School: "), D.schools[c.school]?.name || c.school || "—", c.tier ? ` · Tier ${["", "I", "II", "III"][c.tier]}` : "", ` · ${c.cardType || "Skill"}`),
      heroes.length ? h("p", {}, h("b", {}, "Learned by: "), heroes.map((hid, i) => [i ? ", " : "", h("a", { href: "#/party", onClick: e => { e.preventDefault(); } }, D.heroes[hid].name)])) : null,
      items.length ? h("p", {}, h("b", {}, "Granted by items: "), items.map(it => it.name).join(", ")) : null,
      native.length ? h("p", {}, h("b", {}, "Built-in: "), native.map(m => modInfo(m).title).join(", ")) : null,
      opts.length ? h("div", {}, h("h4", {}, "Mastery — the game offers these two upgrades"),
        h("div", { class: "cd-mastery" }, opts.map((m, i) => h("div", { class: "cd-mopt" }, renderCard(id, { mastered: true, mi: i }),
          h("b", {}, `✦ ${modInfo(m).title}`), h("div", { class: "muted small" }, (modInfo(m).desc || modInfo(m).kw || "").split("\n")[0]))))) : null)), { wide: true });
  void go;
}
