// Minimal headless-Chromium driver over the DevTools protocol (no npm deps).
// usage: node tools/browse.mjs <script.json>
//   script: {"url": "...", "width": 1600, "height": 1000, "steps": [ {"eval": "js"} | {"wait": ms} | {"shot": "out.png"} | {"click": "css selector"} ]}
//   {"attach": 9222, ...}  -> drive an already-open (visible) browser on that debug port: no launch, no resize, url optional, never closed.
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";

const script = JSON.parse(readFileSync(process.argv[2], "utf8"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const attach = script.attach;
let port, chrome = null;
if (attach) port = attach;
else {
  const pw = join(homedir(), ".cache/ms-playwright");
  const dir = readdirSync(pw).filter(d => d.startsWith("chromium-")).sort().pop();
  const bin = join(pw, dir, "chrome-linux64/chrome");
  port = 9333 + Math.floor(Math.random() * 500);
  const prof = mkdtempSync(join(tmpdir(), "gqb-"));
  chrome = spawn(bin, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, "--no-first-run",
    "--disable-gpu", `--window-size=${script.width || 1600},${script.height || 1000}`, "about:blank"], { stdio: "ignore" });
}
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    const pages = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(t => t.type === "page");
    target = attach ? (pages.find(t => t.url.includes(script.tab || "127.0.0.1:8765")) || pages[0]) : pages[0];
  } catch { /* not up yet */ }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener("open", r, { once: true }));
let id = 0; const pending = new Map(); const logs = [];
ws.addEventListener("message", ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  if (m.method === "Runtime.consoleAPICalled") logs.push(`[console.${m.params.type}] ` + m.params.args.map(a => a.value ?? a.description).join(" "));
  if (m.method === "Runtime.exceptionThrown") logs.push("[exception] " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === "Log.entryAdded" && m.params.entry.level !== "verbose") logs.push(`[${m.params.entry.level}] ${m.params.entry.text} ${m.params.entry.url || ""}`);
});
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
if (!attach) await send("Emulation.setDeviceMetricsOverride", { width: script.width || 1600, height: script.height || 1000, deviceScaleFactor: 1, mobile: false });
if (script.url) { await send("Page.navigate", { url: script.url }); await sleep(script.initialWait || 2500); }
if (attach) console.log("attached:", target.url);
for (const st of script.steps || []) {
  if (st.wait) await sleep(st.wait);
  if (st.reload) { await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true }); await send("Page.reload", { ignoreCache: true }); await sleep(st.after ?? 2500); console.log("reloaded (no cache)"); }
  if (st.eval) {
    const r = await send("Runtime.evaluate", { expression: st.eval, awaitPromise: true, returnByValue: true });
    const v = r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description;
    if (v !== undefined) console.log("eval>", typeof v === "string" ? v : JSON.stringify(v));
    await sleep(st.after ?? 400);
  }
  if (st.click) {
    const r = await send("Runtime.evaluate", { expression: `(()=>{const e=document.querySelector(${JSON.stringify(st.click)}); if(!e) return 'missing'; e.scrollIntoView({block:'center'}); e.click(); return 'ok'})()`, returnByValue: true });
    console.log("click", st.click, r.result?.result?.value);
    await sleep(st.after ?? 500);
  }
  if (st.files) {   // {"files": {"selector": "input[type=file]", "paths": ["/abs/file", ...]}}
    const doc = await send("DOM.getDocument", { depth: -1, pierce: true });
    const q = await send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: st.files.selector });
    await send("DOM.setFileInputFiles", { nodeId: q.result.nodeId, files: st.files.paths });
    console.log("files set", st.files.paths.length);
    await sleep(st.after ?? 1500);
  }
  if (st.mouse) {   // {"mouse": "css selector"} or {"mouse": [x, y]}: real pointer move via CDP (fires hover events like a user)
    let xy = st.mouse;
    if (typeof xy === "string") {
      const r = await send("Runtime.evaluate", { expression: `(()=>{const e=document.querySelector(${JSON.stringify(st.mouse)}); if(!e) return null; const b=e.getBoundingClientRect(); return [b.x+b.width/2, b.y+b.height/2]})()`, returnByValue: true });
      xy = r.result?.result?.value;
    }
    if (xy) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: xy[0], y: xy[1] }); console.log("mouse", xy.map(Math.round).join(",")); }
    else console.log("mouse target missing", st.mouse);
    await sleep(st.after ?? 300);
  }
  if (st.drop) {   // {"drop": {"selector": "css", "paths": ["/abs/file-or-folder", ...]}}: real OS-style drag & drop via CDP
    const r = await send("Runtime.evaluate", { expression: `(()=>{const e=document.querySelector(${JSON.stringify(st.drop.selector)}); const b=e.getBoundingClientRect(); return [b.x+b.width/2, b.y+b.height/2]})()`, returnByValue: true });
    const [x, y] = r.result.result.value;
    const data = { items: [], files: st.drop.paths, dragOperationsMask: 1 };
    for (const type of ["dragEnter", "dragOver", "drop"]) await send("Input.dispatchDragEvent", { type, x, y, data });
    console.log("dropped", st.drop.paths.length);
    await sleep(st.after ?? 2500);
  }
  if (st.shot) {
    const r = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: !!st.full });
    writeFileSync(st.shot, Buffer.from(r.result.data, "base64"));
    console.log("shot", st.shot);
  }
}
console.log(logs.join("\n"));
ws.close(); if (chrome) chrome.kill();
