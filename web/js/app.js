import { loadData, D, richText } from "./data.js";
import { h, openModal, toast, menuButton, showTip, hideTip } from "./dom.js";
import { newParty, store, encodeShare, decodeShare } from "./model.js";
import { sameBuild, canon } from "./compare.js";
import { CONFIG } from "../config.js";
import * as API from "./community-backend.js";
import { renderParty } from "./views/party.js";
import { renderHero } from "./views/hero.js";
import { renderSummary } from "./views/summary.js";
import { renderCommunity } from "./views/community.js";
import { renderSaves } from "./views/saves.js";
import { renderCompare } from "./views/compare.js";
import { renderCodex } from "./views/codex.js";
import { renderChangelog, hasUnseenChanges } from "./views/changelog.js";
import { shareImageDialog } from "./views/shareimage.js";

export const S = { party: null, undo: [], lastSnap: null, lastPushT: 0, savedCache: null, saving: false };

/** Hero by route index: 0-2 = the team, 3+ = the bench (other heroes imported from a save, or parked). */
export const BENCH_MAX = 7;
export function heroAt(i) { return i < 3 ? S.party.heroes[i] : (S.party.bench || [])[i - 3]; }
export const isBench = i => i >= 3;

export function commit({ rerender = true } = {}) {
  // undo history: one snapshot per change; quick typing (commits without re-render within 1.2 s) is one step
  const snap = JSON.stringify(S.party);
  if (snap !== S.lastSnap) {
    const t = Date.now();
    const loaded = S.party !== S.lastRef;   // a different party was loaded/imported: undoing past it restores everything
    if (S.lastSnap != null && (loaded || !(!rerender && S.lastCoalesce && t - S.lastPushT < 1200))) {
      S.undo.push({ snap: S.lastSnap, boundary: loaded });
      if (S.undo.length > 60) S.undo.shift();
    }
    S.lastPushT = t; S.lastCoalesce = !rerender; S.lastSnap = snap; S.lastRef = S.party;
  }
  store.setCurrent(S.party);
  if (rerender) render(); else updateActionState();
}

/** Start tracking a freshly loaded party (no undo across it unless keepHistory). */
export function resetHistory() { S.lastSnap = JSON.stringify(S.party); S.lastRef = S.party; S.undo = []; S.savedCache = null; }

const IDENTITY = ["uid", "saved", "publishedId", "publishedMeta"];   // which saved copy / community post this party is
export function undo() {
  if (!S.undo.length) return;
  const { snap, boundary } = S.undo.pop();
  const restored = JSON.parse(snap);
  if (!boundary) for (const k of IDENTITY) { if (S.party[k] !== undefined) restored[k] = S.party[k]; else delete restored[k]; }
  S.party = restored; S.lastSnap = JSON.stringify(restored); S.lastRef = restored; S.lastCoalesce = false;
  store.setCurrent(S.party); render(); toast(boundary ? "Undone — back to the previous party" : "Undone");
}

const partyKey = p => { const c = { ...p }; delete c.saved; delete c.uid; return canon(c); };
/** Unsaved changes = differs from the copy saved in this browser (or never saved). */
export function isDirty() {
  if (!S.party.heroes.some(Boolean) && !S.party.bench?.length) return false;
  if (!S.party.uid) return true;
  if (!S.savedCache || S.savedCache.uid !== S.party.uid) {
    const saved = store.list().find(x => x.uid === S.party.uid);
    S.savedCache = { uid: S.party.uid, key: saved ? partyKey(saved) : null };
  }
  return S.savedCache.key !== partyKey(S.party);
}

/** Enable/disable every Save/Undo button and status label on the page. */
export function updateActionState() {
  const dirty = isDirty();
  document.querySelectorAll("[data-act=save]").forEach(b => {
    b.disabled = !dirty || S.saving;
    const compact = b.dataset.compact;
    b.textContent = S.saving ? "Saving…" : !dirty && S.party.uid ? (compact ? "Saved ✓" : "Saved ✓") : S.party.publishedId && !compact ? "Save & update post" : "Save";
    b.classList.toggle("gold", dirty && !S.saving);
    b.title = !dirty ? "Nothing new to save" : S.party.publishedId ? "Save in this browser and update your community post (Ctrl+S)" : "Save this party in your browser (Ctrl+S)";
  });
  document.querySelectorAll("[data-act=undo]").forEach(b => { b.disabled = !S.undo.length; b.title = S.undo.length ? `Undo (${S.undo.length} step${S.undo.length > 1 ? "s" : ""}) — Ctrl+Z` : "Nothing to undo"; });
  document.querySelectorAll("[data-status=save]").forEach(el => {
    el.textContent = dirty ? "Unsaved changes" : "";   // when saved, the (disabled) button itself reads "Saved ✓"
    el.className = "save-status " + (dirty ? "dirty" : "clean");
  });
}

export function go(hash) {
  if (location.hash === hash) render(); else location.hash = hash;
}

function route() {
  const m = location.hash.match(/^#\/(\w+)(?:\/(\d+))?(?:\/(\w+))?/);
  return { view: m?.[1] || "party", idx: m?.[2] != null ? +m[2] : 0, tab: m?.[3] || "gear" };
}

export function render() {
  const r = route();
  const view = document.getElementById("view");
  view.innerHTML = "";
  renderNav(r);
  if (r.view === "hero" && heroAt(r.idx)) view.append(renderHero(r.idx, r.tab));
  else if (r.view === "summary") view.append(renderSummary());
  else if (r.view === "community") view.append(renderCommunity());
  else if (r.view === "saves") view.append(renderSaves());
  else if (r.view === "compare") view.append(renderCompare());
  else if (r.view === "codex") view.append(renderCodex(r));
  else if (r.view === "changes") view.append(renderChangelog());
  else view.append(renderParty());
  document.title = `${S.party.name} · Gordian Quest Party Builder`;
  updateActionState();
}

function renderNav(r) {
  const nav = document.getElementById("mainnav");
  nav.innerHTML = "";
  const tab = (label, hash, active, { icon, avatar, cls = "", title } = {}) => h("a", { href: hash, class: "navtab " + cls + (active ? " active" : ""), title, "aria-current": active ? "page" : null },
    avatar ? h("img", { class: "nav-avatar", src: avatar, alt: "" }) : icon ? h("img", { src: `assets/ui/${icon}.webp`, alt: "" }) : null, h("span", {}, label));
  nav.append(tab("Party", "#/party", r.view === "party", { icon: "icn_hero_party" }));
  const heroes = S.party.heroes.map((x, i) => x && [x, i]).filter(Boolean);
  if (heroes.length || (r.view === "hero" && isBench(r.idx))) {
    const group = h("div", { class: "nav-heroes" });
    heroes.forEach(([hero, i]) => group.append(tab(D.heroes[hero.id].name, `#/hero/${i}/${r.view === "hero" ? r.tab : "gear"}`, r.view === "hero" && r.idx === i,
      { avatar: `assets/heroes/${hero.id}.webp`, cls: "hero-tab-nav" })));
    if (r.view === "hero" && isBench(r.idx) && heroAt(r.idx)) {
      group.append(tab(D.heroes[heroAt(r.idx).id].name, location.hash, true, { avatar: `assets/heroes/${heroAt(r.idx).id}.webp`, cls: "hero-tab-nav bench-tab", title: "On the bench" }));
    }
    nav.append(group);
  }
  nav.append(tab("Summary", "#/summary", r.view === "summary", { icon: "icn_hero_resources_active" }));
  nav.append(tab("Community", "#/community", r.view === "community", { icon: "icn_hero_synergy_active" }));
  nav.append(tab("Import save", "#/saves", r.view === "saves", { icon: "icn_items" }));
  // keep the active tab visible when the row scrolls (narrow screens)
  requestAnimationFrame(() => nav.querySelector(".navtab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" }));

  const act = document.getElementById("build-actions");
  act.innerHTML = "";
  act.append(
    h("button", { class: "btn icon-btn", "data-act": "undo", onClick: undo }, h("span", { class: "bi" }, "↶"), h("span", { class: "bl" }, "Undo")),
    h("button", { class: "btn icon-btn", "data-act": "save", "data-compact": "1", onClick: saveBuild }, "Save"),
    h("button", { class: "btn icon-btn", onClick: shareBuild, title: "Copy a link that opens this exact party" }, h("span", { class: "bi" }, "🔗"), h("span", { class: "bl" }, "Share")),
    menuButton([h("span", { class: "bi" }, "☰"), h("span", { class: "bl" }, "Party")], [
      { icon: "✚", label: "New party", hint: "Start from an empty party", onClick: newPartyFlow },
      { icon: "📂", label: "Saved parties…", hint: "Open a party saved in this browser", onClick: openLoad },
      "-",
      { icon: "⤓", label: "Import code…", hint: "Paste a GQB1 code or share link", onClick: openImport },
      { icon: "⤒", label: "Export code…", hint: "Copy a code to give to someone", onClick: openExport },
      "-",
      { icon: "🎮", label: "Import game save…", hint: "Turn your real heroes into builds", onClick: () => go("#/saves") },
      { icon: "🖼", label: "Share as image…", hint: "A picture of the party for Reddit / Discord", onClick: () => shareImageDialog() },
      { icon: "⇄", label: "Compare builds…", hint: "Two parties side by side", onClick: () => go("#/compare") },
      { icon: "📖", label: "Encyclopedia", hint: "Every card, item, talent, rune and keyword", onClick: () => go("#/codex") },
      { icon: "📰", label: "What's new", hint: "Recent updates to the builder", onClick: () => go("#/changes") },
      "-",
      { icon: "🧩", label: "GordianQoL mod", hint: "Free quality-of-life mod for the game (opens GitHub)", onClick: openMod },
      { icon: "🐞", label: "Report a bug…", hint: "Opens a pre-filled GitHub issue", onClick: reportBug },
    ], { cls: "btn icon-btn", title: "Party: new, saved parties, import / export" }));
}

function newPartyFlow() {
  const apply = () => { S.party = newParty(); commit({ rerender: false }); go("#/party"); toast("New empty party"); };
  if (!isDirty()) return apply();
  let close;
  close = openModal("Start a new party?", h("div", {},
    h("p", {}, "The party you are editing has unsaved changes. You can undo this afterwards, or save first."),
    h("div", { class: "row" },
      h("button", { class: "btn gold", onClick: async () => { close(); await saveBuild(); apply(); } }, "Save, then start new"),
      h("button", { class: "btn", onClick: () => { close(); apply(); } }, "Start new without saving"),
      h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

export async function saveBuild() {
  if (!isDirty() || S.saving) return;
  if (!store.upsert(S.party)) return toast("Could not save (browser storage unavailable)");
  S.savedCache = null; store.setCurrent(S.party); S.lastSnap = JSON.stringify(S.party);
  if (S.party.publishedId) {
    S.saving = true; updateActionState();
    const meta = S.party.publishedMeta || {};
    try {
      // the post's title follows the party name (renaming the party renames the post)
      await API.updateBuild(S.party.publishedId, { title: S.party.name || meta.title, author: meta.author, description: meta.description,
        tags: meta.tags || {}, party: packParty(S.party), includeBench: meta.includeBench ?? true });
      S.party.publishedMeta = { ...meta, title: S.party.name || meta.title };
      store.upsert(S.party); S.savedCache = null; S.lastSnap = JSON.stringify(S.party);
      toast(`Saved — your community post “${S.party.name}” is updated`);
    } catch (e) {
      toast(`Saved in this browser, but the community post was not updated: ${e.message}`);
    } finally { S.saving = false; }
  } else toast(`Saved “${S.party.name}” in this browser`);
  updateActionState();
}

async function shareBuild() {
  const code = await encodeShare(packParty(S.party, { bench: false }));
  const url = `${location.origin}${location.pathname}#/party?b=${code}`;
  const input = h("input", { class: "share-input", value: url, readonly: true, onFocus: e => e.target.select() });
  openModal("Share party", h("div", { class: "share" },
    h("p", {}, "Anyone with this link sees this exact party: heroes, skill grids, talents and gear.",
      S.party.bench?.length ? h("span", { class: "muted" }, ` The ${S.party.bench.length} bench heroes are not in the link (use Export to pass on the whole roster).`) : null), input,
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: async () => {
      try { await navigator.clipboard.writeText(url); toast("Link copied"); } catch { input.select(); toast("Press Ctrl+C to copy"); }
    } }, "Copy link"), h("button", { class: "btn", onClick: () => shareImageDialog() }, "🖼 Share as image"), h("span", { class: "muted" }, `${code.length} characters`))));
  setTimeout(() => input.select(), 50);
}

// ---------------- export / import ----------------
async function openExport() {
  const party = packParty(S.party);
  const code = await encodeShare(party);
  const json = JSON.stringify({ app: "gordian-quest-party-builder", version: 1, party }, null, 2);
  const codeBox = h("textarea", { class: "code-box", rows: 4, readonly: true, onFocus: e => e.target.select() }, `GQB1:${code}`);
  const fname = (party.name || "party").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "party";
  openModal("Export party", h("div", { class: "share" },
    h("p", {}, "Give this code to another player — they paste it into ", h("b", {}, "Import"), ". It contains heroes, skill grids, talents, gear and plans",
      party.bench?.length ? `, plus the ${party.bench.length} bench heroes.` : "."),
    codeBox,
    h("div", { class: "row" },
      h("button", { class: "btn gold", onClick: async () => { try { await navigator.clipboard.writeText(codeBox.value); toast("Code copied"); } catch { codeBox.select(); toast("Press Ctrl+C to copy"); } } }, "Copy code"),
      h("button", { class: "btn", onClick: () => {
        const a = h("a", { href: URL.createObjectURL(new Blob([json], { type: "application/json" })), download: `${fname}.gqbuild.json` });
        document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      } }, "Download .json file"),
      h("span", { class: "muted" }, `${code.length} characters`))));
}

const validHero = x => x == null || (D.heroes[x.id] && x.grid && Array.isArray(x.grid.blocks) && x.grid.blocks.length
  && x.grid.blocks.every(b => Array.isArray(b.t) && b.t.length === 13 && Array.isArray(b.u)));
export function validParty(p) {
  if (!p || !Array.isArray(p.heroes)) return false;
  return p.heroes.every(validHero) && (p.bench == null || (Array.isArray(p.bench) && p.bench.every(x => x && validHero(x))));
}

/** Drop anything the current game data does not know (removed items/runes/talents/cards), clamp numbers. */
export const NOTE_MAX = 3000;
const cleanNote = v => (typeof v === "string" ? v.replace(/\r/g, "").slice(0, NOTE_MAX) : "");

/** Sanitize one hero build in place (also used for its frozen "as played" copy). */
function sanitizeHero(x, nested = false) {
  x.spec = Math.max(0, Math.min(3, x.spec | 0));
  x.level = Math.max(1, Math.min(100, x.level | 0 || 1));
  x.bonusSP = Math.max(0, x.bonusSP | 0);
  x.gear = x.gear || {};
  for (const [slot, piece] of Object.entries(x.gear)) {
    const it = piece && D.items[piece.item];
    if (!it || !it.slots.includes(slot)) { delete x.gear[slot]; continue; }
    piece.tier = Math.max(1, Math.min(5, piece.tier | 0 || 5));
    piece.mods = (piece.mods || []).filter(m => !m || D.affixes[m.id]);
    piece.innate = piece.innate || [];
    piece.sockets = (piece.sockets || []).slice(0, 3);
    piece.sockets.forEach(s => { if (s.r && !D.runes[s.r]) delete s.r; });
  }
  for (const b of x.grid.blocks) {
    b.c = b.c || {};
    for (const [n, v] of Object.entries(b.c)) if (!D.talents[v] && !D.cards[v] && !["str", "dex", "int", "other"].includes(v)) delete b.c[n];
  }
  x.deck = (x.deck || []).filter(c => c && D.cards[c.id]).slice(0, 80)
    .map(c => ({ id: c.id, rank: Math.max(1, Math.min(6, c.rank | 0 || 1)), mastered: !!c.mastered, ...(c.off ? { off: true } : {}),
      ...(c.mastered && c.mi === 1 ? { mi: 1 } : {}),
      ...(Array.isArray(c.x) && c.x.some(m => D.mastery?.mods?.[m]) ? { x: c.x.filter(m => D.mastery?.mods?.[m]).slice(0, 6) } : {}) }));
  x.synergy = (Array.isArray(x.synergy) ? x.synergy : []).filter(id => typeof id === "string" && D.cards[id]).slice(0, 3);
  if (!x.synergy.length) delete x.synergy;
  x.itemOff = (Array.isArray(x.itemOff) ? x.itemOff : []).filter(sl => typeof sl === "string" && x.gear[sl]);
  if (!x.itemOff.length) delete x.itemOff;
  delete x.fromSave; delete x.specGuessed;
  if (x.plan) {
    x.plan.talents = (x.plan.talents || []).filter(t => D.talents[t]);
    x.plan.cards = (x.plan.cards || []).filter(c => D.cards[c]);
  }
  if (x.runBonus && typeof x.runBonus === "object") {
    const rb = {};
    for (const k of ["str", "dex", "int", "hp", "init", "sp", "physical", "fire", "cold", "lightning", "chaos"]) {
      const v = Number(x.runBonus[k]);
      if (v && isFinite(v)) rb[k] = Math.max(-50, Math.min(100, k === "sp" ? Math.round(v * 100) / 100 : Math.round(v)));
    }
    if (Object.keys(rb).length) x.runBonus = rb; else delete x.runBonus;
  } else delete x.runBonus;
  if (nested) { delete x.asPlayed; delete x.notes; return x; }
  x.notes = cleanNote(x.notes); if (!x.notes) delete x.notes;
  if (x.asPlayed) {
    if (x.asPlayed.id === x.id && validHero(x.asPlayed)) sanitizeHero(x.asPlayed, true); else delete x.asPlayed;
  }
  return x;
}

export function sanitizeParty(p) {
  p.name = String(p.name || "Imported party").slice(0, 80);
  p.heroes = [0, 1, 2].map(i => p.heroes[i] || null);
  const inTeam = new Set(p.heroes.filter(Boolean).map(x => x.id));
  const seen = new Set();
  p.bench = (Array.isArray(p.bench) ? p.bench : []).filter(x => x && D.heroes[x.id] && !inTeam.has(x.id) && !seen.has(x.id) && seen.add(x.id)).slice(0, BENCH_MAX);
  if (!p.bench.length) delete p.bench;
  for (const x of [...p.heroes, ...(p.bench || [])]) if (x) sanitizeHero(x);
  p.teamNote = cleanNote(p.teamNote); if (!p.teamNote) delete p.teamNote;
  if (p.publishedId != null && typeof p.publishedId !== "string") delete p.publishedId;
  if (!p.publishedId || typeof p.publishedMeta !== "object") delete p.publishedMeta;
  if (p.basedOn && typeof p.basedOn === "object") {
    p.basedOn = { id: String(p.basedOn.id || "").slice(0, 64), title: String(p.basedOn.title || "").slice(0, 80), author: String(p.basedOn.author || "Anonymous").slice(0, 40) };
    if (!p.basedOn.title) delete p.basedOn;
  } else delete p.basedOn;
  return p;
}

/** Copy for sharing/publishing: drop local-only fields and "as played" copies that are identical to the build. */
export function packParty(p, { bench = true } = {}) {
  const c = JSON.parse(JSON.stringify(p));
  delete c.uid; delete c.saved; delete c.publishedId; delete c.publishedMeta;
  if (!bench) delete c.bench;
  for (const x of [...c.heroes, ...(c.bench || [])]) if (x?.asPlayed && sameBuild(x)) delete x.asPlayed;
  return c;
}

export async function parseImport(text) {
  text = text.trim();
  if (!text) throw new Error("Nothing to import");
  if (text.startsWith("{")) {
    const o = JSON.parse(text);
    return o.party || o;
  }
  const m = text.match(/[?&]b=([\w-]+)/) || text.match(/^GQB1:([\w-]+)$/) || text.match(/^([zj][\w-]{20,})$/);
  if (!m) throw new Error("Not a build code, share link or .json build");
  return decodeShare(m[1]);
}

function openImport() {
  let close;
  const ta = h("textarea", { class: "code-box", rows: 5, placeholder: "Paste a build code (GQB1:…) or a share link" });
  const err = h("div", { class: "warn small" });
  const doImport = async asNew => {
    try {
      const p = await parseImport(ta.value);
      if (!validParty(p)) throw new Error("This build does not look valid for this version of the builder");
      sanitizeParty(p);
      delete p.saved;
      if (asNew) delete p.uid;
      S.party = p; commit({ rerender: false }); close(); go("#/party"); toast(`Imported “${p.name || "party"}”`);
    } catch (e) { err.textContent = e.message; }
  };
  close = openModal("Import party", h("div", { class: "share" },
    ta, err,
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: () => doImport(true) }, "Import"),
      h("span", { class: "muted small" }, "Replaces the party you are editing (save it first to keep it)."))));
  setTimeout(() => ta.focus(), 50);
}

function openLoad() {
  const list = store.list();
  const body = h("div", { class: "load-list" });
  let close;
  const draw = () => {
    body.innerHTML = "";
    const l = store.list();
    if (!l.length) body.append(h("p", { class: "muted" }, "No saved parties yet. Use Save to keep the current party in this browser."));
    l.forEach(p => body.append(h("div", { class: "load-row" },
      h("div", { class: "load-heroes" }, p.heroes.map(x => x ? h("img", { src: `assets/heroes/${x.id}.webp`, alt: "" }) : h("span", { class: "empty-dot" }))),
      h("div", { class: "load-name" }, h("b", {}, p.name), h("span", { class: "muted" }, new Date(p.saved).toLocaleString())),
      h("button", { class: "btn", onClick: () => { S.party = JSON.parse(JSON.stringify(p)); commit({ rerender: false }); close(); go("#/party"); } }, "Open"),
      h("button", { class: "btn danger", onClick: () => { store.remove(p.uid); draw(); } }, "Delete"))));
    body.append(h("div", { class: "row" }, h("button", { class: "btn", onClick: () => {
      S.party = newParty(); commit({ rerender: false }); close(); go("#/party");
    } }, "Start a new party")));
  };
  draw();
  close = openModal("Saved parties", body);
  void list;
}

async function boot() {
  const view = document.getElementById("view");
  view.append(h("div", { class: "loading" }, "Loading game data…"));
  try {
    await loadData();
  } catch (e) {
    view.innerHTML = "";
    view.append(h("div", { class: "loading error" }, `Could not load data (${e.message}). Serve this folder over HTTP, e.g. “python3 tools/serve.py” from the project folder.`));
    return;
  }
  const shared = location.hash.match(/[?&]b=([\w-]+)/);
  if (shared) {
    try {
      const sp = await decodeShare(shared[1]);
      if (!validParty(sp)) throw new Error("invalid");
      S.party = sanitizeParty(sp);
      toast("Loaded shared party");
      history.replaceState(null, "", "#/party");
    } catch { toast("That share link is invalid"); }
  }
  if (!S.party) S.party = store.current() || newParty();
  resetHistory();
  addEventListener("keydown", e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); saveBuild(); return; }
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z") return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;   // let fields undo their own typing
    e.preventDefault(); undo();
  });
  addEventListener("hashchange", async () => {
    const m = location.hash.match(/[?&]b=([\w-]+)/);
    if (m) {
      try {
        const sp = await decodeShare(m[1]);
        if (!validParty(sp)) throw new Error("invalid");
        S.party = sanitizeParty(sp); store.setCurrent(S.party); toast("Loaded shared party");
      }
      catch { toast("That share link is invalid"); }
      history.replaceState(null, "", "#/party");
    }
    render();
  });
  addEventListener("beforeunload", () => store.setCurrent(S.party));
  watchForUpdates();
  keywordHover();
  setupFooter();
  setupAnalytics();
  fetchVersion().then(v => { S.version = v; });
  render();
}
boot();

// ---------------- "a newer version is available" ----------------
// version.json is rewritten by tools/stamp_version.py; an open page compares it with the version it started with.
async function fetchVersion() {
  try { const r = await fetch(`version.json?t=${Date.now()}`, { cache: "no-store" }); return r.ok ? (await r.json()).v : null; } catch { return null; }
}
async function watchForUpdates() {
  const mine = await fetchVersion();
  if (!mine) return;
  const check = async () => {
    const latest = await fetchVersion();
    if (!latest || latest === mine || document.getElementById("update-bar")) return;
    document.body.append(h("div", { id: "update-bar" },
      h("span", {}, "A newer version of the builder is available."),
      h("button", { class: "btn gold", onClick: () => { store.setCurrent(S.party); location.reload(); } }, "Reload"),
      h("span", { class: "muted small" }, "Your party is kept.")));
  };
  addEventListener("focus", check);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
  setInterval(check, 120000);
}

// ---------------- keyword tooltips: hover (or focus) a highlighted keyword in any card text ----------------
function keywordHover() {
  const tipFor = el => {
    const k = el.dataset.kw, K = D.keywords?.[k];
    if (!K) return null;
    return h("div", { class: "kw-tip" }, h("div", { class: "tt-head" }, K.name), h("div", { class: "tt-body", html: richText(K.desc || "", { "{0}": "X" }) }));
  };
  const over = e => {
    const el = e.target.closest?.(".kw[data-kw]");
    if (!el || el.closest("#tooltip")) return;
    const t = tipFor(el);
    if (t) { e.stopPropagation(); showTip(t, e.type === "focusin" ? { clientX: el.getBoundingClientRect().right, clientY: el.getBoundingClientRect().bottom } : e); }
  };
  document.addEventListener("mouseover", over);
  document.addEventListener("focusin", over);
  document.addEventListener("mouseout", e => { if (e.target.closest?.(".kw[data-kw]") && !e.relatedTarget?.closest?.(".kw[data-kw]")) hideTip(); });
  document.addEventListener("focusout", e => { if (e.target.closest?.(".kw[data-kw]")) hideTip(); });
}

// ---------------- bug reports (GitHub) and footer links ----------------
const repoUrl = () => (CONFIG.githubRepo ? `https://github.com/${CONFIG.githubRepo}` : null);
// GordianQoL: the companion quality-of-life mod for the game (same author)
const MOD_URL = "https://github.com/B-Man-AltF4/GordianQoL";
const openMod = () => window.open(MOD_URL, "_blank", "noopener");
export function reportBug() {
  const heroes = [...S.party.heroes, ...(S.party.bench || [])].filter(Boolean).map(x => `${D.heroes[x.id]?.name} Lv${x.level}`).join(", ") || "none";
  const body = [
    "**What happened?**", "", "", "**What did you expect?**", "", "", "**Steps to reproduce**", "1. ", "",
    "---", `Page: \`${location.hash || "#/party"}\``, `Version: \`${S.version || "dev"}\``, `Browser: \`${navigator.userAgent}\``,
    `Screen: \`${innerWidth}×${innerHeight}\``, `Party heroes: ${heroes}`,
    "", "_Tip: attach a screenshot, and if a party is involved, paste its Export code (☰ Party → Export code)._",
  ].join("\n");
  const title = `[Bug] `;
  if (repoUrl()) {
    window.open(`${repoUrl()}/issues/new?labels=bug&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`, "_blank", "noopener");
    return;
  }
  const ta = h("textarea", { class: "code-box", rows: 10, readonly: true }, body);
  openModal("Report a bug", h("div", { class: "share" },
    h("p", {}, "This copy of the site has no GitHub repository configured yet. Copy the details below and send them to the site owner."), ta,
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: async () => { try { await navigator.clipboard.writeText(body); toast("Copied"); } catch { ta.select(); } } }, "Copy details"))));
}

function setupFooter() {
  const f = document.querySelector(".site-footer");
  if (!f) return;
  f.append(h("span", { class: "footer-links" },
    repoUrl() ? h("a", { href: repoUrl(), target: "_blank", rel: "noopener" }, "GitHub — source, issues & known limitations") : null,
    h("a", { href: "#/changes", class: "whats-new" }, "📰 What's new"),
    h("button", { class: "dc-link", onClick: reportBug }, "🐞 Report a bug"),
    h("a", { href: "#/codex" }, "Encyclopedia"),
    h("a", { href: MOD_URL, target: "_blank", rel: "noopener", title: "Free quality-of-life mod for Gordian Quest" }, "🧩 GordianQoL mod"),
    CONFIG.goatcounter ? h("span", { class: "muted" }, "Anonymous visit counts (no cookies)") : null));
  hasUnseenChanges().then(unseen => { if (unseen && !location.hash.startsWith("#/changes")) f.querySelector(".whats-new")?.append(h("span", { class: "new-dot", title: "New updates" })); });
}

// ---------------- privacy-friendly visit counts (GoatCounter, only if configured) ----------------
function setupAnalytics() {
  if (!CONFIG.goatcounter || !/^[a-z0-9-]+$/i.test(CONFIG.goatcounter)) return;
  window.goatcounter = { no_onload: true };
  const sc = document.createElement("script");
  sc.async = true; sc.src = "https://gc.zgo.at/count.js";
  sc.dataset.goatcounter = `https://${CONFIG.goatcounter}.goatcounter.com/count`;
  const count = () => window.goatcounter?.count?.({ path: (location.hash.split("?")[0].replace(/\/\d+(\/|$)/, "/n$1") || "#/party") });
  sc.onload = count;
  document.head.append(sc);
  addEventListener("hashchange", () => count());
}
