// Tiny DOM helpers.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "html") el.innerHTML = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function img(src, cls = "", alt = "") {
  const i = h("img", { src, class: cls, alt, loading: "lazy", draggable: "false" });
  i.addEventListener("error", () => i.classList.add("img-missing"), { once: true });
  return i;
}

// ---------- tooltip ----------
const tip = () => document.getElementById("tooltip");
export function bindTooltip(el, contentFn) {
  el.addEventListener("mouseenter", e => showTip(contentFn(), e));
  el.addEventListener("mousemove", moveTip);
  el.addEventListener("mouseleave", hideTip);
  return el;
}
export function showTip(content, e) {
  const t = tip();
  t.innerHTML = "";
  if (typeof content === "string") t.innerHTML = content; else if (content) t.append(content);
  if (!content) return;
  t.hidden = false;
  moveTip(e);
}
function moveTip(e) {
  const t = tip();
  if (t.hidden) return;
  const pad = 16, w = t.offsetWidth, hgt = t.offsetHeight;
  let x = e.clientX + pad, y = e.clientY + pad;
  if (x + w > innerWidth - 8) x = e.clientX - w - pad;
  if (y + hgt > innerHeight - 8) y = Math.max(8, innerHeight - hgt - 8);
  t.style.left = Math.max(8, x) + "px";
  t.style.top = y + "px";
}
export function hideTip() { tip().hidden = true; }

// ---------- modal ----------
export function openModal(title, body, { wide = false, onClose } = {}) {
  const root = document.getElementById("modal-root");
  const opener = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.remove(); hideTip(); removeEventListener("keydown", onKey, true);
    if (opener && opener.focus && document.contains(opener)) opener.focus({ preventScroll: true });
    onClose && onClose();
  };
  const wrap = h("div", { class: "modal-wrap", onMousedown: e => { if (e.target === wrap) close(); } },
    h("div", { class: "modal panel" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title },
      h("div", { class: "modal-head" }, h("h2", {}, title), h("button", { class: "btn-x", title: "Close (Esc)", "aria-label": "Close", onClick: close }, "✕")),
      h("div", { class: "modal-body" }, body)));
  // Esc closes only the top-most dialog
  const onKey = e => { if (e.key === "Escape" && root.lastElementChild === wrap) { e.stopPropagation(); close(); } };
  root.append(wrap);
  addEventListener("keydown", onKey, true);
  // focus the first field (or the dialog) so keyboard users land inside it
  setTimeout(() => (wrap.querySelector("input:not([type=checkbox]):not([type=hidden]), textarea, select") || wrap.querySelector(".modal")).focus?.({ preventScroll: true }), 30);
  wrap.querySelector(".modal").tabIndex = -1;
  return close;
}

/** Small dropdown menu: menuButton(label, [{label, onClick, icon?, hint?} | "-"]). Closes on outside click / Esc. */
export function menuButton(label, items, { cls = "btn", title = "" } = {}) {
  const list = h("div", { class: "menu-list", role: "menu", hidden: true });
  const btn = h("button", { class: cls + " menu-btn", title, "aria-haspopup": "true", "aria-expanded": "false" }, label);
  const close = () => { list.hidden = true; btn.setAttribute("aria-expanded", "false"); removeEventListener("mousedown", outside, true); removeEventListener("keydown", key, true); };
  const outside = e => { if (!wrap.contains(e.target)) close(); };
  const key = e => { if (e.key === "Escape") { e.stopPropagation(); close(); btn.focus(); } };
  for (const it of items) {
    if (it === "-") { list.append(h("div", { class: "menu-sep" })); continue; }
    list.append(h("button", { class: "menu-item", role: "menuitem", onClick: () => { close(); it.onClick(); } },
      it.icon ? h("span", { class: "mi-ico" }, it.icon) : null,
      h("span", { class: "mi-text" }, h("span", {}, it.label), it.hint ? h("span", { class: "mi-hint" }, it.hint) : null)));
  }
  btn.addEventListener("click", () => {
    if (!list.hidden) return close();
    list.hidden = false; btn.setAttribute("aria-expanded", "true");
    addEventListener("mousedown", outside, true); addEventListener("keydown", key, true);
    list.querySelector(".menu-item")?.focus();
  });
  const wrap = h("div", { class: "menu" }, btn, list);
  return wrap;
}

export function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2400);
}
