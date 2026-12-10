"""Build the deployable site: web/ -> dist/ with cache-busting, so visitors never mix old and new files after an update.

* stamps web/version.json (tools/stamp_version.py logic) and appends ?v=<version> to every JS module import,
  the stylesheet, the app script and the data/*.json fetches;
* makes the link-preview image URL absolute when --site-url is given (Discord/Reddit need absolute og:image URLs);
* drops files that are only for local development.

usage: python3 tools/build_site.py [--site-url https://user.github.io/repo/] [--out dist]
"""
import argparse, json, os, re, shutil, time

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
WEB = os.path.join(ROOT, "web")
SKIP_DIRS = {"supabase"}            # schema is documented in the repo; not needed on the site


def newest_mtime():
    t = 0
    for d, _, files in os.walk(WEB):
        for f in files:
            if f != "version.json":
                t = max(t, os.path.getmtime(os.path.join(d, f)))
    return time.strftime("%Y%m%d%H%M%S", time.gmtime(t))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site-url", default="")
    ap.add_argument("--out", default=os.path.join(ROOT, "dist"))
    a = ap.parse_args()
    sha = os.environ.get("GITHUB_SHA", "")
    v = sha[:10] if sha else newest_mtime()          # CI: the commit id; locally: the newest file time
    out = os.path.abspath(a.out)
    if os.path.exists(out):
        shutil.rmtree(out)
    shutil.copytree(WEB, out, ignore=lambda d, names: [n for n in names if n in SKIP_DIRS and os.path.samefile(d, WEB)])
    json.dump({"v": v}, open(os.path.join(out, "version.json"), "w"))

    q = f"?v={v}"
    # relative ES module specifiers: from "./x.js" / from "../x.js" / import("./x.js")
    spec = re.compile(r'''((?:from|import)\s*\(?\s*["'])(\.{1,2}/[^"'?]+\.js)(["'])''')
    n_js = 0
    for d, _, files in os.walk(os.path.join(out, "js")):
        for f in files:
            if not f.endswith(".js"):
                continue
            p = os.path.join(d, f)
            s = open(p, encoding="utf-8").read()
            s2 = spec.sub(lambda m: m.group(1) + m.group(2) + q + m.group(3), s)
            if f == "data.js":   # data files: fetch(`data/${f}.json`)
                s2 = s2.replace("fetch(`data/${f}.json`)", "fetch(`data/${f}.json" + q + "`)")
            if s2 != s:
                n_js += 1
                open(p, "w", encoding="utf-8").write(s2)
    idx = os.path.join(out, "index.html")
    s = open(idx, encoding="utf-8").read()
    s = s.replace('src="js/app.js"', f'src="js/app.js{q}"').replace('href="css/app.css"', f'href="css/app.css{q}"')
    if a.site_url:
        base = a.site_url if a.site_url.endswith("/") else a.site_url + "/"
        s = s.replace('content="assets/og.png"', f'content="{base}assets/og.png"').replace('<meta property="og:url" content="">', f'<meta property="og:url" content="{base}">')
    open(idx, "w", encoding="utf-8").write(s)
    open(os.path.join(out, ".nojekyll"), "w").close()        # GitHub Pages: serve files as-is
    print(f"built {out} (version {v}, {n_js} JS files versioned){' for ' + a.site_url if a.site_url else ''}")


if __name__ == "__main__":
    main()
