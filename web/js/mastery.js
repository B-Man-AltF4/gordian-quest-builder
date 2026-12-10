// Card modifiers and mastery (data from tools/extract_mastery.py, computed by the game's own code).
// A deck entry is { id, rank, mastered, mi?: 0|1 (which of the two offered upgrades), x?: [extra modifiers] }.
import { D } from "./data.js";

/** The two upgrades the game offers when this card is mastered (in the game's order). */
export const masteryOptions = id => D.mastery?.cards?.[id]?.o || [];
/** Modifiers the card has by itself (e.g. Noxious Bomb is Potent). */
export const nativeMods = id => D.mastery?.cards?.[id]?.n || [];
export const modInfo = mid => D.mastery?.mods?.[mid] || { title: mid.replace(/(?<=[a-z])(?=[A-Z])/g, " ") };
let byNum = null;
export const modByNumber = n => { byNum ||= Object.fromEntries(Object.entries(D.mastery?.mods || {}).map(([k, v]) => [v.id, k])); return byNum[n]; };

/** The upgrade picked for a mastered deck entry (null if not mastered). */
export function chosenMastery(entry) {
  if (!entry?.mastered) return null;
  const o = masteryOptions(entry.id);
  return o[entry.mi || 0] || o[0] || null;
}
/** Modifier lines to print on a card: built-in, extra (refine/events), and the mastery pick. */
export function cardModifiers(entry) {
  const native = nativeMods(entry.id);
  const m = chosenMastery(entry);
  const extra = (entry.x || []).filter(k => !native.includes(k) && k !== m);
  return { native, extra, mastery: m };
}
