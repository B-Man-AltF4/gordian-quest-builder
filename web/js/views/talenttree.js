// In-game style talent tree (TalentTreeView): Str / Dex / Int columns, rows by stat requirement, tier sections.
import { D, art, richText } from "../data.js";
import { h, img } from "../dom.js";
import { fmtMod } from "../stats.js";

const ROMAN = ["", "I", "II", "III"];
const COLS = [["str", "Strength", "icn_stat_str"], ["dex", "Dexterity", "icn_stat_dex"], ["int", "Intelligence", "icn_stat_int"]];

/**
 * opts: { st, maxTier (socket tier, or 3 for browsing), current, taken:Set, planned:Set, onPick(id) | null, onPlan(id) | null }
 */
const CODED = new Set(["CurioAttunement", "ProficiencyStaffs", "DualWieldMastery", "Vainglorious", "PhysicalConditioning", "CalculatedActions"]);

export function talentTree(opts) {
  const { st, maxTier = 3, current = null, taken = new Set(), planned = new Set(), onPick = null, onPlan = null } = opts;
  const detail = h("div", { class: "tt-detail" });
  const showDetail = id => {
    detail.innerHTML = "";
    const T = id && D.talents[id];
    if (!T) {
      detail.append(h("div", { class: "tt-detail-empty" }, onPick ? "Select a talent for this socket." : "Hover a talent to see what it does."));
      return;
    }
    const req = Object.entries(T.req || {}).map(([k, v]) => `${v} ${k.toUpperCase()}`).join(", ");
    detail.append(...[
      h("div", { class: "tt-detail-icon" }, img(art.ui("talent_frm_big"), "frm"), img(art.talent(id), "ic")),
      h("h3", {}, T.name),
      h("div", { class: "tt-detail-req" }, req ? `Requires ${req}` : "", T.tiers?.length ? ` · Tier ${ROMAN[Math.min(...T.tiers)]}` : ""),
      h("div", { class: "tt-detail-desc", html: richText(T.desc) }),
      !T.stats && !CODED.has(id) ? h("div", { class: "tt-detail-note" }, "Battle effect — shown as text, not counted in the stats.") : null,
      taken.has(id) || id === current ? h("div", { class: "tt-detail-on" }, id === current ? "In this socket" : "Socketed on the skill grid") : null,
      onPick && canPick(id) ? h("button", { class: "btn gold", onClick: () => onPick(id) }, current === id ? "Keep this talent" : "Insert talent") : null,
      onPick && !canPick(id) ? h("div", { class: "tt-detail-no" }, whyNot(id)) : null,
      onPlan ? h("button", { class: "btn" + (planned.has(id) ? " active" : ""), onClick: () => onPlan(id) }, planned.has(id) ? "★ Planned (click to remove)" : "☆ Add to plan") : null].filter(Boolean));
  };
  const meets = id => {
    const r = D.talents[id]?.req || {};
    return Object.entries(r).every(([k, v]) => (st?.[k] ?? 0) >= v);
  };
  const rowTier = new Map();
  D.talenttree.rows.forEach(r => Object.values(r.cols).flat().forEach(id => rowTier.set(id, r.tier)));
  const canPick = id => rowTier.get(id) <= maxTier && (!taken.has(id) || id === current) && meets(id);
  const whyNot = id => rowTier.get(id) > maxTier ? `This socket only accepts tier ${ROMAN[maxTier]} talents or lower.`
    : taken.has(id) && id !== current ? "Already socketed on this hero." : "Stat requirement not met.";

  let selected = current;
  const cells = [];
  const head = h("div", { class: "tt-row tt-head-row" }, h("div", { class: "tt-label head" }, "Stat Required"),
    COLS.map(([k, name, icon]) => h("div", { class: "tt-colhead" }, img(art.ui(icon), "ico big"), h("div", {}, name),
      st ? h("div", { class: "tt-colval" }, h("b", {}, st[k]), h("span", { class: "mod" }, ` (${fmtMod(st[k + "Mod"])})`)) : null)));
  const body = [head];
  let lastTier = 0;
  D.talenttree.rows.forEach(r => {
    if (r.tier !== lastTier) {
      body.push(h("div", { class: "tt-tier-sep" + (r.tier > maxTier ? " locked" : "") },
        img(art.ui(`tier_${r.tier}`), "tier-badge-img"), h("span", {}, `Tier ${r.tier}`)));
      lastTier = r.tier;
    }
    body.push(h("div", { class: "tt-row" + (r.tier > maxTier ? " locked" : "") }, h("div", { class: "tt-label" }, r.label),
      COLS.map(([k]) => h("div", { class: "tt-cell" }, (r.cols[k] || []).map(id => {
        const ok = meets(id);
        const el = h("button", {
          class: ["tnode", ok ? "" : "unmet", r.tier > maxTier ? "toohigh" : "", id === current ? "current" : "", taken.has(id) && id !== current ? "taken" : "",
            planned.has(id) ? "planned" : ""].join(" "),
          title: D.talents[id]?.name || id,
          onMouseenter: () => showDetail(id), onMouseleave: () => showDetail(selected),
          onClick: () => { selected = id; cells.forEach(c => c.classList.toggle("sel", c === el)); showDetail(id); },
        }, img(art.talent(id), "", D.talents[id]?.name));
        cells.push(el);
        const isOn = taken.has(id) || id === current;
        return h("span", { class: "tnode-frame" + (isOn ? " equipped" : ""), title: isOn ? `${D.talents[id]?.name || id} (socketed)` : null }, el);
      })))));
  });
  showDetail(selected);
  return h("div", { class: "talent-tree" }, h("div", { class: "tt-grid" }, body), h("div", { class: "tt-side" }, detail));
}
