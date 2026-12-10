// Hero stat calculation, following UnitStatsData.CalculateDerivedStats / RecalculateDerivedStats.
import { D } from "./data.js";
import { modRange, spentPoints, totalPoints, blocksEarned } from "./model.js";

export const calcMod = v => (v >= 10 ? Math.floor((v - 10) / 2) : Math.trunc((v - 11) / 2));
export const fmtMod = m => (m >= 0 ? `+${m}` : `${m}`);
const COLOR = { R: "Red", G: "Green", B: "Blue", W: "White" };

/** Value of an affix on a gear piece (explicit value, else top of the range). */
export function modValue(modId, tier, chosen, override) {
  const r = modRange(modId, tier, override);
  if (!r) return chosen ?? null;
  if (chosen == null) return r.max;
  return Math.max(Math.min(chosen, Math.max(r.min, r.max)), Math.min(r.min, r.max));
}

function addFields(bucket, fields, mult = 1) {
  for (const [k, v] of Object.entries(fields || {})) bucket[k] = (bucket[k] || 0) + v * mult;
}

/** Apply one affix (with rolled value) to the bucket; returns talent granted (if any). */
// "+1 <stat> per {X} cards in deck" (value = X): the game counts the hero's whole deck.
const PER_X_CARDS = { AddedStrengthPerXCardsInDeck: "strengthFromItems", AddedDexterityPerXCardsInDeck: "dexterityFromItems", AddedIntelligencePerXCardsInDeck: "intelligenceFromItems" };

/** Starting deck of the specialization + every skill chosen on a Learn node (deck of a hand-made hero). */
export function autoDeck(hero) {
  const start = D.heroes[hero.id]?.specializations?.[hero.spec || 0]?.deck || [];
  return [...start, ...gridContrib(hero).skills].filter(id => D.cards[id]).map(id => ({ id, rank: 1, mastered: false }));
}
/** The deck in use: the hero's own deck (from a save or edited on the Deck tab), else the automatic one. */
export const deckOf = hero => (hero.deck?.length ? hero.deck : autoDeck(hero));

/** A socket that holds one of your skills (DefenseSkill, SpellSkill, …) rather than a rune colour. */
export const isSkillSocket = s => !!s?.k && s.k.length > 1;
/** Cards that equipped items put into the deck. Verified on 5 real saves (101 items): an item with a skill socket
 *  never adds its own card; items without one do. Power runes in the item's sockets rank the card up. */
// Rune effects on an item's own card when it is created (Item_*Rune.GQ_ApplyRuneEffectOnCardCreate)
const POWER_CAP = { PowerRune: 4, GreaterPowerRune: 5, GrandPowerRune: 6 };   // +1 rank while the rank is below the cap
export function itemDeckCards(hero) {
  const out = [];
  for (const [slot, p] of Object.entries(hero.gear || {})) {
    const it = p && D.items[p.item];
    if (!it?.cards?.length || (p.sockets || []).some(isSkillSocket)) continue;
    for (const id of it.cards) {
      const C = D.cards[id];
      if (!C) continue;
      const maxRank = C.rankable === false ? 1 : C.maxRank || 4;
      let rank = 1 + (p.tier || 1);                          // AddBonusRanksFromItems(item.tier)
      // GQ_PostCompileDeck: Curio Attunement +1 level on amulet/ring/belt cards; Staff proficiency +1 rank on staff cards
      const tal = new Set(gridContrib(hero).talents.map(t => t.id));
      if (tal.has("CurioAttunement") && ["Amulet", "Ring", "Belt"].includes(it.type)) rank++;
      if (tal.has("ProficiencyStaffs") && it.type === "Staff") rank++;
      let copies = 1, apDelta = 0;
      const runes = [];
      for (const s of p.sockets || []) {
        if (!s.r) continue;
        if (POWER_CAP[s.r] && maxRank > 1 && rank < POWER_CAP[s.r]) { rank++; runes.push(s.r); }
        else if (s.r === "MirrorRune") { copies++; runes.push(s.r); }
        else if (s.r === "VoidRune") { copies = 0; runes.push(s.r); }
        else if (s.r === "EfficacyRune") { apDelta -= 1; runes.push(s.r); }
      }
      for (let k = 0; k < copies; k++) out.push({ id, slot, from: it.name, rank, apDelta, runes, item: true, off: (hero.itemOff || []).includes(slot) });
    }
  }
  return out;
}
/** Main deck as the game counts "Deck size": own cards not on the sideboard + item cards not benched (synergy cards excluded). */
export function activeDeck(hero) {
  return [...deckOf(hero).filter(c => !c.off), ...itemDeckCards(hero).filter(c => !c.off)];
}

/** Deck size for "+1 stat per X cards in deck" affixes: every card the hero owns, sideboard included
 *  (checked on a real save: 11 owned / 6 active cards and the game gave the +1 from X = 9). */
export function deckSize(hero) {
  return { n: deckOf(hero).length, exact: !!hero.deck?.length };
}

// "+1 <stat> per {X} levels" (ItemMod_LevelGrants*.GQ_PrecalculateStats: += level / value, integer division)
const LEVEL_GRANTS = { LevelGrantsInitiative: "initiativeFromItems", LevelGrantsMaxHP: "hpFromItems", LevelGrantsMeleeAttackDamage: "meleeDamageBonusFromItems",
  LevelGrantsRangedAttackDamage: "rangedDamageBonusFromItems", LevelGrantsSpellDamage: "spellDamageBonusFromItems" };

function applyAffix(bucket, modId, value, level, deck = 0) {
  if (PER_X_CARDS[modId]) { const f = PER_X_CARDS[modId]; bucket[f] = (bucket[f] || 0) + (value > 0 ? Math.floor(deck / value) : 0); return null; }
  if (LEVEL_GRANTS[modId]) { const f = LEVEL_GRANTS[modId]; bucket[f] = (bucket[f] || 0) + (value > 0 ? Math.floor((level || 1) / value) : 0); return null; }
  const a = D.affixes[modId];
  if (!a) return null;
  for (const [field, eff] of Object.entries(a.stats || {})) {
    if (eff.levelDivValue) bucket[field] = (bucket[field] || 0) + eff.sign * (value ? Math.floor(level / value) : 0);
    else bucket[field] = (bucket[field] || 0) + (eff.perValue || 0) * (value || 0) + (eff.flat || 0);
  }
  return a.grantsTalent || null;
}

/** Collect gear contributions. Returns {bucket, grantedTalents, pieces:[{slot, piece, item, mods:[{id,value,kind}]}]} */
export const RUN_FIELDS = { str: "strengthFromItems", dex: "dexterityFromItems", int: "intelligenceFromItems", hp: "hpFromItems", init: "initiativeFromItems",
  sp: "maxSPFromItems", physical: "physicalResistFromItems", fire: "fireResistFromItems", cold: "coldResistFromItems", lightning: "lightningResistFromItems", chaos: "chaosResistFromItems" };

export function gearContrib(hero) {
  const bucket = {}, granted = [], pieces = [];
  let deck = null;
  for (const [slot, piece] of Object.entries(hero.gear || {})) {
    if (!piece) continue;
    const item = D.items[piece.item];
    if (!item) continue;
    const mods = [];
    (item.innateMods || []).forEach((m, i) => {
      const v = modValue(m.mod, piece.tier, piece.innate?.[i], m);
      mods.push({ id: m.mod, value: v, kind: "Innate" });
    });
    (piece.mods || []).forEach(m => { if (m && m.id) mods.push({ id: m.id, value: modValue(m.id, m.t || piece.tier, m.v), kind: "Magic" }); });
    for (const m of mods) {
      if (PER_X_CARDS[m.id] && deck == null) deck = deckSize(hero).n;
      const t = applyAffix(bucket, m.id, m.value, hero.level, deck || 0);
      if (t) granted.push({ id: t, source: item.name });
    }
    for (const s of piece.sockets || []) {
      if (!s.r || !D.runes[s.r]) continue;
      const st = D.runes[s.r].stats;
      if (!st) continue;
      if (st.byColor) addFields(bucket, st.byColor[COLOR[s.k]] || {});
      else addFields(bucket, st);
    }
    pieces.push({ slot, piece, item, mods });
  }
  // run bonuses (artifacts / relics found during a run): the game adds them exactly like item bonuses
  // (UnitStatsData: Strength = (base + strengthFromItems + strFromArtifacts) * mult; maxHp/resists/initiative likewise)
  for (const [k, f] of Object.entries(RUN_FIELDS)) { const v = +hero.runBonus?.[k] || 0; if (v) bucket[f] = (bucket[f] || 0) + v; }
  return { bucket, granted, pieces };
}

/** Grid contributions: base stat points, HP/Init/AP nodes, talents, misc counts. */
export function gridContrib(hero) {
  const out = { str: 0, dex: 0, int: 0, hpNodes: 0, initNodes: 0, apNodes: 0, minDeck: 0, mastery: 0, refine: 0,
    synergy: 0, talents: [], skills: [], assimHp: 0, assimInit: 0, assimSP: 0, assimSPStart: 0, emptyTalentSockets: [] };
  const vals = D.grid.nodeValues;
  hero.grid.blocks.forEach((b, bi) => b.u.forEach(n => {
    const t = b.t[n], c = b.c?.[n];
    switch (t) {
      case "AddStatPoint": case "Add2StatPoints": if (c) out[c] += vals[t]; break;
      case "HP": out.hpNodes += vals.HP; break;
      case "Initiative": out.initNodes += vals.Initiative; break;
      case "AP": out.apNodes += vals.AP; break;
      case "ReducedMinimumDeckSize": out.minDeck -= 1; break;
      case "CloneSkill": out.minDeck += 1; break;
      case "MasteryPoint": out.mastery++; break;
      case "RefineSkill": out.refine += 2; break;
      case "SynergySocket": out.synergy++; break;
      case "AssimilateSkill":
        if (c === "str") out.assimHp += 2; else if (c === "dex") out.assimInit += 3;
        else if (c === "int") out.assimSP += 0.05; else if (c === "other") out.assimSPStart += 0.1;
        break;
      case "TalentTier1": case "TalentTier2": case "TalentTier3":
        if (c) out.talents.push({ id: c, socket: t, block: bi, node: n }); else out.emptyTalentSockets.push(t);
        break;
      default:
        if (c && D.cards[c]) out.skills.push(c);
    }
  }));
  return out;
}

/** Full stat sheet. */
// Talents whose game code depends on the equipped gear or the level (TalentEntity.GQ_PrecalculateStats), so the
// extracted "stats" (probed on an empty hero) are wrong or missing for them.
const gearType = (hero, slot) => D.items[hero.gear?.[slot]?.item]?.type;
export const isDualWielding = hero => {   // UnitItemsData.IsDualWieldingWeapons
  const mh = D.items[hero.gear?.MainHand?.item], oh = D.items[hero.gear?.Offhand?.item];
  return !!(mh && oh && !mh.isTwoHanded && oh.type !== "OffhandItem");
};
const TALENT_CODE = {
  CurioAttunement: (b, hero) => {
    if (hero.gear?.Ring1 && hero.gear?.Ring2 && hero.gear?.Belt && hero.gear?.Amulet)
      addFields(b, { physicalResistFromItems: 2, fireResistFromItems: 2, coldResistFromItems: 2, lightningResistFromItems: 2, chaosResistFromItems: 2, maxCardsFromItems: 1 });
  },
  ProficiencyStaffs: (b, hero) => { if (gearType(hero, "MainHand") === "Staff") addFields(b, { channelChargesFromItems: 1 }); },
  DualWieldMastery: (b, hero) => { if (isDualWielding(hero)) addFields(b, { initiativeFromItems: 4 }); },
  Vainglorious: (b, hero, level) => addFields(b, { intelligenceFromItems: Math.floor(level / 10), strengthFromItems: -Math.floor(level / 20), dexterityFromItems: -Math.floor(level / 20) }),
  PhysicalConditioning: b => addFields(b, { strengthFromItems: 2 }),
};

export function computeStats(hero) {
  const H = D.heroes[hero.id];
  const spec = H.specializations[hero.spec || 0].stats;
  const grid = gridContrib(hero);
  const gear = gearContrib(hero);
  const level = hero.level || 1;

  const run = activeTalentIds => {
    const b = { ...gear.bucket };
    for (const id of activeTalentIds) {
      if (TALENT_CODE[id]) TALENT_CODE[id](b, hero, level);       // talents whose effect depends on gear or level
      else addFields(b, D.talents[id]?.stats);
    }
    const g = k => b[k] || 0;
    const baseStr = spec.strength + grid.str, baseDex = spec.dexterity + grid.dex, baseInt = spec.intelligence + grid.int;
    const str = Math.floor((baseStr + g("strengthFromItems")) * (100 + g("strMultFromItems")) / 100);
    const dex = Math.floor((baseDex + g("dexterityFromItems")) * (100 + g("dexMultFromItems")) / 100);
    const int = Math.floor((baseInt + g("intelligenceFromItems")) * (100 + g("intMultFromItems")) / 100);
    return { b, g, str, dex, int, baseStr, baseDex, baseInt };
  };

  // talents: socketed + granted by items; drop the ones whose requirements are not met (CheckTalentPrerequisites)
  const all = [...grid.talents.map(t => ({ ...t, from: "grid" })), ...gear.granted.map(t => ({ id: t.id, from: "item", source: t.source }))];
  let s = run(all.map(t => t.id));
  const meets = (id, st) => {
    const req = D.talents[id]?.req || {};
    return (!req.str || st.str >= req.str) && (!req.dex || st.dex >= req.dex) && (!req.int || st.int >= req.int);
  };
  // repeat until stable: removing one talent can drop a stat below another talent's requirement
  all.forEach(t => (t.active = true));
  for (let guard = 0; guard < 10; guard++) {
    let changed = false;
    for (const t of all) if (t.active && t.from !== "item" && !meets(t.id, s)) { t.active = false; changed = true; }
    if (!changed) break;
    s = run(all.filter(t => t.active).map(t => t.id));
  }

  const { g, str, dex, int } = s;
  const strMod = calcMod(str), intMod = calcMod(int);
  // Talent_CalculatedActions (GQ_PostcalculateStats): if Int > Dex, + floor(IntMod / 2) to the Dex modifier
  const dexConv = all.some(t => t.active && t.id === "CalculatedActions") && int > dex ? Math.floor(intMod / 2) : 0;
  const dexMod = calcMod(dex) + dexConv;
  const startDexMod = calcMod(spec.dexterity);
  const hpBase = H.base.baseHp + (level - 1) + grid.hpNodes + grid.assimHp + g("hpFromItems");
  const hp = Math.trunc(hpBase * (100 + g("hpMultFromItems")) / 100) + strMod;
  const ap = Math.trunc(H.base.baseAp + grid.apNodes + g("apFromItems"));
  const sp = Math.max(0, 3 + g("maxSPFromItems") + grid.assimSP);
  const init = Math.round(H.base.baseInitiative + startDexMod + dexMod + grid.initNodes + grid.assimInit + g("initiativeFromItems"));
  const elem = Math.trunc(intMod / 2);
  const res = {
    physical: g("physicalResistFromItems"),
    fire: g("fireResistFromItems") + elem,
    cold: g("coldResistFromItems") + elem,
    lightning: g("lightningResistFromItems") + elem,
    chaos: g("chaosResistFromItems"),
  };
  // item requirement checks (ItemEntity.GetRequiredX, reduced by ReducedStatRequirements)
  const warnings = [];
  for (const p of gear.pieces) {
    const red = p.mods.filter(m => m.id === "ReducedStatRequirements").reduce((a, m) => a + (m.value || 0), 0);
    const req = p.item.req || {};
    for (const [k, v] of Object.entries(req)) {
      const need = Math.max(0, v - red), have = { str, dex, int }[k];
      if (have < need) warnings.push(`${p.item.name} needs ${need} ${k.toUpperCase()} (have ${have})`);
    }
  }
  all.filter(t => !t.active).forEach(t => {
    const r = D.talents[t.id]?.req || {};
    warnings.push(`${D.talents[t.id]?.name} is inactive: requires ${Object.entries(r).map(([k, v]) => `${v} ${k.toUpperCase()}`).join(", ")}`);
  });
  const minDeck = (hero.id === "HeroGolemancer" ? 20 : 12) + grid.minDeck;
  // skill point / block budget (level may have been lowered after building the grid)
  const spent = spentPoints(hero), total = totalPoints(hero);
  if (spent > total) warnings.push(`Skill grid uses ${spent} points but level ${level} only gives ${total}`);
  const earned = blocksEarned(spent), placed = hero.grid.blocks.length;
  if (placed > earned) warnings.push(`Skill grid has ${placed} blocks but only ${earned} are earned with ${spent} points spent`);
  return {
    level, str, dex, int, strMod, dexMod, intMod, hp, ap, sp, init,
    hand: 5 + g("maxCardsFromItems"), retained: g("numCardsRetainedFromitems"), summons: 2 + g("addedMaxSummonLimit"),
    firstDraw: g("numAdditionalCardsOnFirstTurnFromItems"),   // extra cards drawn on the first turn
    dmgBonus: { melee: g("meleeDamageBonusFromItems"), ranged: g("rangedDamageBonusFromItems"), spell: g("spellDamageBonusFromItems") },
    charges: { fury: 3 + g("furyChargesFromItems"), agility: 3 + g("agilityChargesFromItems"), channel: 3 + g("channelChargesFromItems") },
    res, minDeck, mastery: grid.mastery, synergySockets: 1 + grid.synergy, refine: grid.refine,
    spStart: g("spOnBattleStartFromItems") + grid.assimSPStart,
    talents: all, emptyTalentSockets: grid.emptyTalentSockets, skills: grid.skills, warnings, gear, bucket: g,
    spent, totalPoints: total,
  };
}
