"""Local dev server for web/ that stops the browser from caching files (avoids mixing old and new JS modules).
usage: python3 tools/serve.py [port]   (default 8765, binds to 127.0.0.1 only)"""
import functools, http.server, json, os, sys

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "web")


# config.js served locally. By default the community database is switched OFF (local mode), so local testing can never
# post to the live site's database. GQB_CONFIG='{"…"}' serves a custom config (tests); GQB_LIVE=1 serves the real web/config.js.
LOCAL_CONFIG = json.dumps({"supabaseUrl": "", "supabaseAnonKey": "", "githubRepo": "B-Man-AltF4/gordian-quest-builder", "goatcounter": ""})
CONFIG_OVERRIDE = None if os.environ.get("GQB_LIVE") == "1" else (os.environ.get("GQB_CONFIG") or LOCAL_CONFIG)


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if CONFIG_OVERRIDE and self.path.split("?")[0] == "/config.js":
            data = ("export const CONFIG = " + CONFIG_OVERRIDE + ";\n").encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        return super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, must-revalidate")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):   # keep the console quiet; errors still show
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    handler = functools.partial(NoCacheHandler, directory=WEB)
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), handler) as srv:
        mode = "LIVE community database" if CONFIG_OVERRIDE is None else ("custom config" if os.environ.get("GQB_CONFIG") else "offline community (local mode)")
        print(f"serving {os.path.abspath(WEB)} on http://127.0.0.1:{port} (no-cache, {mode})", flush=True)
        srv.serve_forever()
