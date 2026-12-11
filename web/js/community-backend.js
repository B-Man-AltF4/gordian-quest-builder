// Community storage: Supabase (shared) when configured in config.js, otherwise LOCAL (this browser only).
import { CONFIG } from "../config.js";
import { assertClean } from "./moderation.js";

const LS = { votes: "gqb.votes.v1", builds: "gqb.mybuilds.v1", auth: "gqb.sb.auth.v1", reports: "gqb.reports.v1", comments: "gqb.comments.v1" };
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

export const shared = !!(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
export const mode = shared ? "shared" : "local";
/** Time of this browser's last publish/update/delete, so the community list knows to reload. */
export let lastWrite = 0;
const wrote = () => { lastWrite = Date.now(); };

// ---------------- Supabase REST (no SDK) ----------------
async function token() {
  let a = read(LS.auth, null);
  const now = Date.now() / 1000;
  const call = (path, body) => fetch(`${CONFIG.supabaseUrl}/auth/v1/${path}`, {
    method: "POST", headers: { apikey: CONFIG.supabaseAnonKey, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then(r => r.ok ? r.json() : Promise.reject(Object.assign(new Error(`auth ${r.status}`), { status: r.status })));
  if (a && a.expires_at - 60 > now) return a.access_token;
  // This anonymous identity is what owns the builds published from this browser (only it can edit/delete them).
  // Never replace it on a network hiccup: only start a new identity if the server says the old one is gone.
  if (a?.refresh_token) {
    try { a = await call("token?grant_type=refresh_token", { refresh_token: a.refresh_token }); }
    catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 403) a = null;
      else throw new Error("could not reach the community server — try again in a moment");
    }
  }
  if (!a?.access_token) a = await call("signup", {});           // anonymous sign-in (new identity)
  a.expires_at = a.expires_at || now + (a.expires_in || 3600);
  write(LS.auth, a);
  return a.access_token;
}
async function rest(path, { method = "GET", body, prefer } = {}) {
  const headers = { apikey: CONFIG.supabaseAnonKey, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const r = await fetch(`${CONFIG.supabaseUrl}/rest/v1/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) {
    const body = await r.text();
    const msg = (() => { try { return JSON.parse(body).message; } catch { return null; } })();
    throw new Error(msg || `${method} ${path}: ${r.status}`);
  }
  // "Prefer: return=minimal" answers 201/204 with an empty body — only parse when there is something to parse
  const text = await r.text();
  return text ? JSON.parse(text) : null;
}
const myId = () => { const a = read(LS.auth, null); try { return JSON.parse(atob(a.access_token.split(".")[1])).sub; } catch { return null; } };

// ---------------- API ----------------
/** -> { [buildId]: { score, votes, mine } } */
export async function getVotes() {
  const local = read(LS.votes, {});
  if (!shared) {
    const out = {};
    for (const [id, v] of Object.entries(local)) out[id] = { score: v, votes: 1, mine: v };
    return out;
  }
  const [totals, mine] = await Promise.all([rest("vote_totals?select=build_id,score,votes"),
    token().then(() => rest(`votes?select=build_id,value&voter=eq.${myId()}`))]);
  const out = {};
  totals.forEach(t => (out[t.build_id] = { score: t.score, votes: t.votes, mine: 0 }));
  mine.forEach(m => { (out[m.build_id] ||= { score: 0, votes: 0 }).mine = m.value; });
  return out;
}

/** value: 1, -1 or 0 (remove) */
export async function vote(buildId, value) {
  if (!shared) {
    const v = read(LS.votes, {});
    if (value) v[buildId] = value; else delete v[buildId];
    write(LS.votes, v);
    return;
  }
  if (!value) await rest(`votes?build_id=eq.${encodeURIComponent(buildId)}&voter=eq.${myId()}`, { method: "DELETE" });
  else await rest("votes?on_conflict=build_id,voter", { method: "POST", body: { build_id: buildId, value }, prefer: "resolution=merge-duplicates,return=minimal" });
}

/** Who can see a published build. The database enforces it (row-level security), not just the website. */
export const VISIBILITY = {
  public: { icon: "🌍", label: "Public", hint: "Listed in Community for everyone" },
  unlisted: { icon: "🔗", label: "Link only", hint: "Not listed — only people you give the link to can open it" },
  private: { icon: "🔒", label: "Private", hint: "Only you (this browser) can see it" },
};
const cleanVis = v => (VISIBILITY[v] ? v : "public");

/** Player-published builds -> [{id, title, author, description, heroes, data, created_at, visibility, mine}]:
 *  everyone's public builds plus all of mine (link-only and private ones are only ever returned to their author). */
export async function listPlayerBuilds() {
  if (!shared) return read(LS.builds, []).map(b => ({ ...b, visibility: cleanVis(b.visibility), mine: true }));
  await token();
  const me = myId();
  const rows = await rest("builds?select=*&order=created_at.desc&limit=300");
  return rows.map(r => ({ ...r, visibility: cleanVis(r.visibility), mine: r.author_id === me }));
}

/** One build by its link (public, link-only, or my own) -> build with {score, votes, comments}, or null. */
export async function getBuild(id) {
  if (!shared) { const b = read(LS.builds, []).find(x => x.id === id); return b ? { ...b, visibility: cleanVis(b.visibility), mine: true } : null; }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  await token();
  const r = await rest("rpc/get_build", { method: "POST", body: { bid: id } });
  return r ? { ...r, visibility: cleanVis(r.visibility), mine: r.author_id === myId() } : null;
}

/** Change who can see one of my builds. Votes, comments and the link stay. */
export async function setVisibility(id, visibility) {
  visibility = cleanVis(visibility);
  if (!shared) {
    const l = read(LS.builds, []); const b = l.find(x => x.id === id);
    if (!b) throw new Error("build not found");
    b.visibility = visibility; write(LS.builds, l); wrote(); return;
  }
  const r = await rest(`builds?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: { visibility }, prefer: "return=representation" });
  if (!r?.length) throw new Error("you can only change your own builds");
  wrote();
}

/** Link that opens one published build. */
export const buildLink = id => `${location.origin}${location.pathname}#/community?build=${id}`;

const TAG_VALUES = {
  complexity: ["Beginner", "Intermediate", "Advanced"],
  modes: ["Campaign", "Adventure Mode", "Realm: Quick Run", "Realm: Endless Run", "Realm: Daily Challenge", "Realm: Nightmare", "Realm: Solo", "PvP"],
  difficulty: ["Easy", "Normal", "Hard", "Nightmare", "Torment"],
};
export function cleanTags(t = {}) {
  return {
    complexity: TAG_VALUES.complexity.includes(t.complexity) ? t.complexity : null,
    modes: (t.modes || []).filter(m => TAG_VALUES.modes.includes(m)),
    difficulty: (t.difficulty || []).filter(d => TAG_VALUES.difficulty.includes(d)),
    ...(t.progress ? { progress: cleanProgress(t.progress) } : {}),
  };
}
function cleanProgress(p) {
  const num = (v, max) => (typeof v === "number" && isFinite(v) ? Math.max(0, Math.min(max, Math.round(v * 10) / 10)) : null);
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : null);
  return {
    where: str(p.where, 60), act: num(p.act, 4), hardcore: !!p.hardcore, hours: num(p.hours, 100000), battles: num(p.battles, 1e6),
    actsCleared: (p.actsCleared || []).filter(a => [1, 2, 3, 4].includes(a)), completion: num(p.completion, 100), renown: num(p.renown, 1e7),
    cards: str(p.cards, 12), items: str(p.items, 12), fromSave: true,
  };
}

export const MAX_BUILD_JSON = 140000;   // characters of JSON; the database refuses builds whose jsonb is 150 KB or more

/** includeBench: true = the whole bench, false = none, or an array of the bench hero ids to publish (the rest stay private). */
const checkBuildText = (title, author, description, data) =>
  assertClean([title, author, description, data.teamNote, ...[...(data.heroes || []), ...(data.bench || [])].map(h => h?.notes)].filter(Boolean).join(" \n "), { what: "title, name or notes" });

function pickBench(data, includeBench) {
  if (Array.isArray(includeBench)) data.bench = (data.bench || []).filter(x => x && includeBench.includes(x.id));
  else if (!includeBench) delete data.bench;
  if (!data.bench?.length) delete data.bench;
}

export async function publishBuild({ title, author, description, party, tags, includeBench = false, visibility = "public" }) {
  const data = { ...party }; delete data.uid; delete data.saved;
  checkBuildText(title, author, description, data);
  pickBench(data, includeBench);
  if (JSON.stringify(data).length > MAX_BUILD_JSON) throw new Error("this build is too large to publish — try with fewer bench heroes");
  const ids = [...data.heroes, ...(data.bench || [])].filter(Boolean).map(h => h.id);
  const row = { title, author: author || "Anonymous", description: description || "", heroes: ids, data, tags: cleanTags(tags), visibility: cleanVis(visibility) };
  if (!shared) {
    const l = read(LS.builds, []);
    if (l.length >= 25) throw new Error("build limit reached: 25 builds per player (delete one first)");
    const b = { ...row, id: "local-" + Math.random().toString(36).slice(2, 10), created_at: new Date().toISOString() };
    l.unshift(b); write(LS.builds, l); wrote();
    return b.id;
  }
  const r = await rest("builds", { method: "POST", body: row, prefer: "return=representation" });
  wrote();
  return r[0]?.id;
}

/** Update one of my own published builds (title, description, tags, party). Votes are kept. */
export async function updateBuild(id, { title, author, description, party, tags, includeBench = false, visibility }) {
  const data = { ...party }; delete data.uid; delete data.saved; delete data.publishedId;
  checkBuildText(title, author, description, data);
  pickBench(data, includeBench);
  if (JSON.stringify(data).length > MAX_BUILD_JSON) throw new Error("this build is too large to publish — try with fewer bench heroes");
  const ids = [...data.heroes, ...(data.bench || [])].filter(Boolean).map(h => h.id);
  const patch = { title, author: author || "Anonymous", description: description || "", heroes: ids, data, tags: cleanTags(tags),
    ...(visibility ? { visibility: cleanVis(visibility) } : {}) };
  if (!shared) {
    const l = read(LS.builds, []);
    const i = l.findIndex(b => b.id === id);
    if (i < 0) throw new Error("build not found");
    l[i] = { ...l[i], ...patch, updated_at: new Date().toISOString() };
    write(LS.builds, l); wrote();
    return id;
  }
  const r = await rest(`builds?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: patch, prefer: "return=representation" });
  if (!r?.length) throw new Error("you can only edit your own builds");
  wrote();
  return id;
}

export async function deleteBuild(id) {
  if (!shared) { write(LS.builds, read(LS.builds, []).filter(b => b.id !== id)); const v = read(LS.votes, {}); delete v[id]; write(LS.votes, v); wrote(); return; }
  const r = await rest(`builds?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=representation" });
  if (!r?.length) throw new Error("only the browser that published a build can delete it");
  wrote();
}

// ---------------- reports (moderation) ----------------
export const REPORT_REASONS = [["spam", "Spam or advertising"], ["offensive", "Offensive or abusive"], ["broken", "Broken or fake build"], ["other", "Something else"]];
/** Report a build or comment. 3 reports from different people hide it for everyone (enforced by the database). */
export async function report(targetType, targetId, reason, note = "") {
  note = String(note || "").slice(0, 300);
  const mine = read(LS.reports, {});
  mine[`${targetType}:${targetId}`] = reason;          // remembered locally either way: reported items are hidden for you at once
  write(LS.reports, mine);
  if (!shared || String(targetId).startsWith("local-")) { wrote(); return; }
  try {
    await rest("reports", { method: "POST", body: { target_type: targetType, target_id: targetId, reason, note }, prefer: "return=minimal" });
  } catch (e) { if (!/duplicate/i.test(e.message)) throw e; }
  wrote();
}
export const reportedByMe = (targetType, targetId) => !!read(LS.reports, {})[`${targetType}:${targetId}`];

// ---------------- comments ----------------
export async function commentCounts() {
  if (!shared) { const all = read(LS.comments, {}); return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, v.length])); }
  const rows = await rest("comment_counts?select=build_id,comments");
  return Object.fromEntries(rows.map(r => [r.build_id, r.comments]));
}
export async function listComments(buildId) {
  if (!shared) return (read(LS.comments, {})[buildId] || []).map(c => ({ ...c, mine: true }));
  await token();
  const me = myId();
  // through get_build's sibling so comments on link-only builds can be read by people who have the link
  const rows = await rest("rpc/build_comments", { method: "POST", body: { bid: buildId } });
  return rows.map(r => ({ ...r, mine: r.author_id === me }));
}
export async function addComment(buildId, author, body) {
  body = String(body || "").trim(); author = String(author || "").trim().slice(0, 40) || "Anonymous";
  if (!body) throw new Error("write something first");
  if (body.length > 1000) throw new Error("comments are limited to 1000 characters");
  assertClean(author + " " + body, { links: false, what: "comment" });
  if (!shared) {
    const all = read(LS.comments, {});
    (all[buildId] ||= []).push({ id: "local-" + Math.random().toString(36).slice(2, 10), build_id: buildId, author, body, created_at: new Date().toISOString() });
    write(LS.comments, all); wrote(); return;
  }
  await rest("comments", { method: "POST", body: { build_id: buildId, author, body }, prefer: "return=minimal" });
  wrote();
}
export async function deleteComment(buildId, id) {
  if (!shared) { const all = read(LS.comments, {}); all[buildId] = (all[buildId] || []).filter(c => c.id !== id); write(LS.comments, all); wrote(); return; }
  const r = await rest(`comments?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", prefer: "return=representation" });
  if (!r?.length) throw new Error("you can only delete your own comments, or comments on your own build");
  wrote();
}
