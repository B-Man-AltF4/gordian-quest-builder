// Card value math (SkillEntity.GetBaseValueForId + GetScaledValue) and card rendering.
import { D, art, richText } from "./data.js";
import { h, img } from "./dom.js";
import { cardModifiers, modInfo } from "./mastery.js";

const SCALABLE = new Set(["ScaledDamage", "ScaledHeal", "ScaledGuard", "ScaledStatusValue"]);
const SCALED_STAT = new Set(["ScaledDamage", "ScaledBurn", "ScaledChill", "ScaledPoison", "ScaledShock", "ScaledBleed", "ScaledGuard", "ScaledStatusValue", "ScaledHeal"]);
const SCALED_E = new Set(["ScaledGuard", "ScaledBurn", "ScaledChill", "ScaledPoison", "ScaledShock", "ScaledBleed", "ScaledStatusValue", "ScaledHeal", "EffectPercent"]);

// What each modifier does to a card's values — port of SkillEntity.ApplyModifier (Mono PC build).
// bv = ModifyBaseValues (addedValueEffectiveness), st = ModifyAddedStatEffectiveness; ALL/STAT/AIL are the type groups the game uses.
const ALL = ["ScaledDamage", "ScaledGuard", "ScaledStatusValue", "ScaledHeal", "EffectPercent"];
const STAT = ["ScaledDamage", "ScaledGuard", "ScaledStatusValue", "ScaledHeal"];
const AIL = ["ScaledBurn", "ScaledChill", "ScaledShock", "ScaledBleed", "ScaledPoison"];
const MOD_EFFECTS = {
  Reach: [["bv", .25, ["ScaledDamage"]]],
  Expendable: [["bv", 1, ALL], ["st", 1, STAT]],
  PhysicalConversion: [["bv", .25, ALL]], FireConversion: [["bv", .25, ALL]], ColdConversion: [["bv", .25, ALL]],
  LightningConversion: [["bv", .25, ALL]], ChaosConversion: [["bv", .25, ALL]],
  StatusValueBoost: [["bv", .35, AIL]],
  IncreaseStoredDamage: [["st", .25, AIL]],
  Cantrip: [["ap", -1], ["st", -.5, STAT]],
  RemoveRetain: [["bv", .5, ALL], ["st", .25, STAT]],
  Recall: [["bv", .25, ALL]],
  Lightweight: [["st", -.25, STAT]],
  Piercing: [["bv", .15, ["ScaledDamage", "EffectPercent"]]],
  RemoveExpend: [["expendCost"]],
  IncreasedPayload: [["st", .5, AIL]],
  Intensify: [["ap", 2], ["st", 1.5, STAT]],
  Forceful: [["ap", 1], ["rm", .2, STAT]],
  ValueBoost: [["bv", .35, ALL], ["bv", .35, AIL]],
  Concentrated: [["bv", .4, ALL], ["bv", .4, AIL], ["st", .25, STAT], ["st", .25, AIL]],
  IncreaseDraw: [["bv", 1, ["CardDraw", "IncrementalCardDraw"]]],
  IncreaseHits: [["bv", 1, ["NumberOfHits"]]],
  Quickened: [["ap", -1], ["bv", -.6, ALL], ["bv", -2, ["FlatTurns"]], ["st", -.5, STAT]],
  AilmentFocus: [["bv", .3, ["ScaledStatusValue"]], ["st", .5, ["ScaledStatusValue"]]],
  ReducedAilments: [["bv", .25, ["ScaledDamage"]], ["st", .25, ["ScaledDamage"]], ["bv", -.6, ["ScaledStatusValue"]], ["st", -.25, ["ScaledStatusValue"]]],
  IncreasedDuration: [["bv", 1, ["FlatTurns", "TurnsIncrementable", "FlatTurnsIncrementWhenMastered"]]],
  ReducedTicks: [["bv", -1, ["TurnsReducable"]]],
  AdditionalTarget: [["bv", 1, ["NumberOfTargetsIncrementable"]]],
  AdditionalReveal: [["bv", 1, ["RevealCount"]]],
};
/** Sum of modifier effects for one value type: {bv, st, rm}. */
function modAdjust(modList, type) {
  const out = { bv: 0, st: 0, rm: 0 };
  for (const m of modList || []) for (const [k, amt, types] of MOD_EFFECTS[m] || []) if (types?.includes(type)) out[k] += amt;
  return out;
}
/** AP/SP cost after modifiers. */
export function cardCost(card, modList = []) {
  let ap = card.baseAPCost ?? 0, sp = card.baseSPCost ?? 0;
  for (const m of modList) for (const [k, amt] of MOD_EFFECTS[m] || []) {
    if (k === "ap") ap += amt;
    if (k === "expendCost") { if (sp > 0) sp += 1; else ap += 2; }
  }
  return { ap: Math.max(0, ap), sp: Math.max(0, sp) };
}

export function cardValues(card, { rank = 1, mods = null, mastered = false, modifiers = [] } = {}) {
  const dict = (mastered && card.masteredValues) || card.values || {};
  const hasScalable = Object.values(card.values || {}).some(v => SCALABLE.has(v.type));
  const hasScalableStatus = Object.values(card.values || {}).some(v => v.type === "ScaledStatusValue");
  const maxRank = card.maxRank || 4;
  const out = {};
  for (const [id, v] of Object.entries(dict)) {
    let num = v.value ?? 0;
    let s1 = 0.33; const s2 = 0.5;
    if (v.type === "ScaledStatusValue" && hasScalable) s1 = 0.2;
    else if (v.type === "FlatTurns") s1 = !hasScalable && !hasScalableStatus ? 1 : 0;
    else if (v.type === "IncrementalRank" || v.type === "IncrementalCardDraw") s1 = 1;
    else if (v.type === "FlatTurnsIncrementWhenMastered") s1 = 0;
    else if (v.type === "TurnsReducable") s1 = hasScalable ? -0.5 : -1;
    else if (["TurnsIncrementable", "ChannelChargeIncrementable", "NumberOfTargetsIncrementable"].includes(v.type)) s1 = hasScalable ? 0.5 : 1;
    const r = Math.min(rank, maxRank + 2);
    let bonus = r <= 4 ? (r - 1) * s1 : (r - 4) * s2 + 3 * s1;
    if (r > 1 && r >= maxRank) bonus += 0.25;
    const adj = modAdjust(modifiers, v.type);
    const addVal = (v.addedValueEffectiveness || 0) + adj.bv;
    const mult = 1 + bonus + addVal;
    if (id[0] === "D") {
      if (v.type === "ScaledDamage") num = Math.ceil(num * mult);
    } else if (SCALED_E.has(v.type)) num = Math.ceil(num * mult);
    else if (["TurnsIncrementable", "FlatTurnsIncrementWhenMastered", "ChannelChargeIncrementable", "TurnsReducable", "FlatTurns", "NumberOfTargetsIncrementable", "IncrementalCardDraw", "RevealCount"].includes(v.type)) num = num + Math.trunc(bonus) + Math.trunc(addVal);
    else if (v.type === "CardDraw" || v.type === "NumberOfHits") num += Math.trunc(addVal);
    else if (v.type === "IncrementalRank") num = r;
    // stat scaling
    if (mods && SCALED_STAT.has(v.type)) {
      const eff = (v.eff ?? 1) + (v.addedStatEffectiveness || 0) + adj.st;
      let stat = card.stat;
      if (stat === "White" || (card.modifiers || []).includes("Versatile")) stat = mods.highest;
      const m = { Strength: mods.str, Dexterity: mods.dex, Intelligence: mods.int }[stat] ?? 0;
      num += Math.floor(m * Math.max(0, eff));
      num = Math.ceil(num * ((v.resultMultiplier ?? 1) + adj.rm));
    }
    out[id] = Math.max(1, num);
  }
  return out;
}

const FRAME_COLOR = { 1: "tier1", 2: "tier2", 3: "tier3" };
const STAT_CLASS = { Strength: "str", Dexterity: "dex", Intelligence: "int", Universal: "uni", White: "uni" };

export function renderCard(cardId, opts = {}) {
  const c = D.cards[cardId];
  if (!c) return h("div", { class: "gcard missing" }, cardId);
  const mods = cardModifiers({ id: cardId, mastered: opts.mastered, mi: opts.mi, x: opts.extra });
  const active = [...mods.extra, ...(mods.mastery ? [mods.mastery] : [])];   // native ones are already part of the card's numbers
  const vals = cardValues(c, { ...opts, modifiers: active });
  const cc = cardCost(c, active);
  if (opts.apDelta) cc.ap = Math.max(0, cc.ap + opts.apDelta);   // e.g. Efficacy rune on an item's card
  const spCard = c.baseSPCost && !c.baseAPCost;
  const cost = spCard ? `${cc.sp}` : `${cc.ap}`;
  const costKind = spCard ? "sp" : "ap";
  const costChanged = spCard ? cc.sp !== c.baseSPCost : cc.ap !== (c.baseAPCost ?? 0);
  const rank = Math.max(1, opts.rank || 1);
  const maxRank = c.rankable === false ? 1 : c.maxRank || 4;
  // modifiers, as the game prints them under the card text ("Potent."); the mastery pick is marked with ✦
  const kwLine = (mid, isMastery) => {
    const m = modInfo(mid);
    return m.kw || !m.desc
      ? h("div", { class: "gcard-mod" + (isMastery ? " mastery" : ""), title: m.kw || m.desc || "" }, isMastery ? "✦ " : null, h("span", { class: "kw" }, m.title), ".")
      : h("div", { class: "gcard-mod" + (isMastery ? " mastery" : ""), title: m.desc }, isMastery ? "✦ " : null, h("b", {}, m.title), ": ", m.desc.split("\n")[0]);
  };
  const modLines = [...mods.native.map(k => kwLine(k, false)), ...mods.extra.map(k => kwLine(k, false)), mods.mastery ? kwLine(mods.mastery, true) : null].filter(Boolean);
  return h("div", { class: `gcard ${STAT_CLASS[c.stat] || "uni"} t${c.tier || 0} ${c.cardType?.toLowerCase() || "skill"}${opts.mastered ? " is-mastered" : ""}`,
    title: c.tier ? `Tier ${["", "I (bronze)", "II (silver)", "III (gold)"][c.tier]}` : "" },
    h("div", { class: "gcard-title" }, opts.mastered ? h("span", { class: "gcard-star", title: "Mastered" }, "✦") : null, c.name),
    h("div", { class: "gcard-art" }, img(art.card(cardId), "", c.name),
      h("div", { class: `gcard-cost ${costKind}${costChanged ? " changed" : ""}` }, cost),
      h("div", { class: "gcard-school" }, img(art.school(c.school), "", c.school)),
      c.tier >= 1 && c.tier <= 3 ? img(art.ui(`tier_${c.tier}`), "gcard-tier", `Tier ${c.tier}`) : null,
      maxRank > 1 ? h("div", { class: "gcard-pips", title: `Rank ${rank} of ${maxRank}` },
        Array.from({ length: maxRank }, (_, i) => h("i", { class: i < rank ? "on" : "" }))) : null),
    h("div", { class: "gcard-tags" }, (c.tags || []).filter(t => !t.startsWith("_")).slice(0, 4).join(", ")),
    h("div", { class: "gcard-text" }, h("div", { html: richText(c.desc, vals) }), modLines.length ? h("div", { class: "gcard-mods" }, modLines) : null));
}

/** Keyword glossary for a card's hover terms. */
export function cardKeywords(cardId) {
  const c = D.cards[cardId];
  const terms = [...(c?.hoverTerms || []), ...(c?.modifiers || [])].filter(t => D.keywords[t]);
  if (!terms.length) return null;
  return h("div", { class: "kw-list" }, terms.map(t => h("div", { class: "kw-item" },
    h("b", {}, D.keywords[t].name), h("span", { html: richText(D.keywords[t].desc, { "{0}": "X" }) }))));
}
