import { D, art, richText } from "../data.js";
import { h, img, bindTooltip, openModal, toast } from "../dom.js";
import { S, heroAt, commit } from "../app.js";
import { NODE_POS, blockCenter, IN_BLOCK_LINKS, crossLinks, unlockable, canRelock, freeBlockSpots, spentPoints, totalPoints,
  blocksEarned, nextThreshold, rollBlock, makeStartBlock, specialPool, FILLER, SCHOOL_NODES, TALENT_NODE_TIER } from "../model.js";
import { renderCard } from "../cards.js";
import { computeStats } from "../stats.js";
import { talentTree } from "./talenttree.js";

const U = 50; // px per grid unit

const SHAPE = {
  HP: "circle", Initiative: "circle", AddStatPoint: "circle", Add2StatPoints: "circlebig", AP: "circlebig", SynergySocket: "circlebig",
  IncreaseSkillRank: "octasmall", RandomSkillFromAllSchools: "octamed", RareSkill: "octamed", RandomSkillFromSchool: "octamed",
  CommonSkill: "octamed", MasteryPoint: "octamed", RefineSkill: "octamed", DiscardPoint: "octamed",
  EpicSkill: "octabig", ReducedMinimumDeckSize: "octabig", AssimilateSkill: "octabig", CloneSkill: "octabig",
  TalentTier1: "diamond", TalentTier2: "diamond", TalentTier3: "diamond",
};
const SIZE = { circle: 0.66, circlebig: 0.84, octasmall: 0.66, octamed: 0.82, octabig: 1.0, diamond: 1.05 };
const ICON = {
  HP: ["icn_node_hp", "icn_node_hp_activated"], Initiative: ["icn_node_initiative", "icn_node_initiative_activated"],
  AP: ["icn_node_ap_normal_v2", "icn_node_ap_activated_v2"], IncreaseSkillRank: ["icn_node_rankup", "icn_node_rankup_activated"],
  RandomSkillFromAllSchools: ["icn_node_learn", "icn_node_learn_activated"], MasteryPoint: ["icn_node_mastery_normal", "icn_node_mastery_activated"],
  RefineSkill: ["icn_node_discard", "icn_node_discard_activated"], DiscardPoint: ["icn_node_discard", "icn_node_discard_activated"],
  ReducedMinimumDeckSize: ["icn_node_minimumdeck_normal", "icn_node_minimumdeck_activated"],
  AssimilateSkill: ["icn_node_assimilate_normal", "icn_node_assimilate_activated"], CloneSkill: ["icn_node_clone", "icn_node_clone_activated"],
  SynergySocket: ["icn_node_synergy_normal", "icn_node_synergy_activated"],
};
const STAT_ICON1 = { str: "icn_node_statstr_active", dex: "icn_node_statdex_active", int: "icn_node_statint_active" };
const STAT_ICON2 = { str: "icn_node_statstr2_active", dex: "icn_node_statxdex2_active", int: "icn_node_statxint2_active" };
const NODE_NAME = {
  StartNode: "Start", HP: "Increase HP", Initiative: "Increase Initiative", AP: "Increased AP", AddStatPoint: "Add Stat Point",
  Add2StatPoints: "Add 2 Stat Points", IncreaseSkillRank: "Increase Skill Rank", RandomSkillFromAllSchools: "Learn Skill",
  RareSkill: "Rare Skill (II)", EpicSkill: "Epic Skill (III)", RandomSkillFromSchool: "Learn Skill (school)", CommonSkill: "Common Skill (I)",
  MasteryPoint: "Skill Mastery", RefineSkill: "Refine", ReducedMinimumDeckSize: "Reduced Minimum Deck Size", AssimilateSkill: "Assimilate Skill",
  CloneSkill: "Clone Skill", SynergySocket: "Synergy Socket", TalentTier1: "Tier I Talent Socket", TalentTier2: "Tier II Talent Socket",
  TalentTier3: "Tier III Talent Socket", DiscardPoint: "Discard Skill",
};

const UI = { edit: false, placing: null };

export function renderGrid(idx, st) {
  const hero = heroAt(idx);
  const g = hero.grid;
  const spent = spentPoints(hero), total = totalPoints(hero);
  const earned = blocksEarned(spent), placed = g.blocks.length;
  const avail = unlockable(hero);
  const canPlace = placed < Math.min(earned, 16 + 4);

  // ---- toolbar ----
  const bar = h("div", { class: "grid-bar" },
    h("div", { class: "gb-points" }, img(art.ui("icn_skills"), "ico"), h("b", {}, total - spent), h("span", { class: "muted" }, ` skill points left (${spent}/${total} spent)`)),
    h("div", { class: "gb-next muted" }, `Blocks ${placed}/${earned} · next block at ${nextThreshold(spent)} points spent`),
    h("div", { class: "gb-actions" },
      h("label", { class: "check", title: "Extra skill points on top of 1 per level — e.g. from tomes, events or shrines in your run" }, "Bonus skill points ⓘ",
        h("input", { type: "number", class: "num", min: 0, max: 50, value: hero.bonusSP || 0, onChange: e => { hero.bonusSP = Math.max(0, +e.target.value || 0); commit(); } })),
      canPlace ? h("button", { class: "btn gold pulse", onClick: () => chooseBlock(hero) }, "Add skill block") : null,
      h("button", { class: "btn" + (UI.edit ? " active" : ""), title: "Change node types to copy the grid from your game", onClick: () => { UI.edit = !UI.edit; commit(); } }, UI.edit ? "Done editing" : "Edit layout"),
      h("button", { class: "btn danger", onClick: () => resetGrid(hero) }, "Reset grid")));

  if (UI.placing && UI.placing.hero !== hero) UI.placing = null;

  // ---- geometry ----
  const pts = [];
  g.blocks.forEach(b => { const [cx, cy] = blockCenter(b); pts.push([cx - 3, cy - 3], [cx + 3, cy + 3]); });
  const spots = UI.placing ? freeBlockSpots(hero) : [];
  spots.forEach(b => { const [cx, cy] = blockCenter(b); pts.push([cx - 3, cy - 3], [cx + 3, cy + 3]); });
  const minX = Math.min(...pts.map(p => p[0])), maxX = Math.max(...pts.map(p => p[0]));
  const minY = Math.min(...pts.map(p => p[1])), maxY = Math.max(...pts.map(p => p[1]));
  const W = (maxX - minX) * U, H = (maxY - minY) * U;
  const px = ([x, y]) => [(x - minX) * U, (y - minY) * U];
  const nodeXY = (bi, n) => { const b = g.blocks[bi]; const [cx, cy] = blockCenter(b); return px([cx + NODE_POS[n][0], cy + NODE_POS[n][1]]); };
  const isU = (bi, n) => g.blocks[bi].u.includes(n);

  // ---- svg: frames + links ----
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", W); svg.setAttribute("height", H); svg.setAttribute("class", "grid-svg");
  const el = (tag, attrs) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); svg.append(e); return e; };
  const diamond = (b, cls) => {
    const [cx, cy] = px(blockCenter(b)); const r = 2.85 * U;
    return el("polygon", { points: `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`, class: cls });
  };
  g.blocks.forEach(b => diamond(b, "block-frame"));
  const link = (a, b, on) => { const [x1, y1] = a, [x2, y2] = b; el("line", { x1, y1, x2, y2, class: "link" + (on ? " on" : "") }); };
  g.blocks.forEach((b, bi) => IN_BLOCK_LINKS.forEach(([p, q]) => link(nodeXY(bi, p), nodeXY(bi, q), isU(bi, p) && isU(bi, q))));
  crossLinks(g).forEach(([oi, o, ni, n]) => link(nodeXY(oi, o), nodeXY(ni, n), isU(oi, o) && isU(ni, n)));

  // ---- nodes ----
  const layer = h("div", { class: "grid-layer", style: { width: W + "px", height: H + "px" } }, svg);
  g.blocks.forEach((b, bi) => {
    for (let n = 0; n < 13; n++) {
      const [x, y] = nodeXY(bi, n);
      layer.append(nodeEl(hero, bi, n, x, y, avail.has(`${bi}:${n}`), spent < total));
    }
    if (UI.edit && bi > 0 && !b.u.length) {
      const [cx, cy] = px(blockCenter(b));
      layer.append(h("button", { class: "block-remove", style: { left: cx + 1.6 * U + "px", top: cy - 2.2 * U + "px" }, title: "Remove this block",
        onClick: () => { g.blocks.splice(bi, 1); commit(); } }, "✕"));
    }
  });
  spots.forEach(spot => {
    const [cx, cy] = px(blockCenter(spot)); const r = 2.85 * U;
    layer.append(h("button", { class: "spot", style: { left: cx - r + "px", top: cy - r + "px", width: 2 * r + "px", height: 2 * r + "px" },
      title: "Place the block here", onClick: () => placeBlock(hero, spot) }, h("span", {}, "Place here")));
  });

  const canvas = h("div", { class: "grid-canvas" }, layer);
  requestAnimationFrame(() => {
    const [sx, sy] = px(blockCenter(g.blocks[0]));
    canvas.scrollLeft = sx - canvas.clientWidth / 2;
    canvas.scrollTop = sy - canvas.clientHeight / 2;
  });

  const side = gridSidebar(hero, st);
  return h("div", { class: "grid-view" }, bar,
    UI.placing ? h("div", { class: "placing-note" }, "Choose where to attach the new block (highlighted spots).", h("button", { class: "btn", onClick: () => { UI.placing = null; commit(); } }, "Cancel")) : null,
    UI.edit ? h("div", { class: "placing-note" }, "Edit layout: click a node to change its type (to match your in-game grid). Empty blocks can be removed with ✕.") : null,
    h("div", { class: "grid-wrap" }, canvas, side));
}

function nodeEl(hero, bi, n, x, y, available, hasPoints) {
  const b = hero.grid.blocks[bi];
  const t = b.t[n], c = b.c?.[n], on = b.u.includes(n);
  if (t === "StartNode") {
    return h("div", { class: "gnode start", style: { left: x + "px", top: y + "px" } }, img(art.crest(hero.id), "", "start"));
  }
  const shape = SHAPE[t] || "circle";
  const size = SIZE[shape] * U * 1.18;
  let frame;
  if (shape === "diamond") frame = on ? (c ? "btn_node_talentunlocked_filled" : "btn_node_talenuntlocked_normal") : "btn_node_talentlocked_normal";
  else frame = `btn_node_${shape}_${on ? "activated" : "normal"}`;
  let icon = null, iconCls = "gi";
  if (TALENT_NODE_TIER[t]) icon = c ? art.talent(c) : art.ui(on ? "icn_node_unlockedtalent" : "icn_node_lockedtalent");
  else if (t === "AddStatPoint") icon = art.ui(c ? STAT_ICON1[c] : "icn_general_add");
  else if (t === "Add2StatPoints") icon = art.ui(c ? STAT_ICON2[c] : "icn_general_add");
  else if (SCHOOL_NODES.has(t)) { icon = c && D.cards[c] ? art.card(c) : art.school(b.s[n]); if (c) iconCls += " cardart"; }
  else if (t === "RandomSkillFromAllSchools" && c && D.cards[c]) { icon = art.card(c); iconCls += " cardart"; }
  else if (ICON[t]) icon = art.ui(ICON[t][on ? 1 : 0]);
  const cls = ["gnode", shape, on ? "on" : "", !on && available ? "avail" : "", !on && available && !hasPoints ? "nopts" : "", UI.edit ? "editing" : ""].join(" ");
  const el = h("button", { class: cls, style: { left: x + "px", top: y + "px", width: size + "px", height: size + "px" },
    onClick: () => onNodeClick(hero, bi, n, available, hasPoints) },
    img(art.ui(frame), "gframe"), icon ? img(icon, iconCls) : null,
    TALENT_NODE_TIER[t] ? img(art.ui(`tier_${TALENT_NODE_TIER[t]}`), "gtier") : null,
    t === "RareSkill" ? h("span", { class: "groman" }, "II") : t === "EpicSkill" ? h("span", { class: "groman" }, "III") : null,
    t === "Add2StatPoints" && !c ? h("span", { class: "groman" }, "2") : null);
  bindTooltip(el, () => nodeTip(hero, bi, n));
  return el;
}

function nodeTip(hero, bi, n) {
  const b = hero.grid.blocks[bi];
  const t = b.t[n], c = b.c?.[n], on = b.u.includes(n);
  const txt = D.grid.nodeText[t];
  const vals = { "{0}": D.grid.nodeValues[t] ?? "" };
  const parts = [h("div", { class: "tt-head" }, NODE_NAME[t] || t)];
  if (SCHOOL_NODES.has(t) && b.s[n]) parts.push(h("div", { class: "muted" }, D.schools[b.s[n]]?.name));
  if (txt?.desc) parts.push(h("div", { class: "tt-body", html: richText(txt.desc, vals) }));
  if (TALENT_NODE_TIER[t] && c) parts.push(h("div", { class: "tt-body" }, h("b", { class: "gold" }, D.talents[c]?.name), h("div", { html: richText(D.talents[c]?.desc) })));
  if ((t === "AddStatPoint" || t === "Add2StatPoints") && c) parts.push(h("div", { class: "tt-body gold" }, `+${D.grid.nodeValues[t]} ${{ str: "Strength", dex: "Dexterity", int: "Intelligence" }[c]}`));
  if (c && D.cards[c]) parts.push(renderCard(c));
  parts.push(h("div", { class: "muted small" }, UI.edit ? "Click to change node type" : on ? "Click to change or refund" : "Click to unlock (1 skill point)"));
  return h("div", { class: "node-tt" }, parts);
}

// ---------------- interactions ----------------
function onNodeClick(hero, bi, n, available, hasPoints) {
  const b = hero.grid.blocks[bi];
  if (UI.edit) return editNode(hero, bi, n);
  if (b.u.includes(n)) return nodeMenu(hero, bi, n);
  if (!available) return toast("Unlock a connected node first");
  if (!hasPoints) return toast("No skill points left — raise the hero's level");
  b.u.push(n);
  b.c = b.c || {};
  needsChoice(b.t[n]) ? chooseFor(hero, bi, n, true) : commit();
}

const needsChoice = t => ["AddStatPoint", "Add2StatPoints", "AssimilateSkill", "TalentTier1", "TalentTier2", "TalentTier3",
  "RandomSkillFromAllSchools", "RareSkill", "EpicSkill", "RandomSkillFromSchool", "CommonSkill"].includes(t);

function nodeMenu(hero, bi, n) {
  const b = hero.grid.blocks[bi];
  let close;
  const relock = canRelock(hero, bi, n);
  const body = h("div", { class: "node-menu" },
    needsChoice(b.t[n]) ? h("button", { class: "btn gold", onClick: () => { close(); chooseFor(hero, bi, n, false); } }, "Change choice") : null,
    h("button", { class: "btn danger", disabled: !relock, title: relock ? "" : "Other unlocked nodes depend on this one",
      onClick: () => { b.u = b.u.filter(x => x !== n); if (b.c) delete b.c[n]; close(); commit(); } }, "Refund node"));
  close = openModal(NODE_NAME[b.t[n]] || b.t[n], body);
}

function chooseFor(hero, bi, n, fresh) {
  const b = hero.grid.blocks[bi];
  const t = b.t[n];
  let done = false, close;
  const pick = v => { done = true; b.c[n] = v; if (v == null) delete b.c[n]; close(); commit(); };
  const onClose = () => { if (!done && fresh && (t === "AddStatPoint" || t === "Add2StatPoints")) { b.u = b.u.filter(x => x !== n); } if (!done) commit(); };
  let body;
  if (t === "AddStatPoint" || t === "Add2StatPoints" || t === "AssimilateSkill") {
    const opts = t === "AssimilateSkill" ? [["str", "Strength skill: +2 HP"], ["dex", "Dexterity skill: +3 Initiative"], ["int", "Intelligence skill: +5% max SP"], ["other", "Other: +0.1 SP at battle start"]]
      : [["str", "Strength"], ["dex", "Dexterity"], ["int", "Intelligence"]];
    body = h("div", { class: "stat-choice" }, opts.map(([k, l]) => h("button", { class: "stat-pick " + k, onClick: () => pick(k) },
      k !== "other" ? img(art.ui(`card_addstat_${k}`), "", "") : null, h("b", {}, t === "AssimilateSkill" ? l : `+${D.grid.nodeValues[t]} ${l}`))));
  } else if (TALENT_NODE_TIER[t]) {
    body = talentPicker(hero, TALENT_NODE_TIER[t], b.c[n], pick);
  } else {
    body = skillPicker(hero, b, n, pick);
  }
  close = openModal(NODE_NAME[t] || t, body, { wide: !!TALENT_NODE_TIER[t] || !["AddStatPoint", "Add2StatPoints", "AssimilateSkill"].includes(t), onClose });
}

export function talentPicker(hero, tier, current, pick) {
  const used = new Set();
  hero.grid.blocks.forEach(b => b.u.forEach(n => { if (TALENT_NODE_TIER[b.t[n]] && b.c?.[n]) used.add(b.c[n]); }));
  const st = computeStats(hero);
  return h("div", { class: "talent-picker" },
    h("div", { class: "row" }, h("span", { class: "muted" }, `Tier ${["", "I", "II", "III"][tier]} socket: pick a talent of tier ${["", "I", "I–II", "I–III"][tier]} whose stat requirement you meet.`),
      current ? h("button", { class: "btn", onClick: () => pick(null) }, "Empty this socket") : null),
    talentTree({ st, maxTier: tier, current, taken: used, planned: new Set(hero.plan?.talents || []), onPick: pick }));
}

// Card pools per node, from the Android build's DeckPicker (Init / Init(school) / InitRare / InitEpic -> DeckVisual):
// every node offers 3 random cards drawn from the pool (PC 2023 build offered 5 for school nodes and 4 for rare ones).
export const SKILL_POOLS = {
  RandomSkillFromAllSchools: { tiers: ["1", "2"], offer: 3, pickSchool: true, label: "Pick one of your three school decks, then choose 1 of 3 random tier I–II cards from it." },
  RandomSkillFromSchool: { tiers: ["1", "2", "3"], offer: 3, label: "Choose 1 of 3 random cards (tiers I–III) from this school." },
  CommonSkill: { tiers: ["1"], offer: 3, label: "Choose 1 of 3 random tier I cards from this school." },
  RareSkill: { tiers: ["2"], offer: 3, label: "Choose 1 of 3 random tier II (silver) cards from this school." },
  EpicSkill: { tiers: ["3"], offer: 3, label: "Choose 1 of 3 random tier III (gold) cards from this school." },
};
const TIER_NAME = { 1: "Tier I · bronze", 2: "Tier II · silver", 3: "Tier III · gold" };

function skillPicker(hero, b, n, pick) {
  const t = b.t[n];
  const H = D.heroes[hero.id];
  const rule = SKILL_POOLS[t] || SKILL_POOLS.CommonSkill;
  const st = computeStats(hero);
  const best = Math.max(st.strMod, st.dexMod, st.intMod);
  const mods = { str: st.strMod, dex: st.dexMod, int: st.intMod, highest: st.strMod === best ? "Strength" : st.dexMod === best ? "Dexterity" : "Intelligence" };
  const current = b.c?.[n];
  let school = rule.pickSchool ? (current && D.cards[current] && H.schools.includes(D.cards[current].school) ? D.cards[current].school : H.schools[0]) : b.s[n];
  let drawn = null;
  const wrap = h("div", { class: "skill-picker" });
  const draw = () => {
    wrap.innerHTML = "";
    const byTier = rule.tiers.map(x => [x, (D.schools[school]?.tiers[x] || []).filter(c => D.cards[c])]);
    const pool = [...new Set(byTier.flatMap(([, l]) => l))];
    const cardBtn = c => h("button", { class: "card-opt" + (c === current ? " current" : "") + (drawn && drawn.includes(c) ? " drawn" : ""), onClick: () => pick(c) }, renderCard(c, { mods }));
    wrap.append(
      h("p", { class: "muted" }, rule.label, " Recording the card you took is optional; it shows in the hero summary."),
      rule.pickSchool ? h("div", { class: "deck-pick" }, H.schools.map(sc => {
        const n2 = rule.tiers.flatMap(x => D.schools[sc]?.tiers[x] || []).length;
        return h("button", { class: "deck-btn" + (sc === school ? " active" : ""), onClick: () => { school = sc; drawn = null; draw(); } },
          img(art.school(sc), "deck-ic"), h("div", {}, h("b", {}, D.schools[sc].name), h("span", { class: "muted small" }, `${n2} cards in deck`)));
      })) : h("div", { class: "deck-pick" }, h("div", { class: "deck-btn active static" }, img(art.school(school), "deck-ic"),
        h("div", {}, h("b", {}, D.schools[school]?.name || school), h("span", { class: "muted small" }, `${pool.length} cards in pool`)))),
      h("div", { class: "row" },
        h("button", { class: "btn gold", onClick: () => { drawn = [...pool].sort(() => Math.random() - 0.5).slice(0, rule.offer); draw(); } }, `Draw ${rule.offer} like the game`),
        drawn ? h("button", { class: "btn", onClick: () => { drawn = null; draw(); } }, "Show whole pool") : null,
        h("button", { class: "btn", onClick: () => pick(null) }, current ? "Clear choice" : "Skip / none"),
        h("span", { class: "muted small" }, `In game you are offered ${rule.offer} random cards out of these ${pool.length}.`)),
      ...(drawn ? [h("div", { class: "card-grid" }, drawn.map(cardBtn))] :
        byTier.filter(([, l]) => l.length).map(([x, l]) => h("div", { class: "tier-group t" + x },
          h("h4", {}, img(art.ui(`tier_${x}`), "ico"), `${TIER_NAME[x]} (${l.length})`),
          h("div", { class: "card-grid" }, l.map(cardBtn))))));
  };
  draw();
  return wrap;
}

function editNode(hero, bi, n) {
  const b = hero.grid.blocks[bi];
  if (b.t[n] === "StartNode") return;
  const blockNo = bi + 1;
  const types = bi === 0 ? ["TalentTier1", "IncreaseSkillRank", "HP", "Initiative", "AddStatPoint", "RandomSkillFromAllSchools"]
    : [...new Set([...specialPool(blockNo), ...FILLER])];
  let close;
  const schools = D.heroes[hero.id].schools;
  const body = h("div", { class: "edit-node" },
    h("div", { class: "edit-types" }, types.map(tp => h("button", { class: "btn" + (b.t[n] === tp ? " active" : ""), onClick: () => {
      b.t[n] = tp; if (b.c) delete b.c[n];
      b.s[n] = SCHOOL_NODES.has(tp) ? (b.s[n] || schools[0]) : null;
      close(); commit();
    } }, NODE_NAME[tp] || tp))),
    SCHOOL_NODES.has(b.t[n]) ? h("div", { class: "row" }, h("span", { class: "muted" }, "School:"), schools.map(sc => h("button", { class: "btn" + (b.s[n] === sc ? " active" : ""),
      onClick: () => { b.s[n] = sc; if (b.c) delete b.c[n]; close(); commit(); } }, img(art.school(sc), "ico"), D.schools[sc].name))) : null,
    h("p", { class: "muted small" }, bi === 0 ? "Starting block node types." : `Types that can appear on block #${blockNo}.`));
  close = openModal("Change node type", body);
}

function chooseBlock(hero) {
  const blockNo = hero.grid.blocks.length + 1;
  const trees = D.heroes[hero.id].schools;
  const offers = [0, 1, 2].map(i => rollBlock(hero.id, blockNo, i));
  let close;
  const body = h("div", { class: "offers" });
  const draw = () => {
    body.innerHTML = "";
    offers.forEach((o, i) => body.append(h("div", { class: "offer panel" },
      h("h4", {}, img(art.school(trees[i]), "ico"), D.schools[trees[i]].name),
      miniBlock(o),
      h("div", { class: "row" },
        h("button", { class: "btn", onClick: () => { offers[i] = rollBlock(hero.id, blockNo, i); draw(); } }, "Reroll"),
        h("button", { class: "btn gold", onClick: () => { UI.placing = { hero, offer: o }; close(); commit(); } }, "Choose")))));
  };
  draw();
  close = openModal(`Skill block #${blockNo}`, h("div", {}, h("p", { class: "muted" }, "Like in the game: three blocks are rolled, one per skill tree (its rare and epic skill nodes use that school). Reroll as often as you like, or pick one and edit it later to match your game."), body), { wide: true });
}

function miniBlock(o) {
  const box = h("div", { class: "mini-block" });
  o.t.forEach((t, n) => {
    const [x, y] = NODE_POS[n];
    const shape = SHAPE[t] || "circle";
    let icon = ICON[t]?.[0];
    if (TALENT_NODE_TIER[t]) icon = "icn_node_lockedtalent";
    if (t === "AddStatPoint" || t === "Add2StatPoints") icon = "icn_general_add";
    const el = h("div", { class: `mnode ${shape}`, style: { left: (x + 2.5) * 34 + "px", top: (y + 2.5) * 34 + "px" } },
      img(art.ui(shape === "diamond" ? "btn_node_talentlocked_normal" : `btn_node_${shape}_normal`), "gframe"),
      SCHOOL_NODES.has(t) ? img(art.school(o.s[n]), "gi") : icon ? img(art.ui(icon), "gi") : null,
      TALENT_NODE_TIER[t] ? img(art.ui(`tier_${TALENT_NODE_TIER[t]}`), "gtier") : null);
    bindTooltip(el, () => h("div", {}, h("b", {}, NODE_NAME[t] || t), SCHOOL_NODES.has(t) ? h("div", { class: "muted" }, D.schools[o.s[n]]?.name) : null));
    box.append(el);
  });
  return box;
}

function placeBlock(hero, spot) {
  const o = UI.placing.offer;
  hero.grid.blocks.push({ x: spot.x, y: spot.y, t: [...o.t], s: [...o.s], u: [], c: {} });
  UI.placing = null;
  commit();
}

function resetGrid(hero) {
  let close;
  close = openModal("Reset skill grid?", h("div", {},
    h("p", {}, "This removes every block and refunds all skill points. The starting block is rolled again."),
    h("div", { class: "row" }, h("button", { class: "btn danger", onClick: () => {
      hero.grid = { blocks: [makeStartBlock(hero.id, hero.spec)] }; close(); commit();
    } }, "Reset"), h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

// ---------------- sidebar ----------------
function gridSidebar(hero, st) {
  const talents = st.talents;
  return h("aside", { class: "grid-side panel" },
    h("h4", {}, "Talents"),
    talents.length ? talents.map(t => h("div", { class: "side-talent" + (t.active ? "" : " inactive") }, img(art.talent(t.id), "ico"),
      h("div", {}, h("b", {}, D.talents[t.id]?.name || t.id), h("span", { class: "muted small" }, t.from === "item" ? `from ${t.source}` : (t.active ? "" : "requirements not met"))))) :
      h("p", { class: "muted small" }, "Unlock a talent socket (diamond node) and choose a talent."),
    st.emptyTalentSockets.length ? h("p", { class: "muted small" }, `${st.emptyTalentSockets.length} empty talent socket(s)`) : null,
    h("h4", {}, "From the grid"),
    h("ul", { class: "side-list" },
      h("li", {}, `Masteries: ${st.mastery}`), h("li", {}, `Minimum deck size: ${st.minDeck}`),
      h("li", {}, `Synergy sockets: ${st.synergySockets}`), h("li", {}, `Refine points: ${st.refine}`)),
    st.skills.length ? h("div", {}, h("h4", {}, "Skills learned"), h("ul", { class: "side-list" }, st.skills.map(c => h("li", {}, D.cards[c]?.name || c)))) : null,
    nodeGuide(hero),
    hero.plan?.cards?.length ? h("div", {}, h("h4", {}, `★ Key cards${hero.plan.title ? ` (${hero.plan.title})` : ""}`),
      h("ul", { class: "side-list plan" }, hero.plan.cards.map(c => {
        const li = h("li", { class: st.skills.includes(c) ? "done" : "" }, D.cards[c]?.name || c, h("span", { class: "muted small" }, ` · ${D.schools[D.cards[c]?.school]?.name || "General"}`));
        bindTooltip(li, () => renderCard(c));
        return li;
      }))) : null);
}

/** Collapsible legend: every node type with its in-game icon and the game's own description. */
function nodeGuide(hero) {
  const school = D.heroes[hero.id].schools[0];
  const row = (iconSrc, frame, t, extra) => {
    const text = D.grid.nodeText?.[t]?.desc || "";
    return h("div", { class: "ng-row" },
      h("span", { class: "ng-icon" }, frame ? img(art.ui(frame), "ng-frame", "") : null, iconSrc ? img(iconSrc, "ng-ic", "") : null, extra ? h("span", { class: "groman" }, extra) : null),
      h("div", {}, h("b", {}, NODE_NAME[t] || t), text ? h("div", { class: "muted small" }, text.split("\n")[0]) : null));
  };
  const ui = n => art.ui(n);
  return h("details", { class: "node-guide", open: !hero.grid.blocks.some((b, i) => i > 0) },
    h("summary", {}, "Node guide"),
    h("ol", { class: "ng-howto small" },
      h("li", {}, "Click a glowing node next to an unlocked one to spend 1 skill point (you get 1 per level)."),
      h("li", {}, "Spending points earns new skill blocks (at 4, 8, 12, 17, 22 … points) — then press ", h("b", {}, "Add skill block"), "."),
      h("li", {}, "Hover any node for details; click an unlocked node to change its choice or refund it.")),
    row(ui(ICON.RandomSkillFromAllSchools[0]), "btn_node_octabig_normal", "RandomSkillFromAllSchools"),
    row(art.school(school), "btn_node_octamed_normal", "RandomSkillFromSchool"),
    row(art.school(school), "btn_node_octamed_normal", "RareSkill", "II"),
    row(art.school(school), "btn_node_octabig_normal", "EpicSkill", "III"),
    row(ui("icn_general_add"), "btn_node_circle_normal", "AddStatPoint"),
    row(ui("icn_general_add"), "btn_node_circle_normal", "Add2StatPoints", "2"),
    row(ui(ICON.HP[0]), "btn_node_circle_normal", "HP"),
    row(ui(ICON.Initiative[0]), "btn_node_circle_normal", "Initiative"),
    row(ui(ICON.AP[0]), "btn_node_circle_normal", "AP"),
    row(ui(ICON.IncreaseSkillRank[0]), "btn_node_circle_normal", "IncreaseSkillRank"),
    row(ui(ICON.MasteryPoint[0]), "btn_node_circle_normal", "MasteryPoint"),
    row(ui(ICON.CloneSkill[0]), "btn_node_circle_normal", "CloneSkill"),
    row(ui(ICON.ReducedMinimumDeckSize[0]), "btn_node_circle_normal", "ReducedMinimumDeckSize"),
    row(ui(ICON.AssimilateSkill[0]), "btn_node_circle_normal", "AssimilateSkill"),
    row(ui(ICON.RefineSkill[0]), "btn_node_circle_normal", "RefineSkill"),
    row(ui(ICON.SynergySocket[0]), "btn_node_circle_normal", "SynergySocket"),
    row(ui("icn_node_lockedtalent"), "btn_node_talentlocked_normal", "TalentTier1", "I"));
}
