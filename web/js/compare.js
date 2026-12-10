// "As played" vs improved: what changed between a hero's frozen as-played build and the current (edited) one.
import { D } from "./data.js";
import { computeStats, gridContrib, deckOf, activeDeck } from "./stats.js";
import { specName } from "./data.js";
import { chosenMastery, modInfo } from "./mastery.js";

/** JSON with sorted keys, so an edit that was undone compares equal. */
export function canon(x) {
  return JSON.stringify(x, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v));
}
export const sameBuild = hero => { if (!hero?.asPlayed) return true; const { asPlayed, notes, ...cur } = hero; void notes; return canon(cur) === canon(asPlayed); };

const SLOT_NAMES = { Headgear: "Head", BodyArmor: "Body", Gloves: "Gloves", Boots: "Boots", MainHand: "Main hand", Offhand: "Off-hand",
  Amulet: "Amulet", Ring1: "Ring 1", Ring2: "Ring 2", Belt: "Belt", Talisman: "Curio" };
const itemName = p => (p ? D.items[p.item]?.name || p.item : "empty");
const pieceKey = p => (p ? JSON.stringify([p.item, p.tier, p.rarity, p.mods, p.innate, (p.sockets || []).map(s => s.r || "")]) : "");
const counts = list => list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
function multisetDiff(a, b) {
  const A = counts(a), B = counts(b), added = [], removed = [];
  for (const [k, n] of B) for (let i = 0; i < n - (A.get(k) || 0); i++) added.push(k);
  for (const [k, n] of A) for (let i = 0; i < n - (B.get(k) || 0); i++) removed.push(k);
  return { added, removed };
}

/** -> { changed: bool, lines: [{kind, text}], stats: [[label, before, after]] } */
export function heroDiff(hero) {
  const before = hero.asPlayed;
  if (!before) return null;
  const { asPlayed, notes, ...cur } = hero;
  void asPlayed; void notes;
  if (canon(cur) === canon(before)) return { changed: false, lines: [], stats: [] };
  const lines = [];
  const push = (kind, text) => lines.push({ kind, text });
  if (before.level !== cur.level) push("level", `Level ${before.level} → ${cur.level}`);
  if (before.spec !== cur.spec) push("spec", `Specialization ${specName(hero.id, before.spec)} → ${specName(hero.id, cur.spec)}`);
  for (const slot of Object.keys(SLOT_NAMES)) {
    const a = before.gear?.[slot], b = cur.gear?.[slot];
    if (pieceKey(a) === pieceKey(b)) continue;
    if (a && b && a.item === b.item) push("gear", `${SLOT_NAMES[slot]}: ${itemName(b)} — affixes/runes changed`);
    else push("gear", `${SLOT_NAMES[slot]}: ${itemName(a)} → ${itemName(b)}`);
  }
  const ga = gridContrib(before), gb = gridContrib(cur);
  const tal = multisetDiff(ga.talents.map(t => t.id), gb.talents.map(t => t.id));
  tal.added.forEach(t => push("talent", `+ talent ${D.talents[t]?.name || t}`));
  tal.removed.forEach(t => push("talent", `− talent ${D.talents[t]?.name || t}`));
  const sk = multisetDiff(ga.skills, gb.skills);
  sk.added.forEach(c => push("skill", `+ skill ${D.cards[c]?.name || c}`));
  sk.removed.forEach(c => push("skill", `− skill ${D.cards[c]?.name || c}`));
  for (const [k, n] of [["str", "Strength"], ["dex", "Dexterity"], ["int", "Intelligence"]]) {
    if (ga[k] !== gb[k]) push("grid", `Grid stat points: ${n} ${ga[k]} → ${gb[k]}`);
  }
  const nodes = x => x.grid.blocks.reduce((a, b) => a + b.u.length, 0);
  if (before.grid.blocks.length !== cur.grid.blocks.length) push("grid", `Skill blocks ${before.grid.blocks.length} → ${cur.grid.blocks.length}`);
  else if (JSON.stringify(before.grid.blocks.map(b => [b.t, b.u.slice().sort()])) !== JSON.stringify(cur.grid.blocks.map(b => [b.t, b.u.slice().sort()])))
    push("grid", `Skill grid path changed (${nodes(before)} → ${nodes(cur)} nodes unlocked)`);
  const da = deckOf(before), db = deckOf(cur);
  const dk = multisetDiff(da.map(c => c.id), db.map(c => c.id));
  dk.added.forEach(c => push("deck", `+ card ${D.cards[c]?.name || c}`));
  dk.removed.forEach(c => push("deck", `− card ${D.cards[c]?.name || c}`));
  const rk = x => x.reduce((a, c) => a + (c.rank || 1) - 1, 0), ms = x => x.filter(c => c.mastered).length;
  void rk;
  if (ms(da) !== ms(db)) push("deck", `Mastered cards ${ms(da)} → ${ms(db)}`);
  // which upgrade each mastered card took: report picks that changed, were added or were removed
  const picks = x => x.filter(c => c.mastered).map(c => `${c.id}\u0000${chosenMastery(c) || ""}`);
  const pk = multisetDiff(picks(da), picks(db));
  const name = k => { const [id, m] = k.split("\u0000"); return [D.cards[id]?.name || id, m ? modInfo(m).title : "mastered"]; };
  const gone = pk.removed.map(name), came = pk.added.map(name);
  for (const [card, m] of came) {
    const j = gone.findIndex(g => g[0] === card);
    if (j >= 0) { push("deck", `✦ ${card}: ${gone[j][1]} → ${m}`); gone.splice(j, 1); }
    else push("deck", `✦ ${card} mastered: ${m}`);
  }
  gone.forEach(([card, m]) => push("deck", `✦ ${card} no longer mastered (${m})`));
  const rankOf = x => x.map(c => `${c.id}\u0000${c.rank || 1}`);
  const rkd = multisetDiff(rankOf(da), rankOf(db));
  const rg = rkd.removed.map(k => k.split("\u0000")), ra = rkd.added.map(k => k.split("\u0000"));
  for (const [id, r] of ra) { const j = rg.findIndex(g => g[0] === id); if (j >= 0) { push("deck", `${D.cards[id]?.name || id}: rank ${rg[j][1]} → ${r}`); rg.splice(j, 1); } }
  const aa = activeDeck(before), ab = activeDeck(cur);
  const mv = multisetDiff(aa.map(c => c.id), ab.map(c => c.id));
  // cards that were only moved between deck and sideboard (not added/removed overall)
  const movedIn = mv.added.filter(c => !dk.added.includes(c)), movedOut = mv.removed.filter(c => !dk.removed.includes(c));
  movedIn.forEach(c => push("deck", `Into the deck: ${D.cards[c]?.name || c}`));
  movedOut.forEach(c => push("deck", `To the sideboard: ${D.cards[c]?.name || c}`));
  if (aa.length !== ab.length) push("deck", `Deck size ${aa.length} → ${ab.length}`);
  if ((before.synergy || []).join() !== (cur.synergy || []).join()) push("deck", "Synergy cards changed");
  if (!lines.length) push("other", "Small changes (bonus points, plans or choices)");
  const sa = computeStats(before), sb = computeStats(cur);
  const stats = [["Strength", sa.str, sb.str], ["Dexterity", sa.dex, sb.dex], ["Intelligence", sa.int, sb.int], ["HP", sa.hp, sb.hp], ["AP", sa.ap, sb.ap],
    ["Max SP", +sa.sp.toFixed(2), +sb.sp.toFixed(2)], ["Initiative", sa.init, sb.init], ["Max hand draw", sa.hand, sb.hand], ["Minimum deck size", sa.minDeck, sb.minDeck],
    ["Physical resist", sa.res.physical, sb.res.physical], ["Fire resist", sa.res.fire, sb.res.fire], ["Cold resist", sa.res.cold, sb.res.cold],
    ["Lightning resist", sa.res.lightning, sb.res.lightning], ["Chaos resist", sa.res.chaos, sb.res.chaos]].filter(r => r[1] !== r[2]);
  return { changed: true, lines, stats };
}

export const improvedCount = hero => (hero?.asPlayed ? (heroDiff(hero)?.lines.length || 0) : 0);
