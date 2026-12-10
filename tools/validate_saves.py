"""Compare the builder's stat engine with the values the game wrote into real save files.

For every levelled hero in each save folder it imports the save exactly like the website does, computes the build
with web/js/stats.js and compares max HP, AP, max SP, hand size and minimum deck size with the save's own numbers.
Needs the local site running (python3 tools/serve.py) and the headless driver tools/browse.mjs.

usage: python3 tools/validate_saves.py <save folder> [<save folder> ...]
"""
import json, os, subprocess, sys, tempfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

PROBE = r"""(async()=>{
  const m=await import('/js/saveimport.js'); const S=await import('/js/stats.js');
  const fs=[...document.querySelector('#probe').files]; const g=m.groupSlots(fs);
  const res={ok:0,bad:0,lines:[]};
  for (const [slot, files] of Object.entries(g.slots)) {
    const p=await m.parseSlot(+slot, files);
    for (const s of p.sessions) {
      const raw=JSON.parse(await files[s.kind].text()); const ids={};
      (function w(x){ if(x&&typeof x==='object'){ if(x['$id']) ids[x['$id']]=x; for(const v of Object.values(x)) w(v);} })(raw);
      const dr=x=>x&&x['$ref']?ids[x['$ref']]:x;
      for (const h of Object.values(s.heroes)) {
        if (h.level<2) continue;
        const st=dr(dr(raw.heroes[h.id]).stats); const c=S.computeStats(h);
        const cmp=[['hp',c.hp,st.maxHp],['ap',c.ap,st.maxAp],['sp',+c.sp.toFixed(2),+(+st.maxSp||0).toFixed(2)],['hand',c.hand,st.maxCardsInHand],['minDeck',c.minDeck,st.minDeckSize]]
          .filter(x=>x[2]!=null);
        const diffs=cmp.filter(x=>x[1]!==x[2]);
        if (diffs.length) { res.bad++; res.lines.push(`slot${slot} ${s.kind} ${h.id} L${h.level}: `+diffs.map(d=>`${d[0]} builder ${d[1]} vs game ${d[2]}`).join(', ')); }
        else res.ok++;
      }
    }
  }
  return JSON.stringify(res);
})()"""


def run(folder):
    folder = os.path.abspath(folder)
    paths = [os.path.join(folder, f) for f in sorted(os.listdir(folder)) if f.lower().endswith(".autosave")]
    script = {"url": "http://127.0.0.1:8765/#/saves", "steps": [
        {"eval": "(()=>{const i=document.createElement('input');i.type='file';i.multiple=true;i.id='probe';document.body.append(i);return 'probe'})()"},
        {"files": {"selector": "#probe", "paths": paths}, "after": 300},
        {"eval": PROBE, "after": 200}]}
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
        json.dump(script, f)
    out = subprocess.run(["node", os.path.join(ROOT, "tools", "browse.mjs"), f.name], capture_output=True, text=True, timeout=300).stdout
    os.unlink(f.name)
    line = next((l[6:] for l in out.splitlines() if l.startswith('eval> {"ok"')), None)
    if not line:
        print(f"{folder}: no result\n{out[-800:]}")
        return 0, 1
    r = json.loads(line)
    print(f"{os.path.basename(folder.rstrip('/'))}: {r['ok']} match, {r['bad']} differ")
    for l in r["lines"]:
        print("   ", l)
    return r["ok"], r["bad"]


if __name__ == "__main__":
    tot_ok = tot_bad = 0
    for d in sys.argv[1:]:
        ok, bad = run(d)
        tot_ok += ok; tot_bad += bad
    print(f"TOTAL: {tot_ok} match, {tot_bad} differ")
    sys.exit(1 if tot_bad else 0)
