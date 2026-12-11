// Compare two parties side by side: the current party, parties saved in this browser, or community builds.
// Heroes are paired by hero (same hero in both) and then by team slot; stat, gear, talent and deck differences are highlighted.
import { D, art, specName } from "../data.js";
import { h, img } from "../dom.js";
import { S, commit } from "../app.js";
import { computeStats, deckOf, activeDeck } from "../stats.js";
import { store } from "../model.js";
import * as API from "../community-backend.js";

const UI = { a: "current", b: "", community: null, loading: false };
/** build: the community build itself, for one that is not in the public list (link-only) */
export function compareWith(key, build = null) { UI.a = "current"; UI.b = key; if (build) UI.extra = build; }
const communityBuilds = () => { const l = UI.community || []; return UI.extra && !l.some(x => x.id === UI.extra.id) ? [...l, UI.extra] : l; };

const ROWS = [
  ["Strength", s => s.str], ["Dexterity", s => s.dex], ["Intelligence", s => s.int], ["HP", s => s.hp], ["AP", s => s.ap],
  ["Max SP", s => +s.sp.toFixed(2)], ["Initiative", s => s.init], ["Max hand draw", s => s.hand], ["Minimum deck size", s => s.minDeck, true],
  ["Physical resist", s => s.res.physical], ["Fire resist", s => s.res.fire], ["Cold resist", s => s.res.cold],
  ["Lightning resist", s => s.res.lightning], ["Chaos resist", s => s.res.chaos], ["Masteries", s => s.mastery],
];
const SLOTS = ["Headgear", "BodyArmor", "Gloves", "Boots", "MainHand", "Offhand", "Amulet", "Ring1", "Ring2", "Belt"];
const SLOT_NAME = { Headgear: "Head", BodyArmor: "Body", Gloves: "Gloves", Boots: "Boots", MainHand: "Main hand", Offhand: "Off-hand", Amulet: "Amulet", Ring1: "Ring 1", Ring2: "Ring 2", Belt: "Belt" };

function sources() {
  const out = [["current", `Current party — ${S.party.name}`]];
  store.list().forEach(p => out.push([`saved:${p.uid}`, `Saved — ${p.name}`]));
  communityBuilds().forEach(b => out.push([`community:${b.id}`, `Community — ${b.title}${b.author ? ` (${b.author})` : ""}`]));
  return out;
}
function partyFor(key) {
  if (!key) return null;
  if (key === "current") return S.party;
  if (key.startsWith("saved:")) return store.list().find(p => p.uid === key.slice(6)) || null;
  if (key.startsWith("community:")) { const b = communityBuilds().find(x => x.id === key.slice(10)); return b ? { name: b.title, ...b.data } : null; }
  return null;
}

/** Pair heroes: same hero first, then remaining team slots in order. */
function pairs(a, b) {
  const A = (a?.heroes || []).filter(Boolean), B = (b?.heroes || []).filter(Boolean);
  const out = [], usedB = new Set();
  for (const x of A) { const j = B.findIndex((y, k) => !usedB.has(k) && y.id === x.id); if (j >= 0) { usedB.add(j); out.push([x, B[j]]); } else out.push([x, null]); }
  B.forEach((y, k) => { if (!usedB.has(k)) { const free = out.find(p => !p[1] && p[0].id !== y.id && !p.paired); if (free) { free[1] = y; free.paired = true; } else out.push([null, y]); } });
  return out;
}

export function renderCompare() {
  if (UI.community == null && !UI.loading) {
    UI.loading = true;
    API.listPlayerBuilds().then(l => { UI.community = l; }).catch(() => { UI.community = []; }).finally(() => { UI.loading = false; commit(); });
  }
  const opts = sources();
  if (!UI.b) UI.b = opts.find(o => o[0] !== UI.a)?.[0] || "";
  const sel = (which) => h("select", { class: "cmp-select", "aria-label": `Party ${which.toUpperCase()}`, onChange: e => { UI[which] = e.target.value; commit(); } },
    h("option", { value: "" }, "— choose a party —"), opts.map(([k, l]) => h("option", { value: k, selected: UI[which] === k }, l)));
  const A = partyFor(UI.a), B = partyFor(UI.b);
  const head = h("div", { class: "frame cmp-head" },
    h("h2", {}, "Compare builds"),
    h("p", { class: "muted" }, "Pick two parties: your current one, one you saved, or a community build. Heroes are matched up and every difference is highlighted (green = B is higher)."),
    h("div", { class: "cmp-pickers" },
      h("label", {}, h("span", { class: "cmp-tag a" }, "A"), sel("a")),
      h("button", { class: "btn", title: "Swap A and B", onClick: () => { [UI.a, UI.b] = [UI.b, UI.a]; commit(); } }, "⇄"),
      h("label", {}, h("span", { class: "cmp-tag b" }, "B"), sel("b"))),
    UI.loading ? h("p", { class: "muted small" }, "Loading community builds…") : null);
  if (!A || !B) return h("section", { class: "compare" }, head, h("p", { class: "muted pad" }, "Choose two parties to compare."));
  return h("section", { class: "compare" }, head, pairs(A, B).map(([x, y]) => heroCompare(x, y)));
}

function heroCompare(x, y) {
  const name = hero => hero ? `${D.heroes[hero.id]?.name} · ${specName(hero.id, hero.spec)} · Lv ${hero.level}` : "—";
  const sx = x && computeStats(x), sy = y && computeStats(y);
  const table = h("table", { class: "cmp-table" },
    h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "A"), h("th", {}, "B"), h("th", {}, "B − A"))),
    h("tbody", {}, ROWS.map(([label, f, lowerIsBetter]) => {
      const a = sx ? f(sx) : null, b = sy ? f(sy) : null;
      const d = a != null && b != null ? +(b - a).toFixed(2) : null;
      const cls = d == null || d === 0 ? "" : (lowerIsBetter ? d < 0 : d > 0) ? "up" : "down";
      return h("tr", { class: d ? "changed" : "" }, h("td", {}, label), h("td", { class: "num" }, a ?? "—"), h("td", { class: "num" }, b ?? "—"),
        h("td", { class: "num " + cls }, d ? `${d > 0 ? "+" : ""}${d}` : ""));
    })));
  const gearRows = SLOTS.map(slot => {
    const ia = x?.gear?.[slot]?.item, ib = y?.gear?.[slot]?.item;
    if (ia === ib) return null;
    return h("li", {}, h("b", {}, SLOT_NAME[slot] + ": "), h("span", { class: "cmp-a" }, D.items[ia]?.name || "empty"), " → ", h("span", { class: "cmp-b" }, D.items[ib]?.name || "empty"));
  }).filter(Boolean);
  const talents = hero => new Set(hero ? computeStats(hero).talents.map(t => t.id) : []);
  const ta = talents(x), tb = talents(y);
  const onlyA = [...ta].filter(t => !tb.has(t)), onlyB = [...tb].filter(t => !ta.has(t));
  const deckIds = hero => hero ? activeDeck(hero).map(c => c.id) : [];
  const count = l => l.reduce((m, id) => m.set(id, (m.get(id) || 0) + 1), new Map());
  const ca = count(deckIds(x)), cb = count(deckIds(y));
  const deckDiff = [...new Set([...ca.keys(), ...cb.keys()])].map(id => [id, (cb.get(id) || 0) - (ca.get(id) || 0)]).filter(([, d]) => d)
    .sort((p, q) => q[1] - p[1]);
  return h("article", { class: "cmp-hero panel" },
    h("div", { class: "cmp-hero-head" },
      h("div", { class: "cmp-side a" }, x ? img(art.hero(x.id), "cmp-portrait", "") : null, h("div", {}, h("span", { class: "cmp-tag a" }, "A"), " ", name(x))),
      h("div", { class: "cmp-side b" }, y ? img(art.hero(y.id), "cmp-portrait", "") : null, h("div", {}, h("span", { class: "cmp-tag b" }, "B"), " ", name(y)))),
    h("div", { class: "cmp-body" },
      h("div", { class: "table-scroll" }, table),
      h("div", { class: "cmp-lists" },
        h("h4", {}, "Gear differences"), gearRows.length ? h("ul", { class: "cmp-list" }, gearRows) : h("p", { class: "muted small" }, "Same gear."),
        h("h4", {}, "Talents"), onlyA.length || onlyB.length ? h("ul", { class: "cmp-list" },
          onlyA.map(t => h("li", {}, h("span", { class: "cmp-a" }, "only A: "), D.talents[t]?.name || t)),
          onlyB.map(t => h("li", {}, h("span", { class: "cmp-b" }, "only B: "), D.talents[t]?.name || t))) : h("p", { class: "muted small" }, "Same talents."),
        h("h4", {}, `Deck (${deckIds(x).length} vs ${deckIds(y).length} cards)`),
        deckDiff.length ? h("ul", { class: "cmp-list" }, deckDiff.slice(0, 14).map(([id, d]) => h("li", {},
          h("span", { class: d > 0 ? "cmp-b" : "cmp-a" }, `${d > 0 ? "+" : "−"}${Math.abs(d)} `), D.cards[id]?.name || id)),
          deckDiff.length > 14 ? h("li", { class: "muted" }, `…and ${deckDiff.length - 14} more`) : null) : h("p", { class: "muted small" }, "Same main deck."))));
}
void deckOf;
