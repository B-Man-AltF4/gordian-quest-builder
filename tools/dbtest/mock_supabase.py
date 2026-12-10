"""Tiny stand-in for Supabase's HTTP API, for end-to-end tests of web/js/community-backend.js in shared mode.

/auth/v1/signup and /auth/v1/token?grant_type=refresh_token issue HS256 JWTs (role authenticated, a new random user id
per sign-up — like Supabase's anonymous sign-in); /rest/v1/* is proxied to a real PostgREST (default 127.0.0.1:3300)
running against a Postgres that has tools/dbtest/shim.sql + web/supabase/schema.sql applied.
usage: python3 tools/dbtest/mock_supabase.py [port] [postgrest_url]
"""
import base64, hashlib, hmac, http.server, json, sys, time, urllib.error, urllib.request, uuid

SECRET = b"test-secret-test-secret-test-secret-123"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
REST = sys.argv[2] if len(sys.argv) > 2 else "http://127.0.0.1:3300"


def b64(d):
    return base64.urlsafe_b64encode(d).rstrip(b"=").decode()


def jwt(sub):
    head = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = b64(json.dumps({"sub": sub, "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 3600}).encode())
    sig = b64(hmac.new(SECRET, f"{head}.{body}".encode(), hashlib.sha256).digest())
    return f"{head}.{body}.{sig}"


def session(sub):
    return {"access_token": jwt(sub), "refresh_token": "r-" + sub, "expires_in": 3600, "token_type": "bearer", "user": {"id": sub}}


class H(http.server.BaseHTTPRequestHandler):
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "apikey, authorization, content-type, prefer, x-client-info")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Expose-Headers", "content-range")

    def reply(self, code, body, ctype="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204); self.cors(); self.end_headers()

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def handle_any(self):
        if self.path.startswith("/auth/v1/signup"):
            self.body()
            return self.reply(200, session(str(uuid.uuid4())))
        if self.path.startswith("/auth/v1/token"):
            rt = json.loads(self.body() or b"{}").get("refresh_token", "")
            if not rt.startswith("r-"):
                return self.reply(400, {"error": "invalid_grant"})
            return self.reply(200, session(rt[2:]))
        if self.path.startswith("/rest/v1/"):
            req = urllib.request.Request(REST + self.path[len("/rest/v1"):], data=self.body() or None, method=self.command)
            for h in ("Authorization", "Prefer", "Content-Type"):
                if self.headers.get(h):
                    req.add_header(h, self.headers[h])
            try:
                with urllib.request.urlopen(req) as r:
                    return self.reply(r.status, r.read(), r.headers.get("Content-Type", "application/json"))
            except urllib.error.HTTPError as e:
                return self.reply(e.code, e.read(), e.headers.get("Content-Type", "application/json"))
        self.reply(404, {"message": "not found"})

    do_GET = do_POST = do_PATCH = do_DELETE = handle_any

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    print(f"mock supabase on http://127.0.0.1:{PORT} -> {REST}", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
