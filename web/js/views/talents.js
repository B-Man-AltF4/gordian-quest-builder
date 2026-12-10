import { D, art, richText } from "../data.js";
import { h, img, openModal, bindTooltip } from "../dom.js";
import { S, heroAt, commit, go } from "../app.js";
import { TALENT_NODE_TIER } from "../model.js";
import { talentPicker } from "./grid.js";
import { talentTree } from "./talenttree.js";

const ROMAN = ["", "I", "II", "III"];

export function renderTalents(idx, st) {
  const hero = heroAt(idx);
  const sockets = [];
  hero.grid.blocks.forEach((b, bi) => b.t.forEach((t, n) => {
    if (TALENT_NODE_TIER[t]) sockets.push({ bi, n, tier: TALENT_NODE_TIER[t], on: b.u.includes(n), talent: b.c?.[n] });
  }));
  sockets.sort((a, b) => (b.on - a.on) || a.tier - b.tier);
  const active = new Map(st.talents.map(t => [t.id, t]));
  const taken = new Set(st.talents.filter(t => t.from === "grid").map(t => t.id));
  hero.plan = hero.plan || {};
  const planned = new Set(hero.plan.talents || []);

  const socketEl = s => {
    const T = s.talent && D.talents[s.talent];
    const el = h("button", { class: "tsock" + (s.on ? "" : " locked") + (T && !active.get(T.id)?.active ? " inactive" : ""),
      onClick: () => {
        if (!s.on) return go(`#/hero/${idx}/grid`);
        let close;
        const pick = v => { const b = hero.grid.blocks[s.bi]; b.c = b.c || {}; if (v) b.c[s.n] = v; else delete b.c[s.n]; close(); commit(); };
        close = openModal(`Tier ${ROMAN[s.tier]} talent socket`, talentPicker(hero, s.tier, s.talent, pick), { wide: true });
      } },
      img(art.ui(s.on ? (T ? "btn_node_talentunlocked_filled" : "btn_node_talenuntlocked_normal") : "btn_node_talentlocked_normal"), "tsock-frm"),
      img(T ? art.talent(T.id) : art.ui(s.on ? "icn_node_unlockedtalent" : "icn_node_lockedtalent"), "tsock-ic"),
      img(art.ui(`tier_${s.tier}`), "tsock-tier"));
    bindTooltip(el, () => h("div", {}, h("div", { class: "tt-head" }, T ? T.name : s.on ? "Empty talent socket" : "Locked talent socket"),
      h("div", { class: "muted center" }, `Tier ${ROMAN[s.tier]} socket`), T ? h("div", { class: "tt-body", html: richText(T.desc) }) : h("div", { class: "muted small center" }, s.on ? "Click to choose a talent" : "Unlock it on the skill grid")));
    return el;
  };
  const fromItems = st.talents.filter(t => t.from === "item");
  const camp = D.heroes[hero.id].campTalents.map(id => D.talents[id]).filter(Boolean);
  const togglePlan = id => {
    const p = new Set(hero.plan.talents || []);
    p.has(id) ? p.delete(id) : p.add(id);
    hero.plan.talents = [...p];
    commit();
  };
  return h("div", { class: "talents-view" },
    h("div", { class: "tv-top" },
      h("div", { class: "tv-sockets" }, h("h4", {}, "Talent sockets"),
        sockets.length ? h("div", { class: "tsock-row" }, sockets.map(socketEl)) : h("p", { class: "muted" }, "No talent sockets on the grid yet."),
        h("p", { class: "muted small" }, "Sockets come from diamond nodes on the skill grid. Click one to fill it. A tier II socket takes tier I–II talents.")),
      planned.size ? h("div", { class: "tv-plan" }, h("h4", {}, "★ Planned talents"), h("div", { class: "tsock-row" }, [...planned].map(id => {
        const el = h("div", { class: "plan-chip" + (taken.has(id) ? " done" : "") }, img(art.talent(id), "", ""), h("span", {}, D.talents[id]?.name || id));
        bindTooltip(el, () => h("div", {}, h("div", { class: "tt-head" }, D.talents[id]?.name), h("div", { class: "tt-body", html: richText(D.talents[id]?.desc) }),
          h("div", { class: "muted small center" }, taken.has(id) ? "Socketed ✓" : "Not socketed yet")));
        return el;
      }))) : null,
      fromItems.length ? h("div", { class: "tv-plan" }, h("h4", {}, "Granted by items"), fromItems.map(t => h("div", { class: "plan-chip done" }, img(art.talent(t.id), "", ""), h("span", {}, `${D.talents[t.id]?.name} · ${t.source}`)))) : null),
    talentTree({ st, maxTier: 3, taken, planned, onPlan: togglePlan }),
    h("div", { class: "tv-camp" }, h("h4", {}, "Camp talents"),
      h("div", { class: "camp-row" }, camp.map(t => h("div", { class: "side-talent" }, img(art.talent(t.id), "ico"), h("div", {}, h("b", {}, t.name), h("div", { class: "small muted", html: richText(t.desc) })))))));
}
