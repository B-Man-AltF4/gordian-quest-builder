// "What's new" page (#/changes): player-facing update notes from data/changelog.json (newest first).
import { h } from "../dom.js";
import { commit } from "../app.js";

const SEEN_KEY = "gqb.changesSeen";
let LOG = null, loading = null;

export async function loadChangelog() {
  if (LOG) return LOG;
  loading ||= fetch("data/changelog.json", { cache: "no-store" }).then(r => (r.ok ? r.json() : [])).catch(() => []).then(l => (LOG = l));
  return loading;
}
const latestKey = log => (log[0] ? `${log[0].date}|${log[0].title}` : "");
/** True when there is an update this browser has not opened yet. */
export async function hasUnseenChanges() {
  const log = await loadChangelog();
  try { return !!log.length && localStorage.getItem(SEEN_KEY) !== latestKey(log); } catch { return false; }
}

export function renderChangelog() {
  if (!LOG) { loadChangelog().then(() => commit()); return h("section", { class: "changes" }, h("div", { class: "loading" }, "Loading…")); }
  try { localStorage.setItem(SEEN_KEY, latestKey(LOG)); } catch { /* private mode */ }
  document.querySelectorAll(".new-dot").forEach(d => d.remove());
  const fmt = d => new Date(d + "T12:00:00").toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  return h("section", { class: "changes" },
    h("div", { class: "frame changes-head" }, h("h2", {}, "What's new"),
      h("p", { class: "muted" }, "Updates to the builder, newest first. Found a problem? Use ", h("b", {}, "🐞 Report a bug"), " at the bottom of the page.")),
    LOG.map((e, i) => h("article", { class: "change panel" + (i === 0 ? " latest" : "") },
      h("div", { class: "change-head" }, h("h3", {}, e.title), h("time", { class: "muted small", datetime: e.date }, fmt(e.date)), i === 0 ? h("span", { class: "tag cx easy" }, "Latest") : null),
      h("ul", {}, (e.items || []).map(t => h("li", {}, t))))));
}
