// "Share as image": draws the party onto a canvas (PNG) for Reddit / Discord / Steam posts. Everything is drawn locally.
import { D, specName } from "../data.js";
import { h, openModal, toast } from "../dom.js";
import { S } from "../app.js";
import { computeStats, activeDeck } from "../stats.js";
import { chosenMastery, modInfo } from "../mastery.js";

const RARITY = { Common: "#d8d2c4", Magic: "#5fb55a", Rare: "#5b8cf0", Legendary: "#e08a3c" };
const SLOTS = ["MainHand", "Offhand", "Headgear", "BodyArmor", "Gloves", "Boots", "Amulet", "Ring1", "Ring2", "Belt"];
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/), lines = [];
  let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (ctx.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  if (cur) lines.push(cur);
  return lines;
}

export async function drawPartyImage(party = S.party) {
  const heroes = party.heroes.filter(Boolean);
  if (!heroes.length) throw new Error("add at least one hero first");
  await document.fonts?.ready;
  const W = 1200, colW = Math.floor((W - 60) / Math.max(heroes.length, 1));
  const serif = '"Alegreya", Georgia, serif', sans = '"Alegreya Sans", "Segoe UI", sans-serif';
  // measure height: header + per hero content (we draw on a tall canvas then crop)
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = 2200;
  const ctx = cv.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 0, cv.height);
  bg.addColorStop(0, "#1c1d21"); bg.addColorStop(1, "#0d0e10");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, cv.height);
  ctx.strokeStyle = "#8c8376"; ctx.lineWidth = 6; ctx.strokeRect(3, 3, W - 6, cv.height - 6);

  // header
  ctx.fillStyle = "#f5d156"; ctx.font = `600 40px ${serif}`;
  ctx.fillText((party.name || "My party").slice(0, 60), 30, 62);
  ctx.fillStyle = "#a39b8e"; ctx.font = `18px ${sans}`;
  const pr = party.source?.progress?.progress;
  const sub = [pr?.where, ...(party.source?.progress?.difficulty || []), pr?.actsCleared?.length ? `Cleared Act ${pr.actsCleared.map(a => "I II III IV".split(" ")[a - 1]).join(", ")}` : null,
    pr?.completion != null ? `~${pr.completion}% complete` : null].filter(Boolean).join("  ·  ");
  ctx.fillText(sub || "Gordian Quest party", 30, 92);
  let y0 = 120;

  let maxY = y0;
  for (let i = 0; i < heroes.length; i++) {
    const hero = heroes[i], H = D.heroes[hero.id], st = computeStats(hero);
    const x = 30 + i * colW, cw = colW - 20;
    let y = y0;
    ctx.fillStyle = "rgba(255,255,255,.03)"; ctx.fillRect(x - 6, y - 4, cw + 12, 10);
    const portrait = await loadImg(`assets/heroes/${hero.id}.webp`);
    if (portrait) {
      ctx.save(); ctx.beginPath(); ctx.arc(x + 46, y + 46, 46, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(portrait, x, y, 92, 92); ctx.restore();
      ctx.strokeStyle = "#c9a640"; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(x + 46, y + 46, 46, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = "#ece6da"; ctx.font = `600 30px ${serif}`; ctx.fillText(H.name, x + 108, y + 36);
    ctx.fillStyle = "#a39b8e"; ctx.font = `18px ${sans}`;
    const spec = specName(hero.id, hero.spec);
    ctx.fillText(`${spec === H.class ? H.class : `${spec} · ${H.class}`} · Lv ${hero.level}`, x + 108, y + 62);
    ctx.font = `bold 18px ${sans}`;
    [["Str", st.str, "#ff8a80"], ["Dex", st.dex, "#a8d672"], ["Int", st.int, "#7cc0ff"]].forEach(([l, v, c], k) => { ctx.fillStyle = c; ctx.fillText(`${l} ${v}`, x + 108 + k * 78, y + 88); });
    y += 120;
    ctx.fillStyle = "#ece6da"; ctx.font = `17px ${sans}`;
    ctx.fillText(`HP ${st.hp}   AP ${st.ap}   SP ${st.sp.toFixed(1)}   Init ${st.init}   Hand ${st.hand}`, x, y); y += 30;

    const section = title => { ctx.fillStyle = "#f5d156"; ctx.font = `600 19px ${serif}`; ctx.fillText(title, x, y); y += 24; ctx.font = `16px ${sans}`; };
    const talents = st.talents.filter(t => t.active).map(t => D.talents[t.id]?.name).filter(Boolean);
    if (talents.length) { section("Talents"); ctx.fillStyle = "#d6cfc2"; for (const l of wrap(ctx, talents.join(" · "), cw)) { ctx.fillText(l, x, y); y += 21; } y += 8; }
    const gear = SLOTS.map(s => hero.gear?.[s]).filter(Boolean);
    if (gear.length) {
      section("Gear");
      for (const p of gear.slice(0, 10)) { const it = D.items[p.item]; if (!it) continue; ctx.fillStyle = RARITY[p.rarity || it.rarity] || "#d8d2c4"; ctx.fillText(`${it.name}${p.tier > 1 ? `  (${"I II III IV V".split(" ")[p.tier - 1]})` : ""}`.slice(0, 44), x, y); y += 21; }
      y += 8;
    }
    const deck = activeDeck(hero);
    if (deck.length) {
      section(`Deck · ${deck.length} cards`);
      const counts = new Map();
      deck.forEach(c => { const key = `${c.id}|${c.rank || 1}|${c.mastered ? chosenMastery(c) || "m" : ""}`; counts.set(key, (counts.get(key) || 0) + 1); });
      const rows = [...counts.entries()].map(([k, n]) => { const [id, rank, m] = k.split("|"); return { id, rank: +rank, m, n }; })
        .sort((a, b) => !!b.m - !!a.m || b.rank - a.rank || (D.cards[a.id]?.name || "").localeCompare(D.cards[b.id]?.name || ""));
      for (const r of rows.slice(0, 16)) {
        ctx.fillStyle = r.m ? "#ffd76a" : "#d6cfc2";
        const label = `${r.m ? "✦ " : ""}${D.cards[r.id]?.name || r.id}${r.n > 1 ? ` ×${r.n}` : ""}${r.rank > 1 ? "  " + "◆".repeat(Math.min(r.rank, 6)) : ""}${r.m && r.m !== "m" ? `  (${modInfo(r.m).title})` : ""}`;
        ctx.fillText(label.slice(0, 48), x, y); y += 21;
      }
      if (rows.length > 16) { ctx.fillStyle = "#a39b8e"; ctx.fillText(`…and ${rows.length - 16} more`, x, y); y += 21; }
    }
    maxY = Math.max(maxY, y);
  }
  let y = maxY + 14;
  if (party.teamNote) {
    ctx.fillStyle = "#f5d156"; ctx.font = `600 20px ${serif}`; ctx.fillText("Team plan", 30, y); y += 26;
    ctx.fillStyle = "#d6cfc2"; ctx.font = `17px ${sans}`;
    for (const l of wrap(ctx, party.teamNote.replace(/\n+/g, " · "), W - 60).slice(0, 6)) { ctx.fillText(l, 30, y); y += 22; }
    y += 6;
  }
  ctx.fillStyle = "#6f685d"; ctx.font = `15px ${sans}`;
  ctx.fillText(`Made with Gordian Quest Party Builder · ${location.host || "local"}`, 30, y + 14);
  // crop to content
  const out = document.createElement("canvas");
  out.width = W; out.height = Math.max(420, y + 34);
  const o = out.getContext("2d");
  o.drawImage(cv, 0, 0);
  o.strokeStyle = "#8c8376"; o.lineWidth = 6; o.strokeRect(3, 3, W - 6, out.height - 6);
  return out;
}

/** Modal with a preview and Download / Copy buttons. */
export async function shareImageDialog(party = S.party) {
  let canvas;
  try { canvas = await drawPartyImage(party); } catch (e) { return toast(e.message); }
  const url = canvas.toDataURL("image/png");
  const name = (party.name || "party").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "party";
  openModal("Share as image", h("div", { class: "share-image" },
    h("p", { class: "muted" }, "Ready to post on Reddit, Discord or Steam. The image is made in your browser."),
    h("img", { src: url, alt: `${party.name} — party overview`, class: "share-preview" }),
    h("div", { class: "row" },
      h("a", { class: "btn gold", href: url, download: `${name}.png` }, "⤓ Download PNG"),
      h("button", { class: "btn", onClick: async () => {
        try {
          const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          toast("Image copied — paste it into Discord or Reddit");
        } catch { toast("Your browser can't copy images — use Download instead"); }
      } }, "Copy image"))), { wide: true });
}
