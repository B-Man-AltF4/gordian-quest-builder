// "Import game save": read save files locally, pick a slot, preview heroes + progress, open in builder or publish.
import { D, art, specName } from "../data.js";
import { h, img, openModal, toast } from "../dom.js";
import { S, commit, go, validParty, sanitizeParty, packParty } from "../app.js";
import { groupSlots, parseSlot, partyFromSession, progressTags, playedHeroes, MAX_FILE_BYTES } from "../saveimport.js";
import * as API from "../community-backend.js";
import { visibilityPicker, benchPicker } from "./publishopts.js";

const UI = { slots: null, parsed: {}, chosen: null, session: 0, picks: null, busy: false, ignored: [], bench: true };

/** Big drop target: drop save files or the whole folder, or use the two buttons. */
function dropZone(pickFiles, pickFolder) {
  const zone = h("div", { class: "drop-zone", tabindex: "0", role: "button", "aria-label": "Drop your save files or folder here, or press Enter to select files",
    onClick: e => { if (!e.target.closest("button")) pickFiles.click(); },
    onKeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickFiles.click(); } },
    onDragenter: e => { e.preventDefault(); zone.classList.add("over"); },
    onDragover: e => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; zone.classList.add("over"); },
    onDragleave: e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove("over"); },
    onDrop: async e => { e.preventDefault(); zone.classList.remove("over"); load(await filesFromDrop(e.dataTransfer)); } },
    h("div", { class: "dz-icon", "aria-hidden": "true" }, "📂"),
    h("div", { class: "dz-title" }, "Drag your save files or the ", h("code", {}, "Default"), " folder here"),
    h("div", { class: "muted small" }, "or"),
    h("div", { class: "row dz-buttons" },
      h("button", { class: "btn gold", onClick: () => pickFiles.click() }, "Select save files…"),
      h("button", { class: "btn", onClick: () => pickFolder.click() }, "Select the whole folder…")),
    h("div", { class: "muted small" }, "Files look like ", h("code", {}, "Profile0000.autosave"), ", ", h("code", {}, "Campaign0000.autosave"), ", ", h("code", {}, "Realm0000.autosave"), " — select all of them."));
  return zone;
}

/** Files from a drag-and-drop: plain files, or every file inside dropped folders (any depth). */
async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])].map(it => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(dt.files || [])];
  const out = [];
  const walk = async (entry, depth = 0) => {
    if (entry.isFile) { out.push(await new Promise((res, rej) => entry.file(res, rej))); return; }
    if (!entry.isDirectory || depth > 4) return;
    const reader = entry.createReader();
    for (;;) {   // readEntries returns results in batches
      const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) await walk(e, depth + 1);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

export function renderSaves() {
  const pickFolder = h("input", { type: "file", webkitdirectory: true, multiple: true, hidden: true, onChange: e => { const f = [...e.target.files]; e.target.value = ""; load(f); } });
  const pickFiles = h("input", { type: "file", multiple: true, accept: ".autosave", hidden: true, onChange: e => { const f = [...e.target.files]; e.target.value = ""; load(f); } });
  const copyBtn = text => h("button", { class: "btn small copy-btn", title: "Copy this path", onClick: async e => {
    try { await navigator.clipboard.writeText(text); toast("Path copied — paste it into your file browser"); } catch { toast("Select the path and press Ctrl+C"); }
    e.currentTarget.blur();
  } }, "Copy");
  const path = (label, text, note) => h("div", { class: "save-path" }, h("b", {}, label), h("code", {}, text), copyBtn(text), note ? h("span", { class: "muted small" }, note) : null);
  const loaded = !!UI.slots;
  const step = (n, title, done, ...body) => h("section", { class: "save-step" + (done ? " done" : "") },
    h("div", { class: "step-num" + (done ? " done" : "") }, done ? "✓" : n), h("div", { class: "step-body" }, h("h3", {}, title), ...body));
  const head = h("div", { class: "frame save-head" },
    h("h2", {}, "Import a game save"),
    h("p", { class: "lead" }, "Turn your real heroes into builds — skill grids, talents, gear, runes, decks — tagged with how far you got."),
    h("div", { class: "privacy-note" }, h("span", { class: "pn-ico", "aria-hidden": "true" }, "🔒"),
      h("div", {}, h("b", {}, "Your save never leaves your computer."), " It is read inside your browser; nothing is uploaded. Only the builds you choose to publish are shared.")),
    step(1, "Find your save folder", loaded,
      h("div", { class: "save-where" },
        path("Windows (Steam / GOG)", "%USERPROFILE%\\AppData\\LocalLow\\MixedRealms\\GordianQuest\\Saves\\Default"),
        path("Steam Deck / Linux", "…/steamapps/compatdata/981430/pfx/drive_c/users/steamuser/AppData/LocalLow/MixedRealms/GordianQuest/Saves/Default"),
        path("Android", "Android/data/com.GordianGP/files/Saves/Default", "copy it to a PC over USB first")),
      h("p", { class: "muted small" }, "Files are named Profile000N, Campaign000N and Realm000N.autosave — N is the save slot (0–4). The Profile file adds acts cleared and % complete.")),
    step(2, "Add your save files", loaded,
      dropZone(pickFiles, pickFolder),
      h("details", { class: "pick-help" }, h("summary", {}, "Having trouble picking the files?"),
        h("ul", { class: "small" },
          h("li", {}, h("b", {}, "Select save files: "), "open the ", h("code", {}, "Default"), " folder, press ", h("kbd", {}, "Ctrl"), "+", h("kbd", {}, "A"), " to select all files, then click ", h("b", {}, "Open"), ". Tip: paste the path from step 1 into the file window's address bar."),
          h("li", {}, h("b", {}, "Select the whole folder: "), "the window shows ", h("b", {}, "folders only"), " — your files are there, just hidden. Select (or open) the ", h("code", {}, "Default"), " folder and click the confirm button (", h("i", {}, "Upload / Select Folder"), ")."),
          h("li", {}, "Your browser may say it will ", h("b", {}, "“upload”"), " the files. It doesn't — that is just the browser's wording. The files are only read on this page."),
          h("li", {}, "Steam Deck / Linux: if the folder is hidden, press ", h("kbd", {}, "Ctrl"), "+", h("kbd", {}, "H"), " in the file window to show hidden folders, or drag the files from your file manager onto the box above."))),
      loaded ? h("div", { class: "row" }, h("button", { class: "btn", onClick: () => { Object.assign(UI, { slots: null, parsed: {}, chosen: null, picks: null }); commit(); } }, "Start over")) : null,
      UI.ignored?.length ? h("p", { class: "muted small" }, `Ignored ${UI.ignored.length} other file(s).`) : null),
    step(3, "Pick your heroes and open them", false,
      loaded ? h("p", { class: "muted small" }, "Below: choose a save slot, then up to 3 heroes for the team.") : h("p", { class: "muted small" }, "Appears after step 2.")),
    pickFolder, pickFiles);
  let body = null;
  if (UI.busy) body = h("div", { class: "loading" }, "Reading save files…");
  else if (UI.slots) body = UI.chosen == null ? slotList() : slotDetail(UI.parsed[UI.chosen]);
  return h("section", { class: "saves" }, head, body);
}

async function load(fileList) {
  const files = [...(fileList || [])];
  if (!files.length) return toast("No files received — try “Select save files…” and pick the .autosave files");
  const big = files.find(f => /\.autosave$/i.test(f.name) && f.size > MAX_FILE_BYTES);
  if (big) return toast(`${big.name} is too large to be a save file`);
  const { slots, ignored } = groupSlots(files);
  if (!Object.keys(slots).length) return toast(files.length
    ? `No save files found among ${files.length} file(s) — look for Profile0000 / Campaign0000.autosave in the Default folder`
    : "That folder looks empty — pick the Default folder inside Saves, or select the .autosave files");
  UI.busy = true; UI.ignored = ignored; commit();
  UI.parsed = {};
  for (const [slot, f] of Object.entries(slots)) UI.parsed[slot] = await parseSlot(+slot, f);
  UI.slots = slots; UI.busy = false;
  UI.chosen = Object.keys(slots).length === 1 ? Object.keys(slots)[0] : null;
  UI.session = 0; UI.picks = null;
  commit();
}

function slotList() {
  return h("div", { class: "slot-list" }, Object.entries(UI.parsed).sort((a, b) => a[0] - b[0]).map(([slot, p]) => {
    const ok = !p.errors.length;
    const s0 = p.sessions[0];
    return h("button", { class: "save-slot panel" + (ok ? "" : " bad"), disabled: !ok && !p.sessions.length, onClick: () => { UI.chosen = slot; UI.session = 0; UI.picks = null; commit(); } },
      h("div", { class: "ss-head" }, h("b", {}, `Slot ${+slot + 1}`), h("span", { class: "tag " + (ok ? "cx easy" : "cx hard") }, ok ? "valid save" : "problem")),
      s0 ? h("div", { class: "ss-party" }, s0.party.map(id => img(art.hero(id), "", D.heroes[id].name))) : null,
      p.sessions.map(s => h("div", { class: "small" }, `${s.info.title} · ${s.info.difficulty}`)),
      p.progress ? h("div", { class: "small muted" }, `Acts cleared: ${p.progress.actsCleared.length ? p.progress.actsCleared.map(a => "I II III IV".split(" ")[a - 1]).join(", ") : "none"} · ~${p.progress.completion}% complete`) : null,
      p.progress?.lastPlayed ? h("div", { class: "small muted" }, `Last played ${new Date(p.progress.lastPlayed).toLocaleString()}`) : null,
      p.errors.map(e => h("div", { class: "warn small" }, e)));
  }));
}

function progressChips(tags) {
  const pr = tags.progress || {};
  const roman = n => "I II III IV".split(" ")[n - 1];
  return h("div", { class: "tag-row" },
    pr.where ? h("span", { class: "tag mode" }, pr.where) : null,
    (tags.modes || []).filter(m => m !== "Campaign" && m !== pr.where).map(m => h("span", { class: "tag mode" }, m)),
    (tags.difficulty || []).map(d => h("span", { class: "tag diff" }, d)),
    pr.hardcore ? h("span", { class: "tag cx hard" }, "Hardcore") : null,
    pr.actsCleared?.length ? h("span", { class: "tag cx easy" }, `Cleared Act ${pr.actsCleared.map(roman).join(", ")}`) : null,
    pr.completion != null ? h("span", { class: "tag cx mid", title: "Estimated from acts cleared and cards/items discovered (Steam achievements are not stored in saves)" }, `~${pr.completion}% complete`) : null,
    pr.hours ? h("span", { class: "tag" }, `${pr.hours} h this run`) : null);
}
export { progressChips };

function slotDetail(p) {
  const back = Object.keys(UI.parsed).length > 1 ? h("button", { class: "btn", onClick: () => { UI.chosen = null; commit(); } }, "← All slots") : null;
  if (!p.sessions.length) return h("div", { class: "panel pad" }, back, p.errors.map(e => h("div", { class: "warn" }, e)));
  const s = p.sessions[UI.session] || p.sessions[0];
  const tags = progressTags(p, s);
  const roster = playedHeroes(s)
    .sort((a, b) => (s.party.includes(b.id) - s.party.includes(a.id)) || b.level - a.level);
  UI.picks = UI.picks || [...s.party];
  const toggle = id => {
    const i = UI.picks.indexOf(id);
    if (i >= 0) UI.picks.splice(i, 1); else if (UI.picks.length < 3) UI.picks.push(id); else return toast("A party has at most 3 heroes");
    commit();
  };
  const pr = p.progress;
  return h("div", { class: "save-detail" },
    h("div", { class: "panel pad" },
      h("div", { class: "row" }, back, h("h3", {}, `Slot ${p.slot + 1}`),
        p.sessions.length > 1 ? h("div", { class: "seg" }, p.sessions.map((x, i) => h("button", { class: i === UI.session ? "active" : "", onClick: () => { UI.session = i; UI.picks = null; commit(); } }, x.kind === "Realm" ? "Realm Mode" : "Campaign"))) : null),
      progressChips(tags),
      pr ? h("div", { class: "save-stats small muted" },
        `Renown ${pr.renown} · cards discovered ${pr.cardsFound}/${pr.cardsTotal} · items discovered ${pr.itemsFound}/${pr.itemsTotal} · ${s.info.battles} battles this run · save format v${pr.version}`) : null,
      p.warnings.map(w => h("div", { class: "muted small" }, w)),
      p.errors.map(e => h("div", { class: "warn small" }, e))),
    h("div", { class: "panel pad" },
      h("h4", {}, "Choose up to 3 heroes (your in-game party is preselected)"),
      h("div", { class: "roster" }, roster.map(x => {
        const on = UI.picks.includes(x.id);
        const talents = x.grid.blocks.flatMap(b => Object.values(b.c).filter(v => D.talents[v]));
        return h("button", { class: "roster-hero" + (on ? " on" : ""), onClick: () => toggle(x.id) },
          h("div", { class: "portrait" }, img(art.hero(x.id), "", "")),
          h("div", {}, h("b", {}, D.heroes[x.id].name), h("div", { class: "small muted" }, `${specName(x.id, x.spec)}${x.specGuessed === "stats" ? " (from stats)" : x.specGuessed ? " (spec unsure — check it)" : ""} · Lv ${x.level}${s.party.includes(x.id) ? " · in party" : ""}`),
            h("div", { class: "small muted" }, `${x.grid.blocks.length} grid blocks · ${talents.length} talents · ${Object.keys(x.gear).length} items · ${x.deck.length} cards`)),
          h("span", { class: "pick-mark" }, on ? "✓" : "+"));
      })),
      roster.length > UI.picks.length ? h("label", { class: "check bench-opt" },
        h("input", { type: "checkbox", checked: UI.bench, onChange: e => { UI.bench = e.target.checked; } }),
        ` Also bring my other ${roster.length - UI.picks.length} heroes (they go on the bench: open them any time, swap them into the team)`) : null,
      h("div", { class: "row" },
        h("button", { class: "btn gold", disabled: !UI.picks.length, onClick: () => openInBuilder(p, s) }, "Open in builder"),
        h("button", { class: "btn", disabled: !UI.picks.length, onClick: () => publishFromSave(p, s) }, "Publish to community"))));
}

function openInBuilder(p, s) {
  const party = partyFromSession(p, s, UI.picks, UI.bench);
  if (!validParty(party)) return toast("Could not convert this save");
  const apply = () => {
    S.party = sanitizeParty(party); commit({ rerender: false }); go("#/party");
    toast(`Save imported — ${party.heroes.filter(Boolean).length} in the team${party.bench?.length ? `, ${party.bench.length} on the bench` : ""}`);
  };
  if (!S.party.heroes.some(Boolean)) return apply();
  let close;
  close = openModal("Replace current party?", h("div", {}, h("p", {}, "This replaces the party you are editing. Save it first if you want to keep it."),
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: () => { close(); apply(); } }, "Replace"), h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

function publishFromSave(p, s) {
  const party = sanitizeParty(partyFromSession(p, s, UI.picks, true));
  const tags = progressTags(p, s);
  const bench = (party.bench || []).filter(Boolean);
  const benchSel = bench.length ? benchPicker(bench) : null;
  const vis = visibilityPicker("public");
  const errBox = h("div", { class: "warnings", hidden: true });
  const showErr = m => { errBox.textContent = m; errBox.hidden = false; errBox.scrollIntoView({ block: "nearest" }); };
  let close;
  const title = h("input", { value: party.heroes.filter(Boolean).map(x => D.heroes[x.id].name).join(" · ") + ` — ${s.info.title}`, maxlength: 80 });
  const author = h("input", { placeholder: "Your name (optional)", maxlength: 40 });
  const cx = h("select", {}, ["Beginner", "Intermediate", "Advanced"].map(c => h("option", { value: c, selected: c === "Intermediate" }, c)));
  const desc = h("textarea", { rows: 4, maxlength: 2000, placeholder: "Anything others should know about this party?" });
  close = openModal("Publish from save", h("div", { class: "publish-form" }, errBox,
    progressChips(tags),
    h("label", {}, "Title"), title, h("label", {}, "Author"), author, h("label", {}, "Complexity"), cx, h("label", {}, "Description"), desc,
    benchSel ? benchSel.el : null,
    h("label", {}, "Who can see it"), vis.el,
    h("p", { class: "muted small" }, "Tip: choose Open in builder first if you want to add a team plan, pilot notes or an improved version, then publish from the Community page. ",
      "Only the heroes' builds and the progress tags above are published — never the save file itself.",
      " Only this browser can edit, hide or delete it later; if you clear this browser's data, it stays as it is permanently.",
      API.shared ? "" : " Local mode: saved in this browser only until a shared database is configured."),
    h("div", { class: "row" }, h("button", { class: "btn gold", onClick: async () => {
      if (title.value.trim().length < 3) return showErr("The title needs at least 3 characters");
      try {
        const args = { title: title.value.trim(), author: author.value.trim(), description: desc.value.trim(),
          tags: { ...tags, complexity: cx.value }, party: packParty(party), includeBench: benchSel ? benchSel.value() : false, visibility: vis.value() };
        const id = await API.publishBuild(args);
        close();
        // offer to keep editing this exact build, linked to its post (Save then updates the post)
        const linked = JSON.parse(JSON.stringify(party));
        linked.publishedId = id; linked.name = args.title;
        linked.publishedMeta = { title: args.title, author: args.author, description: args.description, tags: args.tags,
          includeBench: args.includeBench, visibility: args.visibility };
        let close2;
        close2 = openModal("Published!", h("div", {},
          h("p", {}, args.visibility === "public" ? "Your build is in the Community tab. " : args.visibility === "unlisted"
            ? h("span", {}, "Your build is link-only: ", h("input", { class: "share-input", value: API.buildLink(id), readonly: true, onFocus: e => e.target.select() }), " ")
            : "Your build is private — find it under My builds in Community. ",
            "Want to keep improving it? Open it in the builder — after any change, ",
            h("b", {}, "Save & update post"), " updates this post (votes are kept)."),
          h("div", { class: "row" },
            h("button", { class: "btn gold", onClick: () => {
              close2(); S.party = sanitizeParty(linked); commit({ rerender: false }); go("#/party");
              toast("Editing your published build — Save updates the post");
            } }, "Open it in the builder"),
            h("button", { class: "btn", onClick: () => { close2(); go(args.visibility === "public" ? "#/community" : `#/community?build=${id}`); } }, args.visibility === "public" ? "Go to Community" : "View the post"))));
      } catch (e) { showErr("Publish failed: " + e.message); toast("Publish failed: " + e.message); console.error(e); }
    } }, "Publish"), h("button", { class: "btn", onClick: () => close() }, "Cancel"))));
}

// Dropping files anywhere on the import page loads them (instead of the browser opening the file); elsewhere, dropped files are ignored.
let dropGuard = false;
if (!dropGuard) {
  dropGuard = true;
  addEventListener("dragover", e => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
  addEventListener("drop", async e => {
    if (![...(e.dataTransfer?.types || [])].includes("Files") || e.defaultPrevented) return;
    e.preventDefault();
    if (location.hash.startsWith("#/saves")) load(await filesFromDrop(e.dataTransfer));
    else toast("To import a save, open “Import save” and drop the files there");
  });
}
