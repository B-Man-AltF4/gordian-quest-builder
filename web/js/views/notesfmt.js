// Plain-text notes -> safe DOM: paragraphs, "- " bullet lines, card/talent names left as text. Never injects HTML.
import { h } from "../dom.js";

export function richNote(text, { max = 0 } = {}) {
  let t = String(text || "");
  const cut = max && t.length > max;
  if (cut) t = t.slice(0, max).replace(/\s+\S*$/, "") + "…";
  const out = [];
  let list = null;
  for (const line of t.split("\n")) {
    const m = line.match(/^\s*[-*•]\s+(.*)$/);
    if (m) { (list ||= h("ul", { class: "note-list" })).append(h("li", {}, m[1])); continue; }
    if (list) { out.push(list); list = null; }
    if (line.trim()) out.push(h("p", {}, line));
  }
  if (list) out.push(list);
  return h("div", { class: "note-text" }, out);
}
