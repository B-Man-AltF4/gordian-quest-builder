// Read Gordian Quest save files in the browser (nothing is uploaded) and turn them into builder parties + progress tags.
// Save format: Newtonsoft JSON with $id/$ref references, enums as numbers, default values omitted.
//   Saves/<branch>/Profile000N.autosave  -> MRSaveEntity (renown, specializations, collection, acts completed)
//   Saves/<branch>/Campaign000N.autosave -> CampaignEntity (story campaign / adventure mode)
//   Saves/<branch>/Realm000N.autosave    -> CampaignEntity (realm mode)
import { D } from "./data.js";
import { newParty } from "./model.js";
import { gridContrib } from "./stats.js";
import { modByNumber, nativeMods, masteryOptions } from "./mastery.js";

export const MAX_FILE_BYTES = 40 * 1024 * 1024;   // real saves are ~1-5 MB; anything bigger is not a save
const FILE_RE = /^(Profile|Campaign|Realm)(\d{4})(?:\s*\(\d+\)|[ _-]copy)?\.autosave$/i;   // tolerate "Campaign0000 (1).autosave" from browser downloads
let E = null;

export async function loadEnums() {
  if (!E) E = await fetch("data/enums.json").then(r => r.json());
  return E;
}
const en = (name, v) => E[name]?.[String(v ?? 0)];

/** FileList/array -> { [slot]: { Profile?: File, Campaign?: File, Realm?: File } } */
export function groupSlots(files) {
  const slots = {};
  const ignored = [];
  for (const f of files) {
    const m = f.name.match(FILE_RE);
    if (!m) { ignored.push(f.name); continue; }
    const slot = +m[2];
    (slots[slot] ||= {})[m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()] = f;
  }
  return { slots, ignored };
}

async function readJson(file) {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is ${(file.size / 1048576).toFixed(1)} MB — too large to be a Gordian Quest save`);
  const text = await file.text();
  if (!/^\s*\{/.test(text)) throw new Error(`${file.name} is not a JSON save file`);
  let obj;
  try { obj = JSON.parse(text); } catch (e) { throw new Error(`${file.name} is corrupt or incomplete (${e.message})`); }
  return obj;
}

/** Index every "$id" so "$ref" can be followed. */
function indexRefs(root) {
  const ids = new Map();
  const stack = [root];
  while (stack.length) {
    const o = stack.pop();
    if (!o || typeof o !== "object") continue;
    if (o.$id) ids.set(o.$id, o);
    for (const v of Array.isArray(o) ? o : Object.values(o)) if (v && typeof v === "object") stack.push(v);
  }
  return o => (o && o.$ref ? ids.get(o.$ref) : o);
}

// ---------------- validation ----------------
function checkProfile(p) {
  const errs = [];
  if (typeof p.versionCode !== "number") errs.push("missing versionCode");
  if (!Array.isArray(p.heroRenown)) errs.push("missing heroRenown");
  if (p.Collections && typeof p.Collections !== "object") errs.push("bad Collections");
  return errs;
}
function checkCampaign(c) {
  const errs = [];
  if (!c.heroes || typeof c.heroes !== "object") errs.push("missing heroes");
  if (!Array.isArray(c.party)) errs.push("missing party");
  else if (!c.party.length || c.party.length > 4) errs.push("party has an unexpected size");
  const keys = Object.keys(c.heroes || {}).filter(k => k !== "$id");
  if (!keys.some(k => D.heroes[k])) errs.push("no known heroes");
  return errs;
}

// ---------------- conversion ----------------
const SLOT_MAP = { head: "Headgear", chest: "BodyArmor", arms: "Gloves", feet: "Boots", mainHand: "MainHand", offHand: "Offhand",
  neck: "Amulet", ring1: "Ring1", ring2: "Ring2", belt: "Belt", talisman: "Talisman" };
const STAT = ["str", "dex", "int"];
const COLOR = ["R", "G", "B", "W"];

function convertGrid(skills, deref) {
  const start = deref(skills.startBlock);
  const blocks = (skills.allBlocks || []).map(deref).filter(Boolean);
  if (start && !blocks.includes(start)) blocks.unshift(start);
  blocks.sort((a, b) => (a === start ? -1 : b === start ? 1 : 0));
  const sx = start?.gridX ?? 0, sy = start?.gridY ?? 0;
  return {
    blocks: blocks.map(b => {
      const t = new Array(13).fill("IncreaseSkillRank"), s = new Array(13).fill(null), u = [], c = {};
      for (const raw of b.nodes || []) {
        const nd = deref(raw);
        const i = nd.index ?? 0;
        if (i < 0 || i > 12) continue;
        t[i] = en("SkillNodeType", nd.nodeType) || "None";
        if (nd.sch) s[i] = en("CardSchool", nd.sch);
        if (nd.isUnlocked) u.push(i);
        if (nd.isUnlocked && /^TalentTier/.test(t[i]) && nd.socketedTalent) {
          const tid = en("TalentId", nd.socketedTalent);
          if (D.talents[tid]) c[i] = tid;
        }
        if (nd.isUnlocked && (t[i] === "AddStatPoint" || t[i] === "Add2StatPoints")) c[i] = STAT[nd.value ?? 0] || "str";
      }
      if (b === start) { t[6] = "StartNode"; if (!u.includes(6)) u.push(6); }
      return { x: (b.gridX ?? 0) - sx, y: (b.gridY ?? 0) - sy, t, s, u, c };
    }),
  };
}

function convertItem(raw, deref) {
  const it = deref(raw);
  if (!it) return null;
  const id = en("ItemId", it.id);
  const data = D.items[id];
  if (!data) return null;
  const piece = { item: id, tier: Math.max(1, Math.min(5, it.tier || 1)), rarity: en("ItemRarity", it.rarity) || "Common", mods: [], innate: [], sockets: [] };
  const innateLeft = (data.innateMods || []).map((m, i) => ({ mod: m.mod, i }));
  for (const mr of it.mods || []) {
    const m = deref(mr);
    const mid = en("ItemModId", m.id);
    if (!D.affixes[mid]) continue;
    const kind = en("PropertyType", m.type);
    if (kind === "Innate") {
      const k = innateLeft.findIndex(x => x.mod === mid);
      if (k >= 0) { piece.innate[innateLeft[k].i] = m.value ?? null; innateLeft.splice(k, 1); continue; }
    }
    if (kind === "Augment") piece.augmented = true;
    piece.mods.push({ id: mid, t: m.tier || piece.tier, v: m.value ?? null });
  }
  for (const sr of it.sockets || []) {
    const so = deref(sr);
    const st = en("SocketType", so.type);
    const sock = st === "Rune" ? { k: COLOR[so.color ?? 0] || "R" } : { k: st };
    const rune = so.insertedRune && deref(so.insertedRune);
    if (rune) { const rid = en("ItemId", rune.id); if (D.runes[rid]) sock.r = rid; }
    piece.sockets.push(sock);
  }
  return piece;
}

function convertHero(key, u, deref, spec) {
  const stats = deref(u.stats) || {};
  const level = Math.max(1, Math.min(100, stats.level || 1));
  const skills = deref(u.skills) || {};
  const grid = skills.startBlock ? convertGrid(skills, deref) : null;
  const hero = { id: key, spec: Math.max(0, Math.min(3, spec || 0)), level, bonusSP: 0, grid: grid || { blocks: [] }, gear: {} };
  {
    // baseStrength/Dexterity/Intelligence in the run file = specialization stats + grid stat nodes. The Profile only stores the
    // hero's *current* specialization (a Realm run keeps the one it started with), so the run's own stats win when they disagree.
    const g = gridContrib(hero);
    const hit = D.heroes[key].specializations.filter(sp => sp.stats.strength + g.str === stats.baseStrength
      && sp.stats.dexterity + g.dex === stats.baseDexterity && sp.stats.intelligence + g.int === stats.baseIntelligence);
    if (spec != null) { if (!hit.some(sp => sp.index === hero.spec) && hit.length === 1) hero.spec = hit[0].index; }
    else if (hit.length === 1) { hero.spec = hit[0].index; hero.specGuessed = "stats"; }
    else { hero.spec = hit[0]?.index ?? 0; hero.specGuessed = "unsure"; }
  }
  const spent = (grid?.blocks || []).reduce((a, b, i) => a + b.u.filter(n => !(i === 0 && n === 6)).length, 0);
  hero.bonusSP = Math.max(0, spent + (stats.skillPoints || 0) - (level - 1));
  const items = deref(u.items) || {};
  for (const [k, slot] of Object.entries(SLOT_MAP)) {
    const p = items[k] && convertItem(items[k], deref);
    if (p && D.items[p.item].slots.includes(slot)) hero.gear[slot] = p;
  }
  const cards = deref(u.cards) || {};
  // innateDeck holds every card the hero owns; disabledFromDeck = on the sideboard ("Edit deck" in the game)
  hero.deck = (cards.innateDeck || []).map(deref).filter(Boolean)
    .map(cd => {
      const id = en("CardId", cd.id);
      const e = { id, rank: cd.level || 1, mastered: !!cd.mastered, ...(cd.disabledFromDeck ? { off: true } : {}) };
      if (e.mastered && cd.masteryIndex) e.mi = cd.masteryIndex === 1 ? 1 : 0;   // which of the two offered upgrades
      // modifiers the card carries beyond its own and the mastery pick (e.g. from Refine or events)
      const chosen = e.mastered ? masteryOptions(id)[e.mi || 0] : null;
      const x = (cd.modifiers || []).map(modByNumber).filter(m => m && !nativeMods(id).includes(m) && m !== chosen);
      if (x.length) e.x = [...new Set(x)];
      return e;
    })
    .filter(cd => D.cards[cd.id]);
  const syn = deref(u.synergy) || {};
  hero.synergy = ["skill1", "skill2", "skill3"].map(k => deref(syn[k])).filter(Boolean).map(cd => en("CardId", cd.id)).filter(id => D.cards[id]);
  if (!hero.synergy.length) delete hero.synergy;
  // relics found during the run (artifacts): kept as editable "run bonuses" so totals match the game exactly
  const ART = { str: "strFromArtifacts", dex: "dexFromArtifacts", int: "intFromArtifacts", hp: "hpFromArtifacts", init: "initiativeFromArtifacts", sp: "maxSPFromArtifacts",
    physical: "physicalResistFromArtifacts", fire: "fireResistFromArtifacts", cold: "coldResistFromArtifacts", lightning: "lightningResistFromArtifacts", chaos: "chaosResistFromArtifacts" };
  const rb = {};
  for (const [k, f] of Object.entries(ART)) if (stats[f]) rb[k] = +stats[f];
  if (Object.keys(rb).length) hero.runBonus = rb;
  hero.fromSave = { xp: stats.xp || 0, synergyRank: deref(u.synergy)?.rank || 1, damage: deref(u.runStatistics)?.totalDamageDealt || 0 };
  return hero;
}

// ---------------- progress ----------------
const CAMPAIGN = {
  TroubleInWestmire: { act: 1, title: "Act I · Trouble in Westmire" }, TheLoneAndLevelSands: { act: 2, title: "Act II · The Lone and Level Sands" },
  IntoTheMawOfMadness: { act: 3, title: "Act III · Into the Maw of Madness" }, AKingdomAdrift: { act: 4, title: "Act IV · A Kingdom Adrift" },
  AdventureMode: { act: 0, title: "Adventure Mode" }, RealmMode: { act: 0, title: "Realm Mode" },
};
const REALM_VARIANT = { QuickRun: "Quick Run", EndlessRun: "Endless Run", DailyChallenge: "Daily Challenge" };

function sessionInfo(c, kind) {
  const id = en("CampaignId", c.id);
  const base = CAMPAIGN[id] || { act: 0, title: id || kind };
  const rs = c.runStats || {};
  const info = { kind, campaign: id, title: base.title, act: base.act, difficulty: en("Difficulty", c.difficulty) || "Easy",
    gameMode: en("GameMode", c.gameMode) || "Classic", hardcore: !!c.isHardcoreMode,
    hours: Math.round((rs.timeSpent || 0) / 360) / 10, battles: rs.numBattlesFought || c.battlesFought || 0, quests: c.questsCompleted || 0 };
  if (id === "RealmMode" || kind === "Realm") {
    info.realm = { variant: REALM_VARIANT[en("RealmModeVariant", c.realmModeVariant)] || "Endless Run", nightmare: !!c.realmModeNightmare, solo: !!c.realmModeSolo };
  }
  return info;
}

function profileProgress(p) {
  const ms = new Set((p.heroRenown || []).flatMap(r => r.milestoneIds || []));
  const acts = [1, 2, 3, 4].filter(n => p[`didCompleteAct${n}`] || ms.has(99 + n));
  const codex = new Set(Object.values(D.schools).flatMap(s => Object.values(s.codex).flat()));
  const found = new Set((p.Collections?.foundCards || []).map(v => en("CardId", v)));
  const cardsFound = [...codex].filter(c => found.has(c)).length;
  const items = new Set((p.Collections?.foundItems || []).map(v => en("ItemId", v)));
  const itemTotal = Object.keys(D.items).length;
  const itemsFound = Object.keys(D.items).filter(i => items.has(i)).length;
  const heroes = D.heroOrder.filter(h => (p.heroRenown || []).some(r => en("UnitId", r.unitId) === h && (r.milestoneIds || []).length));
  // estimated completion: acts 50%, cards discovered 25%, items discovered 25% (Steam achievements are not in save files)
  const completion = Math.round(100 * (0.5 * acts.length / 4 + 0.25 * cardsFound / Math.max(1, codex.size) + 0.25 * itemsFound / Math.max(1, itemTotal)));
  return { actsCleared: acts, renown: p.renown || 0, cardsFound, cardsTotal: codex.size, itemsFound, itemsTotal: itemTotal,
    heroesPlayed: heroes.length, completion, version: p.versionCode, lastPlayed: p.lastPlayedTimestamp };
}

/** Parse one slot: returns { slot, profile?, sessions: [{kind, info, heroes, party}], errors } */
export async function parseSlot(slot, files) {
  await loadEnums();
  const out = { slot, errors: [], warnings: [], sessions: [] };
  let profile = null;
  if (files.Profile) {
    try {
      const p = await readJson(files.Profile);
      const errs = checkProfile(p);
      if (errs.length) out.errors.push(`Profile: ${errs.join(", ")}`); else profile = p;
    } catch (e) { out.errors.push(e.message); }
  } else out.warnings.push("No Profile file — specializations and overall progress are unknown.");
  out.progress = profile ? profileProgress(profile) : null;
  const specOf = {};
  (profile?.heroRenown || []).forEach(r => { specOf[en("UnitId", r.unitId)] = r.specializationIndex || 0; });
  for (const kind of ["Campaign", "Realm"]) {
    if (!files[kind]) continue;
    try {
      const c = await readJson(files[kind]);
      const errs = checkCampaign(c);
      if (errs.length) { out.errors.push(`${kind}: ${errs.join(", ")}`); continue; }
      const deref = indexRefs(c);
      const heroes = {};
      for (const [k, u] of Object.entries(c.heroes)) {
        if (k === "$id" || !D.heroes[k]) continue;
        const uu = deref(u);
        if (uu?.stats) heroes[k] = convertHero(k, uu, deref, specOf[k]);
      }
      const party = c.party.map(v => en("UnitId", v)).filter(k => heroes[k]);
      out.sessions.push({ kind, info: sessionInfo(c, kind), heroes, party });
    } catch (e) { out.errors.push(e.message); }
  }
  if (!out.sessions.length && !out.errors.length) out.errors.push("This slot has no Campaign or Realm file.");
  return out;
}

/** Party (max 3 heroes) + progress tags for the builder / community. */
/** Heroes worth importing: recruited/levelled ones (level-1 heroes with an empty deck were never played). */
export const playedHeroes = session => Object.values(session.heroes).filter(x => x.level > 1 || x.deck.length || session.party.includes(x.id));

export function partyFromSession(parsed, session, heroIds, withBench = false) {
  const ids = (heroIds || session.party).slice(0, 3);
  const p = newParty(`${session.info.title} · slot ${parsed.slot + 1}`);
  // every hero keeps a frozen "as played" copy, so edits show up as an improved version (see compare.js)
  const withSnapshot = x => { const c = JSON.parse(JSON.stringify(x)); c.asPlayed = JSON.parse(JSON.stringify(x)); return c; };
  ids.forEach((id, i) => { p.heroes[i] = withSnapshot(session.heroes[id]); });
  if (withBench) {
    const rest = playedHeroes(session).filter(x => !ids.includes(x.id)).sort((a, b) => b.level - a.level).slice(0, 7);
    if (rest.length) p.bench = rest.map(withSnapshot);
  }
  p.source = { type: "save", progress: progressTags(parsed, session) };
  return p;
}

export function progressTags(parsed, session) {
  const i = session.info, pr = parsed.progress;
  const modes = [];
  if (i.realm) {
    modes.push(`Realm: ${i.realm.variant}`);
    if (i.realm.nightmare) modes.push("Realm: Nightmare");
    if (i.realm.solo) modes.push("Realm: Solo");
  } else modes.push(i.campaign === "AdventureMode" ? "Adventure Mode" : "Campaign");
  return {
    modes, difficulty: [i.difficulty], progress: {
      where: i.title, act: i.act, hardcore: i.hardcore, hours: i.hours, battles: i.battles,
      actsCleared: pr?.actsCleared || [], completion: pr?.completion ?? null, renown: pr?.renown ?? null,
      cards: pr ? `${pr.cardsFound}/${pr.cardsTotal}` : null, items: pr ? `${pr.itemsFound}/${pr.itemsTotal}` : null,
    },
  };
}
