import { D, art, specName, esc } from "../data.js";
import { h, img, openModal, toast, menuButton } from "../dom.js";
import { S, commit, go, BENCH_MAX, NOTE_MAX, undo, saveBuild } from "../app.js";
import { improvedCount } from "../compare.js";
import { swapIntoTeam } from "./hero.js";
import { newHero, makeStartBlock, spentPoints, totalPoints } from "../model.js";
import { computeStats, fmtMod, activeDeck } from "../stats.js";

export function statLine(s, compact = false) {
  return h("div", { class: "statline" + (compact ? " compact" : "") },
    ["str", "dex", "int"].map(k => h("span", { class: "stat " + k },
      img(art.ui(`icn_stat_${k}`), "ico"), h("b", {}, s[k]), h("i", {}, `(${fmtMod(s[k + "Mod"])})`))));
}

export function renderParty() {
  const p = S.party;
  const team = p.heroes.filter(Boolean).length, bench = (p.bench || []).length;
  const name = h("input", { id: "party-name", class: "party-name", value: p.name, maxlength: 80, placeholder: "Name your party",
    onInput: e => { p.name = e.target.value || "Party"; commit({ rerender: false }); } });
  const meta = [`${team} of 3 heroes`, bench ? `${bench} on the bench` : null].filter(Boolean).join(" · ");
  return h("section", { class: "party-screen" },
    h("div", { class: "party-head panel" },
      h("div", { class: "ph-row" },
        h("button", { class: "btn", "data-act": "undo", onClick: undo }, "↶ Undo"),
        h("div", { class: "ph-name" }, h("label", { for: "party-name" }, "Party name"), name),
        h("button", { class: "btn", "data-act": "save", onClick: saveBuild }, "Save"),
        h("span", { "data-status": "save", class: "save-status" })),
      h("div", { class: "ph-meta muted small" }, meta,
        p.publishedId ? h("span", { class: "linked-chip", title: "Save also updates this post" }, "🔗 Linked to your community post") : null,
        h("span", { class: "ph-hint" }, " Click a hero's tabs to edit gear, skill grid, talents, deck and notes."))),
    !team && !bench ? gettingStarted() : null,
    h("div", { class: "party-slots" }, [0, 1, 2].map(i => partySlot(i))),
    teamNote(),
    benchSection());
}

/** First visit / empty party: the three ways to start. */
function gettingStarted() {
  const card = (icon, title, text, action, label, primary) => h("div", { class: "gs-card" + (primary ? " primary" : "") },
    h("div", { class: "gs-icon" }, img(art.ui(icon), "", "")), h("h3", {}, title), h("p", { class: "muted" }, text),
    h("button", { class: "btn" + (primary ? " gold" : ""), onClick: action }, label));
  return h("div", { class: "getting-started panel" },
    h("h2", {}, "Get started"),
    h("p", { class: "muted" }, "Plan a party of three heroes: skill grids, talents, gear, runes and decks — with the game's real numbers."),
    h("div", { class: "gs-grid" },
      card("icn_items", "Import your game save", "Fastest: brings in every hero exactly as you play them — read in your browser, never uploaded.", () => go("#/saves"), "Import save", true),
      card("icn_hero_party", "Build from scratch", "Recruit heroes into the three slots below, then unlock their skill grid like in the game.", () => pickHero(0), "Recruit a hero"),
      card("icn_hero_synergy_active", "Start from a community build", "Open a party other players shared and adapt it.", () => go("#/community"), "Browse builds")));
}
function teamNote() {
  if (!S.party.heroes.some(Boolean)) return null;
  const ta = h("textarea", { class: "note-box", rows: 5, maxlength: NOTE_MAX,
    placeholder: "How is the team meant to work together? Who tanks, who sets up, who finishes; key synergies (e.g. Vulnerable before the big hit), turn order, what to do when a plan fails…",
    onInput: e => { S.party.teamNote = e.target.value; commit({ rerender: false }); } });
  ta.value = S.party.teamNote || "";
  return h("div", { class: "team-note panel" }, h("h3", {}, "Team plan"),
    h("p", { class: "muted small" }, "How the team works together. Each hero's own pilot notes are on their Notes tab."), ta);
}

function benchSection() {
  const bench = S.party.bench || [];
  if (!bench.length) return null;
  return h("div", { class: "bench panel" },
    h("div", { class: "bench-head" }, h("h3", {}, `Bench (${bench.length})`),
      h("span", { class: "muted small" }, "Your other heroes. Open one to look at or edit their build, or swap them into the team. Share links and community posts include only the team; Export and Save keep the bench."),
      h("button", { class: "btn danger small", onClick: () => { delete S.party.bench; commit(); toast("Bench cleared"); } }, "Clear bench")),
    h("div", { class: "bench-list" }, bench.map((x, j) => {
      const st = computeStats(x);
      const i = j + 3;
      return h("div", { class: "bench-hero" },
        h("a", { class: "portrait", href: `#/hero/${i}/gear` }, img(art.hero(x.id), "", D.heroes[x.id].name)),
        h("div", { class: "bench-info" },
          h("a", { href: `#/hero/${i}/gear` }, h("b", {}, D.heroes[x.id].name)),
          h("div", { class: "muted small" }, `${specName(x.id, x.spec)} · Lv ${x.level}`),
          statLine(st, true),
          h("div", { class: "small" }, `HP ${st.hp} · AP ${st.ap} · Init ${st.init}`)),
        h("div", { class: "bench-actions" },
          h("button", { class: "btn small gold", onClick: () => go(`#/hero/${i}/gear`) }, "Open"),
          h("button", { class: "btn small", onClick: () => go(`#/hero/${i}/notes`) }, x.notes ? "Notes ✎" : "Notes"),
          h("button", { class: "btn small", onClick: () => swapIntoTeam(i, "#/party") }, "To team"),
          h("button", { class: "btn small danger", title: "Remove from the bench", onClick: () => { S.party.bench.splice(j, 1); if (!S.party.bench.length) delete S.party.bench; commit(); } }, "✕")));
    })));
}

function toBench(i) {
  const x = S.party.heroes[i];
  S.party.bench = S.party.bench || [];
  if (S.party.bench.length >= BENCH_MAX) return toast(`The bench holds ${BENCH_MAX} heroes`);
  S.party.bench.push(x); S.party.heroes[i] = null; commit();
}

function partySlot(i) {
  const hero = S.party.heroes[i];
  if (!hero) {
    const bench = S.party.bench || [];
    return h("button", { class: "party-slot empty panel", onClick: () => pickHero(i), "aria-label": `Recruit a hero into slot ${i + 1}` },
      h("div", { class: "recruit" }, h("span", { class: "plus" }, "+"), h("span", {}, "Recruit hero"),
        h("span", { class: "muted small" }, bench.length ? `or bring one of your ${bench.length} bench heroes` : `Slot ${i + 1} of 3`)));
  }
  const H = D.heroes[hero.id];
  const st = computeStats(hero);
  const spent = spentPoints(hero), total = totalPoints(hero);
  const spec = specName(hero.id, hero.spec);
  const specSel = h("div", { class: "spec-list" }, H.specializations.map((sp, si) =>
    h("button", { class: "spec" + (hero.spec === si ? " active" : ""), "aria-pressed": hero.spec === si ? "true" : "false",
      title: `${specName(hero.id, si)} — ${sp.focus ? `focus: ${D.schools[sp.focus].name}` : "balanced"}. Starting Str ${sp.stats.strength} · Dex ${sp.stats.dexterity} · Int ${sp.stats.intelligence}`,
      onClick: () => changeSpec(hero, si) },
      h("b", {}, specName(hero.id, si)),
      h("span", { class: "spec-stats", "aria-hidden": "true" }, ["strength", "dexterity", "intelligence"].map((k, ki) =>
        h("span", { class: ["str", "dex", "int"][ki] }, sp.stats[k]))))));
  const lvl = h("input", { type: "number", min: 1, max: 100, value: hero.level, class: "num", "aria-label": "Level",
    onChange: e => { hero.level = clamp(+e.target.value || 1, 1, 100); commit(); } });
  const lvlRange = h("input", { type: "range", min: 1, max: 100, value: hero.level, "aria-label": "Level",
    onInput: e => { lvl.value = e.target.value; }, onChange: e => { hero.level = +e.target.value; commit(); } });
  const tabs = [["gear", "Equipment", "icn_hero_equipment_active"], ["grid", "Skill Grid", "icn_hero_skills_active"], ["talents", "Talents", "icn_node_talent_activated"],
    ["deck", `Deck (${activeDeck(hero).length})`, "icn_skills"], ["notes", hero.notes ? "Notes ✎" : "Notes", "icn_general_crown"]];
  const pts = total - spent;
  return h("article", { class: "party-slot panel" },
    h("div", { class: "pc-head" },
      h("a", { class: "portrait big", href: `#/hero/${i}/gear`, title: `Open ${H.name}` }, img(art.hero(hero.id), "", H.name)),
      h("div", { class: "slot-id" },
        h("div", { class: "crest-name" }, img(art.crest(hero.id), "crest"),
          h("div", {}, h("h3", {}, H.name),
            h("span", { class: "muted" }, spec === H.class ? H.class : `${spec} · ${H.class}`),
            improvedCount(hero) ? h("a", { class: "improved-chip", href: `#/hero/${i}/notes` }, `Improved · ${improvedCount(hero)}`) : null)),
        statLine(st),
        h("div", { class: "mini-derived" },
          derived("icn_hp", "HP", st.hp), derived("icn_ap", "AP", st.ap), derived("icn_sp", "SP", st.sp.toFixed(2)), derived("icn_initiative", "Init", st.init))),
      menuButton("⋯", [
        { icon: "⇩", label: "Move to the bench", hint: "Keep the build, free this slot", onClick: () => toBench(i) },
        { icon: "✕", label: "Remove from party", hint: "Undo can bring it back", onClick: () => { S.party.heroes[i] = null; commit(); toast(`${H.name} removed — Undo to bring back`); } },
      ], { cls: "btn pc-menu", title: "More actions" })),
    h("div", { class: "field" }, h("label", {}, "Specialization"), specSel),
    h("div", { class: "field level-row" }, h("label", {}, "Level"), lvlRange, lvl,
      h("span", { class: "pts" + (pts > 0 ? " left" : "") }, pts > 0 ? `${pts} skill point${pts > 1 ? "s" : ""} to spend` : `${spent} / ${total} skill points spent`)),
    h("nav", { class: "pc-nav", "aria-label": `${H.name} pages` }, tabs.map(([k, label, icon]) =>
      h("a", { class: "pc-tab", href: `#/hero/${i}/${k}` }, img(art.ui(icon), "ico", ""), h("span", {}, label)))));
}

const derived = (icon, label, v) => h("span", { class: "derived" }, img(art.ui(icon), "ico"), h("span", { class: "muted" }, label), h("b", {}, v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function changeSpec(hero, si) {
  if (hero.spec === si) return;
  const used = hero.grid.blocks.length > 1 || hero.grid.blocks[0].u.length > 1;
  hero.spec = si;
  // the starting block's school distribution depends on the specialization
  if (!used) hero.grid.blocks[0] = makeStartBlock(hero.id, si);
  commit();
}

function pickHero(i) {
  const taken = new Set(S.party.heroes.filter(Boolean).map(x => x.id));
  const benchIdx = id => (S.party.bench || []).findIndex(x => x.id === id);
  let close;
  const grid = h("div", { class: "hero-pick" }, D.heroOrder.map(id => {
    const H = D.heroes[id];
    const dis = taken.has(id);
    const bj = benchIdx(id);
    return h("button", { class: "hero-card panel" + (dis ? " disabled" : "") + (bj >= 0 ? " on-bench" : ""), disabled: dis,
      onClick: () => {
        if (bj >= 0) { S.party.heroes[i] = S.party.bench.splice(bj, 1)[0]; if (!S.party.bench.length) delete S.party.bench; }
        else S.party.heroes[i] = newHero(id, 0);
        close(); commit();
      } },
      h("div", { class: "portrait" }, img(art.hero(id), "", H.name)),
      h("div", { class: "hero-card-text" },
        h("div", { class: "crest-name" }, img(art.crest(id), "crest"), h("div", {}, h("h3", {}, H.name), h("span", { class: "muted" }, H.class),
          bj >= 0 ? h("span", { class: "tag cx easy" }, `On bench · Lv ${S.party.bench[bj].level} — brings their build`) : null)),
        h("div", { class: "schools" }, H.schools.map(sc => h("span", { class: "school-chip" }, img(art.school(sc), "ico"), D.schools[sc].name))),
        h("p", { class: "desc", html: esc(H.desc || "").slice(0, 220) + "…" }),
        h("div", { class: "hero-base muted" }, `HP ${H.base.baseHp} · Initiative ${H.base.baseInitiative} · ${H.row} row`)));
  }));
  close = openModal("Recruit a hero", grid, { wide: true });
}
