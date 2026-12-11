// Community builds: player-published parties (mostly imported from real game saves), with up/down votes.
// Curated guide builds/teams show up only if web/data/community.json has any (tools/build_community.py --with-curated).
import { D, art, specName, richText } from "../data.js";
import { h, img, bindTooltip, openModal, toast } from "../dom.js";
import { S, commit, go, validParty, sanitizeParty, packParty, reportBug } from "../app.js";
import { newHero, newGearPiece, newParty } from "../model.js";
import { renderCard } from "../cards.js";
import * as API from "../community-backend.js";
import { progressChips } from "./saves.js";
import { compareWith } from "./compare.js";
import { diffView } from "./notes.js";
import { richNote } from "./notesfmt.js";
import { improvedCount } from "../compare.js";
import { visibilityPicker, benchPicker } from "./publishopts.js";

const UI = { tab: "teams", hero: "all", sort: "top", complexity: "all", mode: "all", votes: null, player: null, loading: false, error: null,
  q: "", progress: "all", diff: "all", minDone: 0, counts: {}, openComments: {}, mineOnly: false, single: null };

const COMPLEXITY_CLASS = { Beginner: "easy", Intermediate: "mid", Advanced: "hard" };
function tagChips(tags) {
  if (!tags || (!tags.complexity && !(tags.modes || []).length)) return null;
  return h("div", { class: "tag-row" },
    tags.complexity ? h("span", { class: "tag cx " + (COMPLEXITY_CLASS[tags.complexity] || "") }, tags.complexity) : null,
    (tags.modes || []).map(m => h("span", { class: "tag mode" }, m)),
    (tags.difficulty || []).map(d => h("span", { class: "tag diff" }, d)),
    tags.estimated ? h("span", { class: "tag est", title: "The source did not state these; they are the curator's estimate." }, "estimated") : null);
}
/** Free-text + progress filters for player builds. */
const searchIndex = new Map();
function buildText(p) {
  const key = p.id + "|" + (p.updated_at || "");
  if (searchIndex.has(key)) return searchIndex.get(key);
  const d = p.data || {};
  const heroes = [...(d.heroes || []), ...(d.bench || [])].filter(Boolean);
  const words = [p.title, p.author, p.description, d.teamNote,
    ...heroes.flatMap(x => [D.heroes[x.id]?.name, D.heroes[x.id]?.class, x.notes,
      ...(x.deck || []).map(c => D.cards[c.id]?.name), ...Object.values(x.gear || {}).map(g => D.items[g?.item]?.name),
      ...(x.grid?.blocks || []).flatMap(b => Object.values(b.c || {}).map(v => D.talents[v]?.name || D.cards[v]?.name))])];
  const t = words.filter(Boolean).join(" ").toLowerCase();
  searchIndex.set(key, t);
  return t;
}
function matchPlayer(p) {
  const pr = p.tags?.progress || {};
  const acts = pr.actsCleared || [];
  if (UI.q && !UI.q.toLowerCase().split(/\s+/).filter(Boolean).every(w => buildText(p).includes(w))) return false;
  if (UI.diff !== "all" && !(p.tags?.difficulty || []).includes(UI.diff)) return false;
  if (UI.minDone && !((pr.completion ?? -1) >= UI.minDone)) return false;
  const P = UI.progress;
  if (P === "all") return true;
  if (P.startsWith("a") && P.length === 2) return acts.length >= +P[1];
  if (P === "act4") return pr.act === 4;
  if (P === "adv") return (p.tags?.modes || []).includes("Adventure Mode");
  if (P === "realm") return (p.tags?.modes || []).some(m => m.startsWith("Realm"));
  return true;
}
const matchTags = tags => (UI.complexity === "all" || tags?.complexity === UI.complexity)
  && (UI.mode === "all" || (tags?.modes || []).includes(UI.mode));

/** Turn a curated hero build into a hero object (spec, level, gear, runes, planned talents/cards). */
export function heroFromBuild(b, level = 40) {
  const hero = newHero(b.hero, b.spec || 0);
  hero.level = level;
  for (const id of b.items || []) {
    const it = D.items[id];
    if (!it) continue;
    const slot = it.slots.find(s => !hero.gear[s]);
    if (!slot) continue;
    if (it.isTwoHanded && slot === "MainHand") delete hero.gear.Offhand;
    hero.gear[slot] = newGearPiece(id);
  }
  for (const r of b.runes || []) {                         // first compatible empty rune socket
    const rune = D.runes[r];
    for (const p of Object.values(hero.gear)) {
      const s = (p.sockets || []).find(s => !s.r && ["R", "G", "B", "W"].includes(s.k) && (rune.color === "W" || s.k === "W" || s.k === rune.color)
        && (!rune.requiresAttachedCard || (D.items[p.item].cards || []).length));
      if (s) { s.r = r; break; }
    }
  }
  hero.plan = { talents: [...(b.talents || [])], cards: [...(b.cards || [])], build: b.id, title: b.title };
  return hero;
}

async function refresh(force) {
  if (UI.loading || (UI.votes && !force)) return;
  UI.loading = true; UI.error = null;
  try {
    UI.loadedAt = Date.now();
    [UI.votes, UI.player, UI.counts] = await Promise.all([API.getVotes(), API.listPlayerBuilds(), API.commentCounts().catch(() => ({}))]);
  } catch (e) { UI.error = e.message; UI.votes = UI.votes || {}; UI.player = UI.player || []; }
  UI.loading = false;
  commit({ rerender: true });
}

/** #/community?build=<id>: one build opened from its link (works for link-only builds too). */
function renderSingle(id) {
  if (UI.single?.id !== id) {
    UI.single = { id, loading: true };
    (async () => {
      try {
        if (!UI.votes) await refresh();
        const b = await API.getBuild(id);
        if (b && !b.mine) {   // vote totals of link-only builds are not in the public list; take them from the build itself
          UI.votes[id] = { score: b.score || 0, votes: b.votes || 0, mine: UI.votes[id]?.mine || 0 };
          UI.counts[id] = b.comments || 0;
        }
        UI.single = { id, build: b };
      } catch (e) { UI.single = { id, error: e.message }; }
      commit({ rerender: true });
    })();
  }
  const u = UI.single;
  const b = u.build && (UI.player || []).find(x => x.id === id && x.mine) || u.build;   // my own: the freshest copy
  return h("section", { class: "community" },
    h("div", { class: "frame comm-head single-head" },
      h("button", { class: "btn", onClick: () => go("#/community") }, "← All community builds"),
      b && b.visibility !== "public" ? h("p", { class: "muted small" }, b.visibility === "private"
        ? "🔒 Private build — only you can see it."
        : "🔗 Link-only build — it is not listed in Community; only people with this link can open it.") : null),
    h("div", { class: "comm-list single" },
      u.loading ? h("p", { class: "muted pad" }, "Loading…")
        : u.error ? h("div", { class: "warnings" }, `Could not load this build: ${u.error}`)
          : b ? playerCard(b)
            : h("p", { class: "muted pad" }, "This build was not found. It may have been deleted, made private by its author, or hidden after reports.")));
}

export function renderCommunity() {
  const single = location.hash.match(/[?&]build=([\w-]+)/);
  if (single) return renderSingle(single[1]);
  UI.single = null;
  if (!UI.votes) refresh();
  else if (API.lastWrite > (UI.loadedAt || 0)) refresh(true);   // a build was published/updated/deleted since the list loaded
  const C = D.community;
  const curated = C.teams.length + Object.keys(C.builds).length > 0;
  if (!curated) UI.tab = "player";
  const tabs = curated ? h("div", { class: "seg big" }, [["teams", `Teams (${C.teams.length})`], ["heroes", `Hero builds (${Object.keys(C.builds).length})`],
    ["player", `Player builds${UI.player ? ` (${UI.player.length})` : ""}`]].map(([k, l]) =>
    h("button", { class: UI.tab === k ? "active" : "", onClick: () => { UI.tab = k; commit(); } }, l))) : null;
  const heroFilter = h("div", { class: "hero-filter" },
    h("button", { class: "hf" + (UI.hero === "all" ? " active" : ""), onClick: () => { UI.hero = "all"; commit(); } }, "All"),
    D.heroOrder.map(id => h("button", { class: "hf" + (UI.hero === id ? " active" : ""), title: D.heroes[id].name, onClick: () => { UI.hero = id; commit(); } },
      img(art.hero(id), "", D.heroes[id].name))));
  const TV = D.community.tagValues;
  const cx = h("div", { class: "seg" }, [["all", "Any complexity"], ...TV.complexity.map(c => [c, c])].map(([k, l]) =>
    h("button", { class: UI.complexity === k ? "active" : "", onClick: () => { UI.complexity = k; commit(); } }, l)));
  const modeSel = h("select", { onChange: e => { UI.mode = e.target.value; commit(); } },
    h("option", { value: "all" }, "Any game mode"), TV.modes.map(m => h("option", { value: m, selected: UI.mode === m }, m)));
  const sort = h("select", { "aria-label": "Sort builds", onChange: e => { UI.sort = e.target.value; commit(); } },
    [["top", "Sort: Top voted"], ["new", "Sort: Newest"], ["done", "Sort: Most complete save"], ["talk", "Sort: Most discussed"]].map(([k, l]) => h("option", { value: k, selected: UI.sort === k }, l)));
  const search = h("input", { class: "search comm-search", type: "search", placeholder: "Search builds: title, author, hero, card, item, talent…", value: UI.q,
    onInput: e => { UI.q = e.target.value; clearTimeout(UI._qt); UI._qt = setTimeout(() => { commit(); const el = document.querySelector(".comm-search"); el?.focus(); el?.setSelectionRange(UI.q.length, UI.q.length); }, 250); } });
  const progressSel = h("select", { "aria-label": "Progress", onChange: e => { UI.progress = e.target.value; commit(); } },
    [["all", "Any progress"], ["a1", "Cleared Act I+"], ["a2", "Cleared Act II+"], ["a3", "Cleared Act III+"], ["a4", "Cleared all 4 acts"], ["act4", "Playing Act IV"],
      ["adv", "Adventure Mode"], ["realm", "Realm Mode"]].map(([k, l]) => h("option", { value: k, selected: UI.progress === k }, l)));
  const diffSel = h("select", { "aria-label": "Difficulty", onChange: e => { UI.diff = e.target.value; commit(); } },
    h("option", { value: "all" }, "Any difficulty"), D.community.tagValues.difficulty.map(d => h("option", { value: d, selected: UI.diff === d }, d)));
  const doneSel = h("select", { "aria-label": "Minimum completion", onChange: e => { UI.minDone = +e.target.value; commit(); } },
    [[0, "Any completion"], [25, "≥ 25% complete"], [50, "≥ 50% complete"], [75, "≥ 75% complete"], [90, "≥ 90% complete"]].map(([k, l]) => h("option", { value: k, selected: UI.minDone === k }, l)));
  const anyFilter = UI.q || UI.hero !== "all" || UI.complexity !== "all" || UI.mode !== "all" || UI.progress !== "all" || UI.diff !== "all" || UI.minDone;
  const clear = anyFilter ? h("button", { class: "dc-link", onClick: () => { Object.assign(UI, { q: "", hero: "all", complexity: "all", mode: "all", progress: "all", diff: "all", minDone: 0 }); commit(); } }, "✕ Clear filters") : null;
  const isDev = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const banner = API.shared ? null : h("div", { class: "local-note" },
    h("b", {}, "Offline community: "), "builds you publish and your votes are kept in this browser only — other players can't see them yet.",
    isDev ? h("span", { class: "muted" }, " (Developer: set the Supabase URL and key in ", h("code", {}, "web/config.js"), " — see REFERENCE.md.)") : null);

  let list;
  const score = id => UI.votes?.[id]?.score || 0;
  if (UI.tab === "teams") {
    let teams = C.teams.filter(t => (UI.hero === "all" || t.builds.some(b => C.builds[b].hero === UI.hero)) && matchTags(t.tags));
    if (UI.sort === "top") teams = [...teams].sort((a, b) => score(b.id) - score(a.id));
    list = teams.length ? teams.map(teamCard) : [h("p", { class: "muted pad" }, "No teams match these filters.")];
  } else if (UI.tab === "heroes") {
    let bs = Object.values(C.builds).filter(b => (UI.hero === "all" || b.hero === UI.hero) && matchTags(b.tags));
    if (UI.sort === "top") bs = [...bs].sort((a, b) => score(b.id) - score(a.id));
    list = bs.length ? bs.map(b => buildCard(b)) : [h("p", { class: "muted pad" }, "No builds match these filters.")];
  } else {
    const mineN = (UI.player || []).filter(p => p.mine).length;
    let ps = (UI.player || []).filter(p => (UI.mineOnly ? p.mine : p.visibility === "public") && !API.reportedByMe("build", p.id)
      && (UI.hero === "all" || (p.heroes || []).includes(UI.hero)) && matchTags(p.tags) && matchPlayer(p));
    const done = p => p.tags?.progress?.completion ?? -1;
    const SORT = { top: (a, b) => score(b.id) - score(a.id), new: (a, b) => String(b.created_at).localeCompare(String(a.created_at)),
      done: (a, b) => done(b) - done(a), talk: (a, b) => (UI.counts?.[b.id] || 0) - (UI.counts?.[a.id] || 0) };
    ps = [...ps].sort((a, b) => (SORT[UI.sort] || SORT.top)(a, b) || SORT.new(a, b));
    list = [h("div", { class: "publish-row" },
      h("button", { class: "btn gold", onClick: () => go("#/saves") }, "Import my game save"),
      h("button", { class: "btn", onClick: publishDialog }, "Publish my current party"),
      h("div", { class: "seg", role: "group", "aria-label": "Whose builds" },
        h("button", { class: UI.mineOnly ? "" : "active", onClick: () => { UI.mineOnly = false; commit(); } }, "Everyone"),
        h("button", { class: UI.mineOnly ? "active" : "", title: "Everything you published from this browser, including link-only and private builds",
          onClick: () => { UI.mineOnly = true; commit(); } }, `My builds${UI.player ? ` (${mineN})` : ""}`)),
      h("span", { class: "muted" }, UI.mineOnly ? "🌍 public, 🔗 link-only and 🔒 private — change who can see each one below."
        : "Builds from real saves carry their full skill grids, gear and decks, plus how far that player got.")),
    ...(ps.length ? ps.map(playerCard) : [h("p", { class: "muted pad" }, !UI.player ? "Loading…"
      : UI.mineOnly ? "You haven't published anything from this browser yet." : "No builds yet — import your save and be the first!")])];
  }
  return h("section", { class: "community" },
    h("div", { class: "frame comm-head" }, h("h2", {}, "Community builds"),
      h("p", { class: "muted" }, curated
        ? "Teams and hero builds collected from guides, plus parties published by players. Summaries are paraphrased; follow the source link for the full guide."
        : "Parties published by players, most of them straight from their game saves, tagged with game mode, difficulty and how far they got. Vote for the ones that work."),
      h("div", { class: "row" }, tabs), h("div", { class: "row comm-filters" }, search, sort),
      h("div", { class: "row comm-filters" }, cx, modeSel, progressSel, diffSel, doneSel, clear), heroFilter, banner,
      UI.error ? h("div", { class: "warnings" }, `Could not reach the community server: ${UI.error}`) : null),
    h("div", { class: "comm-list" }, list));
}

function voteBox(id) {
  const v = UI.votes?.[id] || { score: 0, mine: 0 };
  const cast = async val => {
    const next = v.mine === val ? 0 : val;
    try {
      await API.vote(id, next);
      UI.votes[id] = { ...v, score: (v.score || 0) - (v.mine || 0) + next, mine: next };
      commit();
    } catch (e) { toast("Vote failed: " + e.message); }
  };
  return h("div", { class: "votebox" },
    h("button", { class: "vote up" + (v.mine === 1 ? " on" : ""), title: "Upvote", onClick: () => cast(1) }, "▲"),
    h("b", {}, v.score || 0),
    h("button", { class: "vote down" + (v.mine === -1 ? " on" : ""), title: "Downvote", onClick: () => cast(-1) }, "▼"));
}

function sourceLine(key) {
  const s = D.community.sources[key];
  if (!s) return null;
  return h("div", { class: "src muted small" }, "Source: ", h("a", { href: s.url, target: "_blank", rel: "noopener" }, s.title), ` — ${s.author} (${s.site}, ${s.updated})`);
}

function iconRow(ids, kind) {
  return h("div", { class: "icon-row" }, ids.map(id => {
    const src = kind === "talent" ? art.talent(id) : kind === "card" ? art.card(id) : art.item(id);
    const name = kind === "talent" ? D.talents[id]?.name : kind === "card" ? D.cards[id]?.name : (D.items[id] || D.runes[id])?.name;
    const el = h("span", { class: "ic-chip " + kind }, img(src, "", name || id), h("span", {}, name || id));
    bindTooltip(el, () => kind === "card" ? renderCard(id) : h("div", {}, h("div", { class: "tt-head" }, name),
      h("div", { class: "tt-body", html: richText(kind === "talent" ? D.talents[id]?.desc : (D.items[id]?.innateMods || []).map(m => (D.affixes[m.mod]?.text || m.mod).replace("{0}", "X")).join("\n") || D.runes[id]?.desc || "") })));
    return el;
  }));
}

function heroHead(heroId, spec, sub) {
  return h("div", { class: "bc-hero" }, h("div", { class: "portrait" }, img(art.hero(heroId), "", "")),
    h("div", {}, h("b", {}, D.heroes[heroId].name), h("div", { class: "muted small" }, spec ? `${specName(heroId, spec)} · ${D.heroes[heroId].class}` : D.heroes[heroId].class, sub ? ` · ${sub}` : "")));
}

function buildCard(b, compact = false) {
  const statName = { str: "Strength", dex: "Dexterity", int: "Intelligence" }[b.stat];
  return h("article", { class: "bcard panel" + (compact ? " compact" : "") },
    h("div", { class: "bc-top" }, compact ? null : voteBox(b.id),
      h("div", { class: "bc-title" }, h("h3", {}, b.title), heroHead(b.hero, b.spec, statName ? `main stat ${statName}` : null))),
    compact ? null : tagChips(b.tags),
    h("p", { class: "bc-sum" }, b.summary),
    b.talents.length ? h("div", {}, h("label", {}, "Talents"), iconRow(b.talents, "talent")) : null,
    b.cards.length ? h("div", {}, h("label", {}, "Key cards"), iconRow(b.cards, "card")) : null,
    (b.items.length || b.runes.length) ? h("div", {}, h("label", {}, "Gear & runes"), iconRow([...b.items, ...b.runes], "item")) : null,
    compact ? null : sourceLine(b.source),
    compact ? null : h("div", { class: "bc-actions" }, h("button", { class: "btn gold", onClick: () => addHeroDialog(b) }, "Add to my party")));
}

function teamCard(t) {
  const bs = t.builds.map(id => D.community.builds[id]);
  return h("article", { class: "bcard team panel" },
    h("div", { class: "bc-top" }, voteBox(t.id), h("div", { class: "bc-title" }, h("h3", {}, t.title),
      h("div", { class: "team-portraits" }, bs.map(b => heroHead(b.hero, b.spec))))),
    tagChips(t.tags),
    h("p", { class: "bc-sum" }, t.summary),
    h("details", {}, h("summary", {}, "Show the three builds"), h("div", { class: "team-builds" }, bs.map(b => buildCard(b, true)))),
    sourceLine(t.source),
    h("div", { class: "bc-actions" }, h("button", { class: "btn gold", onClick: () => loadParty(t.title, bs.map(b => heroFromBuild(b))) }, "Open this team in the builder")));
}

function playerCard(p) {
  const party = p.data || {};
  return h("article", { class: "bcard panel" },
    h("div", { class: "bc-top" }, voteBox(p.id), h("div", { class: "bc-title" }, h("h3", {}, p.title,
      p.mine && p.visibility !== "public" ? h("span", { class: "vis-badge " + p.visibility, title: API.VISIBILITY[p.visibility].hint },
        `${API.VISIBILITY[p.visibility].icon} ${API.VISIBILITY[p.visibility].label}`) : null),
      h("div", { class: "team-portraits" }, (party.heroes || []).filter(Boolean).map(x => heroHead(x.id, x.spec, `Lv ${x.level}`))),
      party.bench?.length ? h("div", { class: "bench-strip" }, h("span", { class: "muted small" }, `+ ${party.bench.length} more heroes:`),
        party.bench.map(x => h("span", { class: "bench-mini", title: `${D.heroes[x.id]?.name} · ${specName(x.id, x.spec)} · Lv ${x.level}` }, img(art.hero(x.id), "", "")))) : null)),
    p.tags?.progress ? (p.tags.complexity ? tagChips({ complexity: p.tags.complexity }) : null) : tagChips(p.tags),
    p.tags?.progress ? h("div", { class: "from-save" }, h("span", { class: "muted small" }, "From a real game save: "), progressChips(p.tags)) : null,
    p.description ? h("p", { class: "bc-sum" }, p.description) : null,
    party.teamNote ? h("div", { class: "bc-teamnote" }, h("b", {}, "Team plan "), richNote(party.teamNote, { max: 280 })) : null,
    buildDetails(party),
    h("div", { class: "src muted small" }, `By ${p.author || "Anonymous"} · ${new Date(p.created_at).toLocaleDateString()}${p.updated_at ? ` · edited ${new Date(p.updated_at).toLocaleDateString()}` : ""}`,
      party.basedOn?.title ? h("span", {}, " · based on ", h("button", { class: "dc-link", title: "Find the original build", onClick: () => { UI.q = party.basedOn.title; commit(); } },
        `“${party.basedOn.title}”`), party.basedOn.author ? ` by ${party.basedOn.author}` : "") : null),
    p.hidden ? h("div", { class: "warnings" }, "Hidden from other players after several reports. Edit it (or contact the site owner on GitHub) if you think this is a mistake.") : null,
    h("div", { class: "bc-actions" },
      h("button", { class: "btn gold", onClick: () => loadParty(p.title, JSON.parse(JSON.stringify(party))) }, party.bench?.length ? "Open team + other heroes" : "Open in builder"),
      p.mine ? h("button", { class: "btn", title: "Open it in the builder; then Save & update post", onClick: () => loadParty(p.title, JSON.parse(JSON.stringify(party)), p) }, "Edit")
        : h("button", { class: "btn", title: "Start your own version of this build; the original is credited when you publish", onClick: () => loadParty(`${p.title} (my version)`, JSON.parse(JSON.stringify(party)), null, { id: p.id, title: p.title, author: p.author || "Anonymous" }) }, "Copy to my builds"),
      h("button", { class: "btn", title: "Compare this build with your current party", onClick: () => { compareWith(`community:${p.id}`, p); go("#/compare"); } }, "⇄ Compare"),
      p.visibility !== "private" ? h("button", { class: "btn", title: "Copy a link to this post (it stays up to date when the author edits it)", onClick: () => copyLink(API.buildLink(p.id)) }, "🔗 Link") : null,
      h("button", { class: "btn" + (UI.openComments[p.id] ? " active" : ""), "aria-expanded": UI.openComments[p.id] ? "true" : "false",
        onClick: () => { UI.openComments[p.id] = !UI.openComments[p.id]; commit(); } }, `💬 ${UI.counts?.[p.id] || 0}`),
      p.mine ? h("button", { class: "btn danger", onClick: () => confirmDelete(p) }, "Delete")
        : h("button", { class: "btn report-btn", title: "Report this build (spam, offensive, broken…)", onClick: () => reportDialog("build", p.id, p.title) }, "⚑ Report")),
    UI.openComments[p.id] ? commentsSection(p) : null,
    p.mine ? h("div", { class: "mine-note" }, visibilitySwitch(p),
      h("span", { class: "muted small" }, "Published from this browser — only this browser can edit or delete it.")) : null);
}

/** On my own builds: switch Public / Link only / Private right on the card (votes, comments and link are kept). */
function visibilitySwitch(p) {
  return h("div", { class: "seg vis-seg", role: "group", "aria-label": "Who can see it" }, Object.entries(API.VISIBILITY).map(([k, v]) =>
    h("button", { class: p.visibility === k ? "active" : "", title: v.hint, "aria-pressed": p.visibility === k ? "true" : "false",
      onClick: async () => {
        if (p.visibility === k) return;
        try {
          await API.setVisibility(p.id, k);
          p.visibility = k;
          if (S.party.publishedId === p.id && S.party.publishedMeta) S.party.publishedMeta.visibility = k;
          toast(`${v.icon} ${v.label}: ${v.hint.replace(/^./, c => c.toLowerCase())}`);
          commit();
        } catch (e) { toast("Could not change it: " + e.message); }
      } }, `${v.icon} ${v.label}`)));
}

function copyLink(url, done = "Link copied") {
  const fallback = () => openModal("Link to this build", h("div", { class: "share" },
    h("input", { class: "share-input", value: url, readonly: true, onFocus: e => e.target.select() })));
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => toast(done), fallback);
  else fallback();
}

/** Report a build or comment: pick a reason; 3 reports from different people hide it for everyone. */
function reportDialog(type, id, label) {
  let close, reason = "spam";
  const note = h("textarea", { rows: 3, maxlength: 300, class: "note-box", placeholder: "Optional: what is wrong?" });
  close = openModal(type === "build" ? "Report this build" : "Report this comment", h("div", { class: "report-form" },
    h("p", { class: "muted" }, `“${label.slice(0, 80)}” — it disappears for you right away. After reports from 3 different people it is hidden for everyone.`),
    h("div", { class: "report-reasons" }, API.REPORT_REASONS.map(([k, l]) => h("label", { class: "check" },
      h("input", { type: "radio", name: "reason", value: k, checked: k === reason, onChange: () => { reason = k; } }), l))),
    note,
    h("p", { class: "muted small" }, "Bugs in the builder itself go to ", h("button", { class: "dc-link", onClick: () => { close(); reportBug(); } }, "Report a bug"), " instead."),
    h("div", { class: "row" },
      h("button", { class: "btn danger", onClick: async () => {
        try { await API.report(type, id, reason, note.value); close(); toast("Thanks — reported"); commit(); }
        catch (e) { toast("Report failed: " + e.message); }
      } }, "Send report"),
      h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

/** Comment thread under a build. */
function commentsSection(p) {
  const box = h("div", { class: "comments" }, h("div", { class: "muted small" }, "Loading comments…"));
  const draw = async () => {
    let list;
    try { list = await API.listComments(p.id); } catch (e) { box.replaceChildren(h("div", { class: "warnings" }, "Could not load comments: " + e.message)); return; }
    list = list.filter(c => !API.reportedByMe("comment", c.id));
    const name = h("input", { class: "c-name", maxlength: 40, placeholder: "Your name (optional)", value: localStorage.getItem("gqb.commentName") || "" });
    const body = h("textarea", { class: "note-box c-body", rows: 3, maxlength: 1000, placeholder: "Ask a question or share a tip about this build (no links)…" });
    const err = h("div", { class: "warnings", hidden: true });
    box.replaceChildren(
      list.length ? h("ul", { class: "c-list" }, list.map(c => h("li", { class: "c-item" + (c.hidden ? " hidden-c" : "") },
        h("div", { class: "c-head" }, h("b", {}, c.author || "Anonymous"), h("span", { class: "muted small" }, ` · ${new Date(c.created_at).toLocaleString()}`),
          c.hidden ? h("span", { class: "warn small" }, " · hidden after reports") : null,
          h("span", { class: "c-actions" },
            c.mine || p.mine ? h("button", { class: "dc-link danger", onClick: async () => { try { await API.deleteComment(p.id, c.id); UI.counts[p.id] = Math.max(0, (UI.counts[p.id] || 1) - 1); commit(); } catch (e) { toast(e.message); } } }, "Delete") : null,
            !c.mine ? h("button", { class: "dc-link", onClick: () => reportDialog("comment", c.id, c.body) }, "Report") : null)),
        h("div", { class: "c-body-text" }, c.body)))) : h("p", { class: "muted small" }, "No comments yet — ask the author a question or share a tip."),
      h("div", { class: "c-form" }, name, body, err,
        h("div", { class: "row" }, h("button", { class: "btn gold", onClick: async () => {
          try {
            localStorage.setItem("gqb.commentName", name.value.trim());
            await API.addComment(p.id, name.value, body.value);
            UI.counts[p.id] = (UI.counts[p.id] || 0) + 1;
            commit();   // redraws the card (count) and reloads this thread
          } catch (e) { err.textContent = e.message; err.hidden = false; }
        } }, "Post comment"), h("span", { class: "muted small" }, "Be kind. No links. Comments can be reported."))));
  };
  draw();
  return box;
}

function confirmDelete(p) {
  let close;
  close = openModal("Delete this build?", h("div", {},
    h("p", {}, `“${p.title}” is removed from the community for everyone, together with its votes. This cannot be undone.`),
    h("div", { class: "row" },
      h("button", { class: "btn danger", onClick: async () => {
        try { await API.deleteBuild(p.id); close(); toast("Build deleted"); UI.votes = null; refresh(true); }
        catch (e) { toast("Delete failed: " + e.message); }
      } }, "Delete permanently"),
      h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

/** Expandable: full team plan, each hero's pilot notes and "improved over played" changes. */
function buildDetails(party) {
  const heroes = [...(party.heroes || []), ...(party.bench || [])].filter(Boolean);
  const withNotes = heroes.filter(x => x.notes || improvedCount(x));
  if (!withNotes.length && !(party.teamNote && party.teamNote.length > 280)) return null;
  const nImp = heroes.filter(x => improvedCount(x)).length, nNotes = heroes.filter(x => x.notes).length;
  const label = [nNotes ? `pilot notes (${nNotes})` : "", nImp ? `improvements (${nImp})` : "", party.teamNote?.length > 280 ? "full team plan" : ""].filter(Boolean).join(" · ");
  return h("details", { class: "bc-details" }, h("summary", {}, `Show ${label}`),
    party.teamNote?.length > 280 ? h("div", { class: "bcd-hero" }, h("h4", {}, "Team plan"), richNote(party.teamNote)) : null,
    withNotes.map(x => h("div", { class: "bcd-hero" },
      h("h4", {}, `${D.heroes[x.id]?.name} · ${specName(x.id, x.spec)}`),
      x.notes ? richNote(x.notes) : null,
      improvedCount(x) ? h("div", {}, h("div", { class: "muted small" }, "Improved over the build as played:"), diffView(x, { compact: true })) : null)));
}

function loadParty(name, data, mine = null, basedOn = null) {
  const apply = () => {
    const p = newParty(name);
    if (basedOn) p.basedOn = basedOn; else if (data.basedOn) p.basedOn = data.basedOn;
    if (mine) { p.publishedId = mine.id; p.publishedMeta = { title: mine.title, author: mine.author, description: mine.description, tags: mine.tags,
      includeBench: (data.bench || []).map(x => x.id), visibility: mine.visibility || "public" }; }
    if (data.teamNote) p.teamNote = data.teamNote;
    (data.heroes || []).slice(0, 3).forEach((x, i) => (p.heroes[i] = x));
    if (Array.isArray(data.bench) && data.bench.length) p.bench = data.bench;
    if (data.source?.progress) p.source = { type: "save", progress: data.source.progress };
    if (!validParty(p)) return toast("This build could not be loaded (invalid data)");
    S.party = sanitizeParty(p); commit({ rerender: false }); go("#/party");
    toast(mine ? `Editing your build “${name}” — change it, then Save & update post` : basedOn ? `Your copy of “${basedOn.title}” — the original is credited when you publish` : `Loaded “${name}”`);
  };
  if (!S.party.heroes.some(Boolean)) return apply();
  let close;
  close = openModal("Replace current party?", h("div", {},
    h("p", {}, "Opening this replaces the party you are editing. Save it first if you want to keep it."),
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: () => { close(); apply(); } }, "Replace"), h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

function addHeroDialog(b) {
  let close;
  const slots = [0, 1, 2].map(i => {
    const cur = S.party.heroes[i];
    const dup = S.party.heroes.some((x, j) => x && j !== i && x.id === b.hero);
    return h("button", { class: "btn" + (cur ? "" : " gold"), disabled: dup, title: dup ? "This hero is already in another slot" : "",
      onClick: () => { S.party.heroes[i] = heroFromBuild(b); close(); commit({ rerender: false }); go(`#/hero/${i}/talents`); toast(`${D.heroes[b.hero].name} added — planned talents are marked ★`); } },
      `Slot ${i + 1}: ${cur ? "replace " + D.heroes[cur.id].name : "empty"}`);
  });
  close = openModal(`Add “${b.title}”`, h("div", {}, h("p", {}, "The hero is set to level 40 with the build's specialization and gear. Its recommended talents and cards are marked as planned on the Talents tab."), h("div", { class: "row" }, slots)));
}

function publishDialog() {
  const heroes = S.party.heroes.filter(Boolean);
  if (!heroes.length) return toast("Add at least one hero to your party first");
  const editing = S.party.publishedId && (UI.player || []).some(b => b.id === S.party.publishedId && b.mine) ? S.party.publishedId : null;
  const meta = editing ? S.party.publishedMeta || {} : {};
  let close;
  const title = h("input", { value: S.party.name || meta.title, maxlength: 80 });
  const author = h("input", { placeholder: "Your name (optional)", maxlength: 40, value: meta.author && meta.author !== "Anonymous" ? meta.author : "" });
  const desc = h("textarea", { rows: 4, maxlength: 2000, placeholder: "Short pitch: what is this party good at?" });
  desc.value = meta.description || "";
  const TV = D.community.tagValues;
  const fromSave = S.party.source?.progress;   // party imported from a game save: keep its progress tags
  const base = meta.tags || fromSave || {};
  const tags = { complexity: base.complexity || "Intermediate", modes: [...(base.modes || [])], difficulty: [...(base.difficulty || [])],
    ...(base.progress || fromSave?.progress ? { progress: base.progress || fromSave.progress } : {}) };
  const bench = (S.party.bench || []).filter(Boolean);
  const benchSel = bench.length ? benchPicker(bench, editing ? meta.includeBench ?? true : true) : null;
  const vis = visibilityPicker(editing ? meta.visibility || "public" : "public");
  const errBox = h("div", { class: "warnings", hidden: true });
  const showErr = m => { errBox.textContent = m; errBox.hidden = false; errBox.scrollIntoView({ block: "nearest" }); };
  const cxSel = h("select", { onChange: e => (tags.complexity = e.target.value) }, TV.complexity.map(c => h("option", { value: c, selected: c === tags.complexity }, c)));
  const checks = (list, key) => h("div", { class: "check-grid" }, list.map(v => h("label", { class: "check" },
    h("input", { type: "checkbox", checked: tags[key].includes(v), onChange: e => { const a = new Set(tags[key]); e.target.checked ? a.add(v) : a.delete(v); tags[key] = [...a]; } }), v)));
  const all = [...heroes, ...bench];
  const nNotes = all.filter(x => x.notes).length, nImp = all.filter(x => improvedCount(x)).length;
  const included = h("ul", { class: "included small" },
    h("li", {}, S.party.teamNote ? "✓ Team plan" : "— No team plan yet (Party page)"),
    h("li", {}, nNotes ? `✓ Pilot notes for ${nNotes} hero${nNotes > 1 ? "es" : ""}` : "— No pilot notes yet (each hero's Notes tab)"),
    nImp ? h("li", {}, `✓ Improved versions for ${nImp} hero${nImp > 1 ? "es" : ""} (shown next to the build as played)`) : null);
  const submit = async asUpdate => {
    if (title.value.trim().length < 3) return showErr("The title needs at least 3 characters");
    if (!tags.modes.length) return showErr("Pick at least one game mode");
    const args = { title: title.value.trim(), author: author.value.trim(), description: desc.value.trim(), tags,
      party: packParty(S.party), includeBench: benchSel ? benchSel.value() : false, visibility: vis.value() };
    try {
      S.party.name = args.title;   // the post title and the party name are kept the same
      if (asUpdate) await API.updateBuild(editing, args);
      else { const id = await API.publishBuild(args); S.party.publishedId = id; }
      S.party.publishedMeta = { title: args.title, author: args.author, description: args.description, tags: JSON.parse(JSON.stringify(tags)),
        includeBench: args.includeBench, visibility: args.visibility };
      commit({ rerender: false });
      const V = API.VISIBILITY[args.visibility];
      close(); toast(`${asUpdate ? "Build updated" : "Published"} — ${V.icon} ${V.label}`); UI.votes = null; refresh(true);
      if (args.visibility === "unlisted" && !asUpdate) copyLink(API.buildLink(S.party.publishedId), "Published as 🔗 link only — the link is copied, paste it to your friends");
    } catch (e) { showErr((asUpdate ? "Update" : "Publish") + " failed: " + e.message); toast((asUpdate ? "Update" : "Publish") + " failed: " + e.message); console.error(e); }
  };
  close = openModal(editing ? "Update your published build" : "Publish party", h("div", { class: "publish-form" }, errBox,
    editing ? h("p", { class: "muted small" }, "You opened this from your own post. Update keeps its votes and link; Publish as new makes a separate post.") : null,
    h("label", {}, "Title"), title, h("label", {}, "Author"), author,
    h("label", {}, "Complexity"), cxSel, h("label", {}, "Good for (game modes)"), checks(TV.modes, "modes"),
    h("label", {}, "Tested on difficulty (optional)"), checks(TV.difficulty, "difficulty"),
    h("label", {}, "Short description"), desc,
    h("label", {}, "Also included"), included,
    fromSave ? h("div", { class: "from-save" }, h("span", { class: "muted small" }, "Progress from your game save: "), progressChips(fromSave)) : null,
    benchSel ? benchSel.el : null,
    h("label", {}, "Who can see it"), vis.el,
    h("p", { class: "muted small" }, API.shared ? "You can change this any time from My builds in Community." : "Local mode: this is only saved in your browser until a shared database is configured.",
      " Only this browser can edit, hide or delete the build later — if you clear this browser's data, it stays as it is permanently."),
    h("div", { class: "row" },
      editing ? h("button", { class: "btn gold", onClick: () => submit(true) }, "Update") : null,
      h("button", { class: "btn" + (editing ? "" : " gold"), onClick: () => submit(false) }, editing ? "Publish as new" : "Publish"),
      h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}
