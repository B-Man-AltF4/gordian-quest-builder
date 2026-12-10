// Loads the extracted game data (web/data/*.json) and provides lookup helpers.
export const D = {};

const FILES = ["heroes", "schools", "cards", "talents", "items", "affixes", "sockets", "grid", "keywords", "talenttree", "community", "mastery"];

export async function loadData() {
  const res = await Promise.all(FILES.map(f => fetch(`data/${f}.json`).then(r => {
    if (!r.ok) throw new Error(`data/${f}.json: ${r.status}`);
    return r.json();
  })));
  FILES.forEach((f, i) => (D[f] = res[i]));
  D.affixPools = D.affixes.pools;
  D.affixes = D.affixes.affixes;
  D.runes = D.sockets.runes;
  D.heroOrder = ["HeroSwordhand", "HeroCleric", "HeroRanger", "HeroScoundrel", "HeroSpellbinder",
    "HeroDruid", "HeroBard", "HeroWarlock", "HeroGolemancer", "HeroMonk"];
  return D;
}

// ---------- art ----------
const CREST = { HeroSwordhand: "swordhand", HeroCleric: "cleric", HeroRanger: "ranger", HeroScoundrel: "scoundrel",
  HeroSpellbinder: "spellbinder", HeroDruid: "druid", HeroBard: "bard", HeroWarlock: "warlock",
  HeroGolemancer: "golemancer", HeroMonk: "monk" };
export const art = {
  ui: n => `assets/ui/${n}.webp`,
  item: id => `assets/items/${D.items?.[id]?.art || D.runes?.[id]?.art || id}.webp`,
  talent: id => (D.talents?.[id]?.noArt ? "assets/ui/icn_node_unlockedtalent.webp" : `assets/talents/${id}.webp`),
  school: id => `assets/schools/${id}.webp`,
  status: id => `assets/status/${id}.webp`,
  hero: id => `assets/heroes/${id}.webp`,
  crest: id => `assets/ui/crest_hero_${CREST[id]}.webp`,
  card: id => `assets/cards/${D.cards?.[id]?.art || id}.webp`,
};

// ---------- naming ----------
export function specName(heroId, spec) {
  const h = D.heroes[heroId];
  if (!spec) return h.class;
  const sc = h.schools[spec - 1];
  return D.schools[sc]?.path || sc;
}

export const STAT_KEYS = ["str", "dex", "int"];
export const STAT_LABEL = { str: "Strength", dex: "Dexterity", int: "Intelligence" };
export const STAT_ICON = { str: "icn_stat_str", dex: "icn_stat_dex", int: "icn_stat_int" };

export const RARITY = ["Common", "Magic", "Rare", "Legendary"];

export const TYPE_LABEL = {
  LightArmor: "Light Armor", MediumArmor: "Medium Armor", HeavyArmor: "Heavy Armor", TwoHandedSword: "Two-Handed Sword",
  BluntWeapon: "Blunt Weapon", OffhandItem: "Off-hand", ArcaneFocus: "Arcane Focus", CombatGear: "Combat Gear",
  SpecialTools: "Special Tools",
};
export const typeLabel = t => TYPE_LABEL[t] || t;

// ---------- text formatting ----------
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export { esc };

/** Render game rich text: *Keyword* highlights, #D1# value placeholders, {0} values, <sprite>, newlines. */
export function richText(s, values = {}) {
  if (!s) return "";
  let t = esc(s);
  t = t.replace(/&lt;sprite name=&quot;?(\w+)&quot;?[^&]*&gt;/g, (_, n) => `<span class="sprite-word">${n}</span>`);   // also <sprite name="Chaos" tint=1>
  t = t.replace(/\^C\^/g, '<b class="val" title="Counted during the battle">N</b>');   // live battle counter (e.g. "Times played")
  t = t.replace(/&lt;\/?(color|size|b|i)[^&]*&gt;/g, "");
  t = t.replace(/#([A-Z]+\d)#/g, (_, k) => `<b class="val">${values[k] ?? k}</b>`);
  t = t.replace(/\{0\}/g, () => `<b class="val">${values["{0}"] ?? "X"}</b>`);
  t = t.replace(/\$(\w+)\$/g, (_, id) => `<span class="cardref">${esc(D.cards?.[id]?.name || id.replace(/([a-z])([A-Z])/g, "$1 $2"))}</span>`);
  t = t.replace(/\*([^*]+)\*/g, (_, w) => { const k = keywordKey(w); return `<span class="kw"${k ? ` data-kw="${k}"` : ""}>${w}</span>`; });
  return t.replace(/\r?\n/g, "<br>");
}

/** Keyword id for a word as it appears in card text ("Channelled Spell" -> "ChannelledSpell"). */
let KW_BY_NAME = null;
export function keywordKey(word) {
  if (!D.keywords) return null;
  KW_BY_NAME ||= Object.fromEntries(Object.entries(D.keywords).flatMap(([k, v]) => [[k.toLowerCase(), k], [(v.name || "").toLowerCase(), k], [(v.name || "").replace(/\s+/g, "").toLowerCase(), k]]));
  const w = String(word).replace(/<[^>]*>/g, "").trim().toLowerCase();
  return KW_BY_NAME[w] || KW_BY_NAME[w.replace(/\s+/g, "")] || KW_BY_NAME[w.replace(/s$/, "")] || null;
}
