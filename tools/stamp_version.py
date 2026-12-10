"""Write web/version.json from the newest JS/CSS/data file, so open pages can tell a newer version is out.
usage: python3 tools/stamp_version.py   (run after changing the site; the deploy step should run it too)"""
import json, os, time
WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web")
newest = 0
for d in ("js", "js/views", "css", "data"):
    for f in os.listdir(os.path.join(WEB, d)):
        p = os.path.join(WEB, d, f)
        if os.path.isfile(p):
            newest = max(newest, os.path.getmtime(p))
v = time.strftime("%Y%m%d%H%M%S", time.gmtime(newest))
json.dump({"v": v}, open(os.path.join(WEB, "version.json"), "w"))
print("version", v)
