// Hero "Notes" tab: how to pilot the hero, and the as-played vs improved comparison.
import { D } from "../data.js";
import { h, openModal, toast } from "../dom.js";
import { S, heroAt, commit, NOTE_MAX } from "../app.js";
import { heroDiff, sameBuild } from "../compare.js";

/** Read-only comparison block (also used on community cards and the summary). */
export function diffView(hero, { compact = false } = {}) {
  const d = heroDiff(hero);
  if (!d || !d.changed) return null;
  const rows = d.stats.map(([l, a, b]) => {
    const better = typeof a === "number" && typeof b === "number" ? (l === "Minimum deck size" ? b < a : b > a) : null;
    return h("tr", {}, h("td", {}, l), h("td", { class: "num" }, a), h("td", { class: "arrow" }, "→"),
      h("td", { class: "num " + (better == null ? "" : better ? "up" : "down") }, b));
  });
  return h("div", { class: "diff-view" + (compact ? " compact" : "") },
    h("ul", { class: "diff-lines" }, d.lines.map(l => h("li", { class: "dl-" + l.kind }, l.text))),
    rows.length ? h("table", { class: "diff-stats" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "As played"), h("th", {}), h("th", {}, "Improved"))),
      h("tbody", {}, rows)) : null);
}

export function renderNotes(idx) {
  const hero = heroAt(idx);
  const name = D.heroes[hero.id].name;
  const note = h("textarea", { class: "note-box", rows: 9, maxlength: NOTE_MAX,
    placeholder: `How do you play ${name}? Opening turns, key combos, what to draw for, which cards to upgrade first, positioning, what to avoid…`,
    onInput: e => { hero.notes = e.target.value; commit({ rerender: false }); } });
  note.value = hero.notes || "";

  let cmp;
  if (!hero.asPlayed) {
    cmp = h("div", {},
      h("p", { class: "muted" }, "Show how this build could be better: mark the current build as the one you actually play, then edit gear, grid or talents. The changes and the stat difference appear here and travel with Export, Share and community posts."),
      h("button", { class: "btn gold", onClick: () => { const { notes, ...cur } = hero; void notes; hero.asPlayed = JSON.parse(JSON.stringify(cur)); commit(); toast("Marked as played — now edit freely"); } },
        "Mark this as my played build"));
  } else if (sameBuild(hero)) {
    cmp = h("div", {},
      h("p", {}, h("b", {}, "This is the build as played."), " Edit its gear, skill grid or talents to show an improved version — e.g. the item or talent you would take if you had it. The comparison appears here."),
      h("button", { class: "btn", onClick: () => { delete hero.asPlayed; commit(); } }, "Forget the played build"));
  } else {
    cmp = h("div", {},
      h("p", { class: "muted" }, "Your edits compared to the build as played. Others see this on your community post."),
      diffView(hero),
      h("div", { class: "row" },
        h("button", { class: "btn", onClick: () => confirmThen("Revert to the played build?", "Your edits to this hero are discarded.", () => {
          const keep = { notes: hero.notes, asPlayed: hero.asPlayed };
          const fresh = JSON.parse(JSON.stringify(hero.asPlayed));
          for (const k of Object.keys(hero)) delete hero[k];
          Object.assign(hero, fresh, keep); if (!hero.notes) delete hero.notes; commit(); toast("Reverted to the played build");
        }) }, "Revert to played"),
        h("button", { class: "btn", onClick: () => confirmThen("Make this the played build?", "The current build becomes the new 'as played' baseline.", () => {
          const { notes, asPlayed, ...cur } = hero; void notes; void asPlayed; hero.asPlayed = JSON.parse(JSON.stringify(cur)); commit();
        }) }, "Set current as played")));
  }
  return h("div", { class: "notes-view" },
    h("div", { class: "panel pad" }, h("h3", {}, `How to pilot ${name}`), note,
      h("div", { class: "muted small" }, "Shown on the Summary, in Export/Share codes and on community posts.",
        S.party.teamNote ? "" : " The team plan (how the three work together) is on the Party page.")),
    h("div", { class: "panel pad" }, h("h3", {}, "As played vs improved"), cmp));
}

function confirmThen(title, text, fn) {
  let close;
  close = openModal(title, h("div", {}, h("p", {}, text), h("div", { class: "row" },
    h("button", { class: "btn gold", onClick: () => { close(); fn(); } }, "Yes"), h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}
