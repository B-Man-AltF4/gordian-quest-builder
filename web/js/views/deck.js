// Hero "Deck" tab, laid out like the game's Edit deck screen: the main deck (what you play with) and the sideboard
// (cards you own but benched). Heroes imported from a save carry their real deck (hero.deck: [{id, rank, mastered, off}]);
// hand-made heroes start from an automatic deck (specialization starting deck + skills learned on the grid).
// Deck size = own cards in the main deck + item cards in the main deck; synergy cards are shown but not counted (as in game).
import { D, art } from "../data.js";
import { h, img, openModal, toast, bindTooltip } from "../dom.js";
import { heroAt, commit } from "../app.js";
import { renderCard } from "../cards.js";
import { computeStats, autoDeck, deckOf, itemDeckCards, activeDeck } from "../stats.js";
import { heroMods } from "./gear.js";
import { masteryOptions, modInfo, chosenMastery } from "../mastery.js";
export { autoDeck, deckOf };

const UI = { sort: "cost", view: "cards" };

// P(at least one of k copies among n cards drawn from a deck of N): 1 - C(N-k, n) / C(N, n)
function pAtLeastOne(N, k, n) {
  if (k <= 0 || N <= 0) return 0;
  if (n >= N) return 1;
  if (N - k < n) return 1;
  let p = 1;
  for (let i = 0; i < n; i++) p *= (N - k - i) / (N - i);
  return 1 - p;
}
const pct = p => `${Math.round(p * 100)}%`;
const DECK_MAX = 80;

function gridBudget(hero) {
  const n = { IncreaseSkillRank: 0, MasteryPoint: 0, CloneSkill: 0, ReducedMinimumDeckSize: 0, AssimilateSkill: 0, DiscardPoint: 0 };
  hero.grid.blocks.forEach(b => b.u.forEach(i => { if (b.t[i] in n) n[b.t[i]]++; }));
  return n;
}

const cost = c => (c.baseSPCost && !c.baseAPCost ? 10 + c.baseSPCost : c.baseAPCost ?? 0);
const SORTS = {
  cost: (a, b) => cost(D.cards[a.id]) - cost(D.cards[b.id]) || D.cards[a.id].name.localeCompare(D.cards[b.id].name),
  school: (a, b) => String(D.cards[a.id].school).localeCompare(String(D.cards[b.id].school)) || (D.cards[a.id].tier || 0) - (D.cards[b.id].tier || 0) || D.cards[a.id].name.localeCompare(D.cards[b.id].name),
  name: (a, b) => D.cards[a.id].name.localeCompare(D.cards[b.id].name),
};
const costLabel = C => (C.baseSPCost && !C.baseAPCost ? `${C.baseSPCost} SP` : `${C.baseAPCost ?? 0} AP`);

export function renderDeck(idx) {
  const hero = heroAt(idx);
  const own = !!hero.deck?.length;
  const fromSave = !!hero.asPlayed?.deck?.length;
  const st = computeStats(hero);
  const mods = heroMods(hero);
  const budget = gridBudget(hero);

  // edits always go to hero.deck (the automatic deck is materialised on the first edit)
  const edit = fn => { if (!hero.deck?.length) hero.deck = autoDeck(hero); fn(hero.deck); commit(); };
  const toggleItem = slot => { const s = new Set(hero.itemOff || []); s.has(slot) ? s.delete(slot) : s.add(slot); hero.itemOff = [...s]; if (!hero.itemOff.length) delete hero.itemOff; commit(); };

  const deck = deckOf(hero).map((c, i) => ({ ...c, i }));
  const items = itemDeckCards(hero);
  const main = [...deck.filter(c => !c.off), ...items.filter(c => !c.off)].sort(SORTS[UI.sort]);
  const side = [...deck.filter(c => c.off), ...items.filter(c => c.off)].sort(SORTS[UI.sort]);
  const synergy = (hero.synergy || []).filter(id => D.cards[id]);
  const size = activeDeck(hero).length;
  const ranked = deck.reduce((a, c) => a + Math.max(0, (c.rank || 1) - 1), 0);
  const mastered = deck.filter(c => c.mastered).length;

  const tally = (list, key) => { const o = {}; list.forEach(c => { const k = key(D.cards[c.id]); o[k] = (o[k] || 0) + 1; }); return o; };
  const chips = o => Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => h("span", { class: "deck-chip" }, `${k} `, h("b", {}, v)));

  const head = h("div", { class: "deck-head panel pad" },
    h("div", { class: "deck-sizes" },
      h("div", { class: "ds-big" + (size < st.minDeck ? " bad" : "") }, h("span", {}, "Deck size"), h("b", {}, size)),
      h("div", { class: "ds-big" }, h("span", {}, "Minimum innate deck size"), h("b", {}, st.minDeck)),
      h("div", { class: "ds-big dim" }, h("span", {}, "Sideboard"), h("b", {}, side.length)),
      h("div", { class: "muted small ds-note" },
        size < st.minDeck ? h("div", { class: "warn" }, `The main deck needs at least ${st.minDeck} cards — move ${st.minDeck - size} back from the sideboard or add cards.`) : null,
        own ? (fromSave ? "From your game save. Edits show up as an improved version on the Notes tab." : "Your deck. Move cards between deck and sideboard, rank up, master, add or remove.")
          : "Automatic: the specialization's starting deck plus the skills learned on the skill grid. Edit any card to make it your own.",
        " Minimum deck size comes from the skill grid (12, Jendaya 20; +1 per Clone node, −1 per Reduce Minimum Deck Size node) — gear does not change it.")),
    h("div", { class: "deck-stats" },
      h("div", {}, h("span", { class: "muted small" }, "Main deck cost "), chips(tally(main, costLabel))),
      h("div", {}, h("span", { class: "muted small" }, "Type "), chips(tally(main, C => C.cardType || "Skill"))),
      h("div", {}, h("span", { class: "muted small" }, "School "), chips(tally(main, C => D.schools[C.school]?.name || "Other")))),
    h("div", { class: "deck-budget small" },
      budgetChip("Rank-ups", ranked, budget.IncreaseSkillRank, "Ranks above I on your own cards vs. Increase Skill Rank nodes on the grid (runes, events and items can also rank cards up)", !fromSave),
      budgetChip("Mastered", mastered, st.mastery, "Mastered cards vs. Skill Mastery points from the grid", !fromSave),
      budget.CloneSkill ? h("span", { class: "deck-chip" }, "Clone nodes ", h("b", {}, budget.CloneSkill)) : null,
      budget.ReducedMinimumDeckSize + budget.AssimilateSkill + budget.DiscardPoint ? h("span", { class: "deck-chip" }, "Card removals ", h("b", {}, budget.ReducedMinimumDeckSize + budget.AssimilateSkill + budget.DiscardPoint)) : null),
    h("div", { class: "row deck-tools" },
      h("div", { class: "seg" }, [["cost", "By cost"], ["school", "By school"], ["name", "A–Z"]].map(([k, l]) =>
        h("button", { class: UI.sort === k ? "active" : "", onClick: () => { UI.sort = k; commit(); } }, l))),
      h("div", { class: "seg" }, [["cards", "Cards"], ["list", "List"]].map(([k, l]) =>
        h("button", { class: UI.view === k ? "active" : "", onClick: () => { UI.view = k; commit(); } }, l))),
      h("button", { class: "btn gold", disabled: deck.length >= DECK_MAX, onClick: () => addCardDialog(hero, edit) }, "+ Add card"),
      own && !fromSave ? h("button", { class: "btn", title: "Back to starting deck + grid skills", onClick: () => { delete hero.deck; commit(); toast("Deck reset to automatic"); } }, "Reset to automatic") : null,
      own && fromSave ? h("button", { class: "btn", onClick: () => {
        hero.deck = JSON.parse(JSON.stringify(hero.asPlayed.deck));
        if (hero.asPlayed.itemOff) hero.itemOff = [...hero.asPlayed.itemOff]; else delete hero.itemOff;
        commit(); toast("Deck restored to the played deck");
      } }, "Restore played deck") : null));

  const masteryPts = st.mastery;
  const controls = (c, inMain) => {
    if (c.item) return h("div", { class: "dc-ctrl" },
      h("div", { class: "dc-from", title: `Granted by ${c.from}` }, `⚙ From ${c.from}`),
      h("div", { class: "dc-row" }, h("button", { class: "dc-link", onClick: () => toggleItem(c.slot) }, inMain ? "− To sideboard" : "+ Into deck")));
    const C = D.cards[c.id];
    const max = C.rankable === false ? 1 : C.maxRank || 4;
    const rank = c.rank || 1;
    const m = chosenMastery(c);
    const opts = masteryOptions(c.id);
    return h("div", { class: "dc-ctrl" },
      max > 1 ? h("div", { class: "dc-row dc-rank-row", title: "Click a pip to set the rank" },
        h("span", { class: "dc-label" }, "Rank"),
        h("div", { class: "dc-pips" }, Array.from({ length: max }, (_, k) => h("button", {
          class: "pip" + (k < rank ? " on" : ""), title: `Rank ${k + 1}${k + 1 === max ? " (max)" : ""}`,
          onClick: () => edit(d => { d[c.i].rank = k + 1; }) }))),
        h("span", { class: "dc-rank-num" }, `${rank}/${max}`)) : h("div", { class: "dc-row muted small" }, "Cannot be ranked up"),
      opts.length ? h("button", { class: "dc-master" + (m ? " on" : ""), title: m ? `${modInfo(m).title}: ${modInfo(m).desc || modInfo(m).kw || ""}` : "Choose one of two mastery upgrades",
        onClick: () => masteryPicker(hero, c, edit, mods, masteryPts) }, m ? `✦ ${modInfo(m).title} ▾` : "✦ Master…") : null,
      h("div", { class: "dc-row" },
        h("button", { class: "dc-link", onClick: () => edit(d => { if (inMain) d[c.i].off = true; else delete d[c.i].off; }) }, inMain ? "− To sideboard" : "+ Into deck"),
        h("button", { class: "dc-link danger", title: "Remove the card from this hero entirely", onClick: () => edit(d => { d.splice(c.i, 1); }) }, "Remove")));
  };

  const cardTile = (c, inMain) => h("div", { class: "deck-card" + (c.mastered ? " mastered" : "") + (inMain ? "" : " benched") + (c.item ? " from-item" : "") },
    renderCard(c.id, { rank: c.rank || 1, mastered: c.mastered, mi: c.mi, extra: c.x, apDelta: c.apDelta, mods }), controls(c, inMain));
  // draw odds for the list view (main deck only)
  const N = main.length, H = Math.min(N, st.hand + (st.firstDraw || 0));
  const copies = {};
  main.forEach(c => (copies[c.id] = (copies[c.id] || 0) + 1));
  const intrinsic = id => (D.mastery?.cards?.[id]?.n || []).includes("Intrinsic");
  const odds = id => intrinsic(id) ? [1, 1] : [pAtLeastOne(N, copies[id], H), pAtLeastOne(N, copies[id], Math.min(N, H + st.hand))];
  const rowOf = (c, inMain) => {
    const C = D.cards[c.id];
    const row = h("tr", { class: (c.mastered ? "mastered " : "") + (inMain ? "" : "benched") },
      h("td", { class: "dt-cost" }, costLabel(C)),
      h("td", {}, img(art.school(C.school), "ico", ""), " ", h("b", {}, c.mastered ? "✦ " : "", C.name),
        c.mastered && chosenMastery(c) ? h("span", { class: "tag cx easy" }, `✦ ${modInfo(chosenMastery(c)).title}`) : null,
        c.item ? h("span", { class: "tag" }, `from ${c.from}`) : null),
      h("td", { class: "muted small" }, `${C.cardType || "Skill"} · Tier ${["—", "I", "II", "III"][C.tier || 0] || "—"}`),
      inMain ? h("td", { class: "dt-odds", title: "Chance to have at least one copy in your opening hand / by your second turn (if you go through your whole hand each turn)" },
        h("b", {}, pct(odds(c.id)[0])), h("span", { class: "muted" }, " · "), pct(odds(c.id)[1])) : h("td", { class: "dt-odds muted small" }, "—"),
      h("td", {}, controls(c, inMain)));
    bindTooltip(row.children[1], () => renderCard(c.id, { rank: c.rank || 1, mastered: c.mastered, mi: c.mi, extra: c.x, apDelta: c.apDelta, mods }));
    return row;
  };
  const section = (title, sub, list, inMain) => h("div", { class: "deck-section panel pad" + (inMain ? "" : " side") },
    h("h3", {}, title, h("span", { class: "muted" }, ` · ${list.length}`)), sub ? h("p", { class: "muted small" }, sub) : null,
    !list.length ? h("p", { class: "muted" }, inMain ? "No cards in the main deck." : "Nothing on the sideboard.")
      : UI.view === "cards" ? h("div", { class: "deck-cards" }, list.map(c => cardTile(c, inMain)))
        : h("div", { class: "table-scroll" }, h("table", { class: "deck-table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Cost"), h("th", {}, "Card"), h("th", {}, "Type"),
            h("th", { title: "Opening hand · by turn 2" }, inMain ? "Draw odds" : ""), h("th", {}, ""))),
          h("tbody", {}, list.map(c => rowOf(c, inMain))))));
  const apCards = main.map(c => D.cards[c.id]).filter(C => !(C.baseSPCost && !C.baseAPCost));
  const avgAP = apCards.length ? apCards.reduce((a, C) => a + (C.baseAPCost ?? 0), 0) / apCards.length : 0;
  const drawInfo = h("div", { class: "draw-info" },
    h("span", { class: "deck-chip" }, "Opening hand ", h("b", {}, `${H} of ${N}`)),
    h("span", { class: "deck-chip" }, "Average AP cost ", h("b", {}, avgAP.toFixed(2))),
    h("span", { class: "deck-chip", title: "Chance that a specific single card is in your opening hand" }, "One copy in opening hand ", h("b", {}, pct(pAtLeastOne(N, 1, H)))),
    UI.view === "cards" ? h("button", { class: "dc-link", onClick: () => { UI.view = "list"; commit(); } }, "See draw odds per card →") : null);

  head.append(drawInfo);
  return h("div", { class: "deck-view" }, head,
    section("Main deck", "The cards you play with, including cards from your gear (⚙). − moves a card to the sideboard.", main, true),
    synergySection(hero, synergy, st.synergySockets, mods),
    section("Sideboard", "Cards the hero owns but left out of the deck (greyed out in the game's Edit deck). + moves one back in.", side, false));
}

function budgetChip(label, used, avail, title, strict) {
  return h("span", { class: "deck-chip" + (strict && used > avail ? " over" : ""), title }, `${label} `, h("b", {}, `${used} / ${avail}`));
}

function addCardDialog(hero, edit) {
  const H = D.heroes[hero.id];
  let q = "", tier = "all";
  const body = h("div", { class: "add-card" });
  const mods = heroMods(hero);
  const draw = () => {
    body.innerHTML = "";
    const search = h("input", { class: "search", placeholder: "Search cards…", value: q, onInput: e => { q = e.target.value; draw(); setTimeout(() => body.querySelector(".search")?.focus(), 0); } });
    const tiers = h("div", { class: "seg" }, [["all", "All tiers"], ["1", "I"], ["2", "II"], ["3", "III"]].map(([k, l]) =>
      h("button", { class: tier === k ? "active" : "", onClick: () => { tier = k; draw(); } }, l)));
    body.append(h("div", { class: "row" }, search, tiers),
      h("p", { class: "muted small" }, `Cards from ${H.name}'s three schools. Click a card to add it to the main deck at rank I.`));
    for (const sc of H.schools) {
      const S = D.schools[sc];
      const ids = Object.entries(S.codex).filter(([t]) => tier === "all" || t === tier).flatMap(([, l]) => l)
        .filter(id => D.cards[id] && (!q || D.cards[id].name.toLowerCase().includes(q.toLowerCase())));
      if (!ids.length) continue;
      body.append(h("h4", {}, img(art.school(sc), "ico", ""), ` ${S.name}`),
        h("div", { class: "deck-cards picker" }, ids.map(id => h("button", { class: "deck-pick", onClick: () => { edit(d => { d.push({ id, rank: 1, mastered: false }); }); toast(`${D.cards[id].name} added`); } },
          renderCard(id, { mods })))));
    }
  };
  draw();
  openModal(`Add a card to ${H.name}'s deck`, body, { wide: true });
}

/** Pick one of the two mastery upgrades the game offers for this card (or unmaster it). */
function masteryPicker(hero, c, edit, mods, masteryPts) {
  const C = D.cards[c.id];
  const opts = masteryOptions(c.id);
  const current = c.mastered ? (c.mi || 0) : -1;
  const masteredNow = deckOf(hero).filter(x => x.mastered).length;
  const evolves = !!(C.masteredValues || C.masteredDesc);
  let close;
  const choose = i => { edit(d => { d[c.i].mastered = true; if (i === 1) d[c.i].mi = 1; else delete d[c.i].mi; }); close(); toast(`${C.name}: ✦ ${modInfo(opts[i]).title}`); };
  const option = (mid, i) => {
    const m = modInfo(mid);
    return h("button", { class: "mp-option" + (i === current ? " current" : ""), onClick: () => choose(i) },
      h("div", { class: "mp-head" }, h("span", { class: "mp-num" }, `Option ${i + 1}`), i === current ? h("span", { class: "mp-cur" }, "✓ Current") : null),
      renderCard(c.id, { rank: c.rank || 1, mastered: true, mi: i, extra: c.x, mods }),
      h("div", { class: "mp-title" }, "✦ ", m.title),
      h("div", { class: "mp-desc" }, (m.desc || m.kw || "").split("\n").map(l => h("div", {}, l))),
      h("div", { class: "btn " + (i === current ? "" : "gold") }, i === current ? "Keep" : "Choose this"));
  };
  close = openModal(`Master ${C.name}`, h("div", { class: "mastery-picker" },
    h("p", { class: "muted" }, "Like in the game, mastering offers two upgrades — pick one.",
      evolves ? " Mastering also evolves this card's own effect (shown in the previews)." : ""),
    h("div", { class: "mp-grid" },
      h("div", { class: "mp-now" }, h("div", { class: "mp-head" }, h("span", { class: "mp-num" }, "Now")),
        renderCard(c.id, { rank: c.rank || 1, mastered: false, extra: c.x, mods })),
      h("div", { class: "mp-arrow" }, "→"),
      opts.map(option)),
    h("div", { class: "row mp-foot" },
      h("span", { class: "muted small" }, `Mastered cards: ${masteredNow} · mastery points from the skill grid: ${masteryPts}`),
      c.mastered ? h("button", { class: "btn danger", onClick: () => { edit(d => { d[c.i].mastered = false; delete d[c.i].mi; }); close(); toast(`${C.name} is no longer mastered`); } }, "Unmaster") : null,
      h("button", { class: "btn", onClick: () => close() }, "Cancel"))), { wide: true });
}

/** Synergy sockets: one card per socket (sockets come from the grid's Synergy Socket nodes, 1 to start). */
function synergySection(hero, synergy, sockets, mods) {
  const setAt = (i, id) => {
    const list = [...(hero.synergy || [])];
    if (id) list[i] = id; else list.splice(i, 1);
    hero.synergy = list.filter(Boolean);
    if (!hero.synergy.length) delete hero.synergy;
    commit();
  };
  const pick = i => {
    let close;
    const all = Object.keys(D.cards).filter(k => k.startsWith("Synergy_"));
    close = openModal("Choose a synergy card", h("div", { class: "deck-cards picker" }, all.map(id =>
      h("button", { class: "deck-pick" + (synergy[i] === id ? " current" : ""), disabled: synergy.includes(id) && synergy[i] !== id, title: synergy.includes(id) && synergy[i] !== id ? "Already in another socket" : "",
        onClick: () => { setAt(i, id); close(); } }, renderCard(id, { mods })))), { wide: true });
  };
  const slots = Math.max(sockets, synergy.length);
  return h("div", { class: "deck-section panel pad synergy" },
    h("h3", {}, "Synergy", h("span", { class: "muted" }, ` · ${synergy.length} of ${sockets} socket${sockets > 1 ? "s" : ""}`)),
    h("p", { class: "muted small" }, "Synergy cards sit in the hero's synergy sockets (more come from Synergy Socket nodes on the grid). They are in play but not counted in deck size."),
    h("div", { class: "deck-cards" }, Array.from({ length: slots }, (_, i) => synergy[i]
      ? h("div", { class: "deck-card" + (i >= sockets ? " benched" : "") }, renderCard(synergy[i], { mods }),
        h("div", { class: "dc-ctrl" }, i >= sockets ? h("div", { class: "warn small" }, "No socket for this card — unlock a Synergy Socket node") : null,
          h("div", { class: "dc-row" }, h("button", { class: "dc-link", onClick: () => pick(i) }, "Change"), h("button", { class: "dc-link danger", onClick: () => setAt(i, null) }, "Remove"))))
      : h("button", { class: "synergy-empty", onClick: () => pick(i) }, h("span", { class: "plus" }, "+"), "Add a synergy card"))));
}
