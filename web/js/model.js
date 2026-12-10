// Build state: party -> heroes -> skill grid + gear. Mirrors the game's rules (see REFERENCE.md §6, §9).
import { D } from "./data.js";

// ---------------- random ----------------
export function rng(seed = (Math.random() * 2 ** 32) >>> 0) {
  let a = seed >>> 0;
  const f = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return f;
}
function shuffle(arr, r) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------------- grid geometry ----------------
// Node local positions (x right, y down), block centre = node 6.
export const NODE_POS = [[0, -2], [-1, -1], [0, -1], [1, -1], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [0, 2]];
// Block (gx, gy): gy up is positive (game convention); centre in node units = (3gx, -3gy)
export const blockCenter = b => [3 * b.x, -3 * b.y];

const IN_LINKS = [[0, 2], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [5, 6], [5, 9], [6, 7], [6, 10], [7, 8], [7, 11], [9, 10], [10, 11], [10, 12]];
// cross links keyed by (newX-oldX, newY-oldY): [oldNode, newNode]
const CROSS = {
  "1,1": [[0, 4], [3, 9], [8, 12]],
  "1,-1": [[8, 0], [11, 1], [12, 4]],
  "-1,-1": [[4, 0], [9, 3], [12, 8]],
  "-1,1": [[0, 8], [1, 11], [4, 12]],
};

/** adjacency: Map key "b:n" -> Set of keys */
export function buildGraph(grid) {
  const adj = new Map();
  const add = (a, b) => {
    (adj.get(a) || adj.set(a, new Set()).get(a)).add(b);
    (adj.get(b) || adj.set(b, new Set()).get(b)).add(a);
  };
  grid.blocks.forEach((b, bi) => {
    for (let n = 0; n < 13; n++) adj.has(`${bi}:${n}`) || adj.set(`${bi}:${n}`, new Set());
    IN_LINKS.forEach(([p, q]) => add(`${bi}:${p}`, `${bi}:${q}`));
  });
  grid.blocks.forEach((nb, ni) => grid.blocks.forEach((ob, oi) => {
    if (oi >= ni) return;
    const k = `${nb.x - ob.x},${nb.y - ob.y}`;
    if (CROSS[k]) CROSS[k].forEach(([o, n]) => add(`${oi}:${o}`, `${ni}:${n}`));
  }));
  return adj;
}
export function crossLinks(grid) {
  const out = [];
  grid.blocks.forEach((nb, ni) => grid.blocks.forEach((ob, oi) => {
    if (oi === ni) return;
    const k = `${nb.x - ob.x},${nb.y - ob.y}`;
    if (CROSS[k] && oi < ni) CROSS[k].forEach(([o, n]) => out.push([oi, o, ni, n]));
  }));
  return out;
}
export const IN_BLOCK_LINKS = IN_LINKS;

// ---------------- node rules ----------------
export const FILLER = ["IncreaseSkillRank", "IncreaseSkillRank", "IncreaseSkillRank", "IncreaseSkillRank", "IncreaseSkillRank",
  "RandomSkillFromAllSchools", "RandomSkillFromAllSchools", "HP", "Initiative", "AddStatPoint", "AddStatPoint", "RareSkill"];
export const SCHOOL_NODES = new Set(["RareSkill", "EpicSkill", "CommonSkill", "RandomSkillFromSchool"]);
export const TALENT_NODE_TIER = { TalentTier1: 1, TalentTier2: 2, TalentTier3: 3 };

export function specialPool(n) {
  const p = D.grid.specialPools;
  return p[String(n)] || p["16+"];
}
export function blockThresholds() { return D.grid.blockThresholds; }
/** number of blocks (incl. starting block) earned after spending `spent` points */
export function blocksEarned(spent) {
  let n = 1;
  for (const t of D.grid.blockThresholds) if (spent >= t) n++;
  if (spent > 100) n += Math.floor((spent - 100) / 10);
  return n;
}
export function nextThreshold(spent) {
  for (const t of D.grid.blockThresholds) if (spent < t) return t;
  return spent < 110 ? 110 : (Math.floor(spent / 10) + 1) * 10;
}

/** Starting block (UnitSkillsData.CreateStartingBlock). */
export function makeStartBlock(heroId, spec, r = rng()) {
  const trees = D.heroes[heroId].schools;
  const edges = shuffle(["RandomSkillFromAllSchools", "HP", "Initiative", "RandomSkillFromAllSchools"], r);
  const dist = [[0, 0, 1, 2], [0, 0, 0, 0, 1, 1, 2, 2], [0, 0, 1, 1, 1, 1, 2, 2], [0, 0, 1, 1, 2, 2, 2, 2]][spec].map(i => trees[i]);
  shuffle(dist, r);
  const corners = ["TalentTier1", "IncreaseSkillRank", "IncreaseSkillRank", "HP"];
  const inner = ["AddStatPoint", "AddStatPoint", "HP", "Initiative"];
  const t = new Array(13), s = new Array(13).fill(null);
  let ci = 0, ei = 0, ii = 0, di = 0;
  for (let i = 0; i < 13; i++) {
    if (i === 6) t[i] = "StartNode";
    else if ([1, 3, 9, 11].includes(i)) { t[i] = edges[ei++]; s[i] = dist[di++]; }
    else if ([2, 5, 7, 10].includes(i)) t[i] = inner[ii++];
    else t[i] = corners[ci++];
  }
  return { x: 0, y: 0, t, s, u: [6], c: {} };
}

/** Rolled block offer (UnitSkillsData.RollSkillBlock + ForceSchoolOnRareAndEpicSkillNodes(tree)). */
export function rollBlock(heroId, blockNumber, treeIndex, r = rng()) {
  const trees = D.heroes[heroId].schools;
  const special = [...specialPool(blockNumber)];
  const filler = shuffle([...FILLER], r);
  const remove = special.length + filler.length - 13;
  for (let i = 0; i < remove; i++) if (special.length > 0) filler.splice(special.length - 1, 1);
  let list = special.concat(filler);
  while (list.length < 13) list.push("IncreaseSkillRank");
  list = shuffle(list.slice(0, 13), r);
  const dist = shuffle([0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2].map(i => trees[i]), r);
  let di = 0;
  const s = list.map(t => (t === "RareSkill" || t === "EpicSkill") ? trees[treeIndex]
    : SCHOOL_NODES.has(t) ? dist[di++] : null);
  return { t: list, s, tree: treeIndex };
}

// ---------------- hero / party ----------------
export const SLOTS = ["Headgear", "BodyArmor", "Gloves", "Boots", "MainHand", "Offhand", "Amulet", "Ring1", "Ring2", "Belt", "Talisman"];

export function newHero(heroId, spec = 0) {
  return { id: heroId, spec, level: 1, bonusSP: 0, grid: { blocks: [makeStartBlock(heroId, spec)] }, gear: {} };
}
export function newParty(name = "New Party") {
  return { v: 1, name, heroes: [null, null, null] };
}

export function spentPoints(hero) {
  return hero.grid.blocks.reduce((a, b) => a + b.u.filter(n => !(b === hero.grid.blocks[0] && n === 6)).length, 0);
}
export function totalPoints(hero) { return Math.max(0, hero.level - 1) + (hero.bonusSP || 0); }

/** Which locked nodes can be unlocked right now (adjacent to an unlocked node). */
export function unlockable(hero) {
  const g = hero.grid, adj = buildGraph(g);
  const unlocked = new Set();
  g.blocks.forEach((b, bi) => b.u.forEach(n => unlocked.add(`${bi}:${n}`)));
  const out = new Set();
  for (const k of unlocked) for (const nb of adj.get(k) || []) if (!unlocked.has(nb)) out.add(nb);
  return out;
}
/** Can this unlocked node be re-locked without disconnecting others from the start node? */
export function canRelock(hero, bi, n) {
  if (bi === 0 && n === 6) return false;
  const g = hero.grid, adj = buildGraph(g);
  const unlocked = new Set();
  g.blocks.forEach((b, i) => b.u.forEach(x => unlocked.add(`${i}:${x}`)));
  unlocked.delete(`${bi}:${n}`);
  const seen = new Set(["0:6"]), stack = ["0:6"];
  while (stack.length) {
    const k = stack.pop();
    for (const nb of adj.get(k) || []) if (unlocked.has(nb) && !seen.has(nb)) { seen.add(nb); stack.push(nb); }
  }
  return seen.size === unlocked.size;
}
/** Empty block positions diagonally adjacent to existing blocks. */
export function freeBlockSpots(hero) {
  const taken = new Set(hero.grid.blocks.map(b => `${b.x},${b.y}`));
  const out = new Map();
  for (const b of hero.grid.blocks) for (const [dx, dy] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
    const k = `${b.x + dx},${b.y + dy}`;
    if (!taken.has(k)) out.set(k, { x: b.x + dx, y: b.y + dy });
  }
  return [...out.values()];
}

// ---------------- gear ----------------
export function itemSocketRule(item) {
  const r = D.sockets.byType;
  if (item.isTwoHanded && item.type !== "Talisman") return r.TwoHanded;
  for (const [k, v] of Object.entries(r)) if (k.split("|").includes(item.type)) return v;
  return { min: 0, max: 0, minSkill: 0 };
}
export function newGearPiece(itemId) {
  const it = D.items[itemId];
  const rule = itemSocketRule(it);
  const colors = ["R", "G", "B"];
  const sockets = [];
  for (let i = 0; i < rule.max; i++) sockets.push(i < (rule.minSkill && it.rarity !== "Legendary" ? 1 : 0) ? { k: "AnySkill" } : { k: colors[i % 3] });
  const piece = { item: itemId, tier: 5, rarity: it.rarity === "Legendary" ? "Legendary" : "Common", mods: [], innate: [], sockets };
  piece.innate = (it.innateMods || []).map(m => null); // null = use max of range
  return piece;
}
export function modRange(modId, tier, override) {
  const a = D.affixes[modId];
  if (!a) return null;
  if (override && override.min != null) return { min: override.min, max: override.max ?? override.min };
  const t = Math.min(tier, a.maxTiers || 1);
  return a.tiers[String(t)] || a.tiers["1"] || null;
}
/** Affix slots allowed for a rarity: [{kind:'Prefix'|'Suffix'|'Any'}] */
export function affixSlots(piece) {
  if (piece.rarity === "Magic") return ["Any"];
  if (piece.rarity === "Rare") return ["Prefix", "Suffix"].concat(piece.augmented ? ["Prefix"] : []);
  return piece.augmented ? ["Prefix"] : [];
}

// ---------------- save / share ----------------
export async function encodeShare(party) {
  const bytes = new TextEncoder().encode(JSON.stringify(party));
  let out = bytes;
  if (typeof CompressionStream !== "undefined") {
    const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    out = new Uint8Array(await new Response(cs).arrayBuffer());
  }
  let s = "";
  out.forEach(b => (s += String.fromCharCode(b)));
  return (typeof CompressionStream !== "undefined" ? "z" : "j") + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function decodeShare(str) {
  const kind = str[0], b64 = str.slice(1).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  let bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  if (kind === "z") {
    const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    bytes = new Uint8Array(await new Response(ds).arrayBuffer());
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

const KEY = "gqb.builds.v1";
export const store = {
  list() { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } },
  saveAll(l) { try { localStorage.setItem(KEY, JSON.stringify(l)); return true; } catch { return false; } },
  upsert(party) {
    const l = store.list();
    party.saved = Date.now();
    if (!party.uid) party.uid = Math.random().toString(36).slice(2, 10);
    const i = l.findIndex(x => x.uid === party.uid);
    const copy = JSON.parse(JSON.stringify(party));
    if (i >= 0) l[i] = copy; else l.unshift(copy);
    return store.saveAll(l);
  },
  remove(uid) { store.saveAll(store.list().filter(x => x.uid !== uid)); },
  current() { try { return JSON.parse(localStorage.getItem(KEY + ".current") || "null"); } catch { return null; } },
  setCurrent(p) { try { localStorage.setItem(KEY + ".current", JSON.stringify(p)); } catch { /* ignore */ } },
};
