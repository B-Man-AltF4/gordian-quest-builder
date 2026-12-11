// Publish options shared by the Community and Import-save dialogs: who can see the build, and which bench heroes go with it.
import { D, art, specName } from "../data.js";
import { h, img } from "../dom.js";
import { VISIBILITY } from "../community-backend.js";

/** Three cards: Public / Link only / Private. -> { el, value() } */
export function visibilityPicker(initial = "public") {
  let value = VISIBILITY[initial] ? initial : "public";
  const opts = Object.entries(VISIBILITY).map(([k, v]) => {
    const input = h("input", { type: "radio", name: "gqb-vis", value: k, checked: k === value, onChange: () => { value = k; } });
    return h("label", { class: "vis-opt" }, input, h("span", { class: "vis-icon", "aria-hidden": "true" }, v.icon),
      h("span", {}, h("b", {}, v.label), h("span", { class: "muted small" }, v.hint)));
  });
  return { el: h("div", { class: "vis-picker", role: "radiogroup", "aria-label": "Who can see it" }, opts), value: () => value };
}

/** One checkbox per bench hero (all ticked unless `chosen` lists the published ones). -> { el, value() } (array of hero ids) */
export function benchPicker(bench, chosen = null) {
  const on = new Set(Array.isArray(chosen) ? chosen : chosen === false ? [] : bench.map(x => x.id));
  const boxes = bench.map(x => {
    const box = h("input", { type: "checkbox", checked: on.has(x.id), onChange: e => { e.target.checked ? on.add(x.id) : on.delete(x.id); count(); } });
    return h("label", { class: "bench-pick", title: `${D.heroes[x.id]?.name} · ${specName(x.id, x.spec)} · Lv ${x.level}` },
      box, img(art.hero(x.id), "", ""), h("span", {}, D.heroes[x.id]?.name || x.id, h("span", { class: "muted small" }, ` Lv ${x.level}`)));
  });
  const status = h("span", { class: "muted small" });
  const count = () => { status.textContent = on.size ? `${on.size} of ${bench.length} will be published; the rest stay private.` : "None — only the team of three is published."; };
  count();
  const all = v => () => { boxes.forEach(l => (l.querySelector("input").checked = v)); bench.forEach(x => (v ? on.add(x.id) : on.delete(x.id))); count(); };
  const el = h("div", { class: "bench-picker" },
    h("div", { class: "row" }, h("b", { class: "small" }, `Other heroes (bench, ${bench.length})`),
      h("button", { type: "button", class: "dc-link", onClick: all(true) }, "All"), h("button", { type: "button", class: "dc-link", onClick: all(false) }, "None")),
    h("div", { class: "bench-pick-grid" }, boxes), status);
  return { el, value: () => bench.map(x => x.id).filter(id => on.has(id)) };
}
