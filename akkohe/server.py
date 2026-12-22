"""Local web server. Listens on 127.0.0.1 only."""
import json
import os
import queue
import secrets
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import keycodes, protocol
from .service import parse_import

STATIC = os.path.join(os.path.dirname(__file__), "static")
FILES = {"/": ("index.html", "text/html; charset=utf-8"), "/app.js": ("app.js", "text/javascript; charset=utf-8"),
         "/style.css": ("style.css", "text/css; charset=utf-8")}
MAX_BODY = 4 << 20


def tables():
    def row(f):
        return {"id": f[0], "v": list(f[1]), "group": f[2], "en": f[3], "ru": f[4]}

    return {"functions": [row(f) for f in keycodes.FUNCTIONS], "gamepad": [row(f) for f in keycodes.GAMEPAD],
            "lights": protocol.LIGHTS, "lightOptions": protocol.LIGHT_OPTIONS, "rates": protocol.RATES,
            "macros": protocol.MACROS, "macroLimit": protocol.MACRO_LIMIT}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    service = token = None

    def log_message(self, *args):
        pass

    def _host_ok(self):
        """Reject DNS rebinding: a foreign site that resolves to 127.0.0.1."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0]
        return host in ("127.0.0.1", "localhost")

    def _send(self, code, body, ctype="application/json; charset=utf-8"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "Bad host"})
        if self.path in FILES:
            name, ctype = FILES[self.path]
            with open(os.path.join(STATIC, name), "rb") as f:
                body = f.read()
            if name == "index.html":
                body = body.replace(b"%TOKEN%", self.token.encode())
            return self._send(200, body, ctype)
        if self.path == "/api/state":
            return self._send(200, self.service.snapshot())
        if self.path == "/api/tables":
            return self._send(200, tables())
        if self.path == "/api/events":
            return self._events()
        self._send(404, {"error": "Not found"})

    def _events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        q = self.service.subscribe()
        try:
            while True:
                try:
                    msg = "data: %s\n\n" % json.dumps(q.get(timeout=5))
                except queue.Empty:
                    msg = ": ping\n\n"
                self.wfile.write(msg.encode())
                self.wfile.flush()
        except OSError:
            pass
        finally:
            self.service.unsubscribe(q)

    def do_POST(self):
        size = int(self.headers.get("Content-Length") or 0)
        given = (self.headers.get("X-Akkohe-Token") or "").encode()
        if not self._host_ok() or not secrets.compare_digest(given, self.token.encode()):
            self.close_connection = True
            return self._send(403, {"error": "Reload the page"})
        if not 0 <= size <= MAX_BODY:
            self.close_connection = True
            return self._send(413, {"error": "The file is too large"})
        raw = self.rfile.read(size)
        try:
            if self.path == "/api/parse":
                code, body = 200, {"result": parse_import(raw)}
            elif self.path == "/api/call":
                msg = json.loads(raw)
                code, body = 200, {"result": self.service.call(msg["method"], msg.get("args") or {})}
            else:
                code, body = 404, {"error": "Not found"}
        except OSError as e:  # includes HidError
            code, body = 503, {"error": str(e)}
        except (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError) as e:
            code, body = 400, {"error": str(e) or type(e).__name__}
        self._send(code, body)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != "nt"  # on Windows this flag would let two servers share the port

    def handle_error(self, request, client_address):
        pass  # the browser closed the connection


def make_server(service, port):
    handler = type("BoundHandler", (Handler,), {"service": service, "token": secrets.token_urlsafe(24)})
    return Server(("127.0.0.1", port), handler)
