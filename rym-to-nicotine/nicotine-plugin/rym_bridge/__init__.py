"""Local HTTP bridge that lets a browser userscript start searches in Nicotine+.

The userscript on rateyourmusic.com calls http://127.0.0.1:8735/search?q=<artist album>.
Requests are dispatched onto the Nicotine+ main thread, so the Search tab opens
with the results, just as if the search had been typed in the GUI.
"""

import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from pynicotine.events import events
from pynicotine.pluginsystem import BasePlugin
from pynicotine.slskmessages import UserStatus

HOST = "127.0.0.1"
PORT = 8735

# Browsers always send Origin for cross-origin requests, userscript managers may
# send their own extension origin or nothing at all. Anything else is rejected,
# so random web pages cannot drive the Soulseek client.
ALLOWED_ORIGINS = (
    "https://rateyourmusic.com",
    "https://www.rateyourmusic.com"
)
ALLOWED_ORIGIN_PREFIXES = (
    "chrome-extension://",
    "moz-extension://",
    "safari-web-extension://"
)

MAX_QUERY_LENGTH = 200
MIN_SEARCH_INTERVAL = 1.0
MAIN_THREAD_TIMEOUT = 3.0


class RequestHandler(BaseHTTPRequestHandler):

    server_version = "RYMBridge/1.0"
    bridge = None  # Plugin instance, assigned when the server starts

    def log_message(self, format, *args):  # noqa: A002
        # Keep the Nicotine+ log clean; the plugin logs what matters itself.
        pass

    def _origin(self):
        return self.headers.get("Origin")

    def _origin_allowed(self):
        origin = self._origin()

        if not origin:
            # Local tools (curl, scripts) do not send Origin.
            return True

        return origin in ALLOWED_ORIGINS or origin.startswith(ALLOWED_ORIGIN_PREFIXES)

    def _send_cors_headers(self):
        origin = self._origin()

        if origin and self._origin_allowed():
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")

    def _respond(self, code, payload):
        body = json.dumps(payload).encode("utf-8")

        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):  # noqa: N802

        if not self._origin_allowed():
            self.send_error(403)
            return

        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome's private/local network access preflight.
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Max-Age", "600")
        self.end_headers()

    def do_GET(self):  # noqa: N802

        if not self._origin_allowed():
            self._respond(403, {"ok": False, "error": "origin_not_allowed"})
            return

        if self.bridge is None:
            self._respond(503, {"ok": False, "error": "bridge_not_ready"})
            return

        url = urlparse(self.path)

        if url.path != "/search":
            self._respond(404, {"ok": False, "error": "not_found"})
            return

        values = parse_qs(url.query).get("q") or []
        term = " ".join(values[0].split()) if values else ""

        if not term:
            self._respond(400, {"ok": False, "error": "empty_query"})
            return

        if len(term) > MAX_QUERY_LENGTH:
            self._respond(400, {"ok": False, "error": "query_too_long"})
            return

        code, payload = self.bridge.search(term)
        self._respond(code, payload)


class Plugin(BasePlugin):

    def init(self):
        self.server = None
        self.thread = None
        self.last_search_time = 0.0
        self.start_server()

    def disable(self):
        self.stop_server()

    def shutdown_notification(self):
        self.stop_server()

    # Server lifecycle

    def start_server(self):

        if self.server is not None:
            return

        RequestHandler.bridge = self

        try:
            self.server = ThreadingHTTPServer((HOST, PORT), RequestHandler)
        except OSError as exc:
            self.log("Can't listen on %s:%s (%s)", (HOST, PORT, exc))
            return

        self.thread = threading.Thread(
            target=self.server.serve_forever, name="RYM bridge", daemon=True
        )
        self.thread.start()
        self.log("Listening on http://%s:%s", (HOST, PORT))

    def stop_server(self):

        server, thread = self.server, self.thread
        self.server = self.thread = None

        if server is not None:
            server.shutdown()
            server.server_close()

        if thread is not None and thread.is_alive():
            thread.join(timeout=2)

    # Main thread helpers

    def run_in_main_thread(self, callback, *args):

        result = {}
        done = threading.Event()

        def wrapper():
            try:
                result["value"] = callback(*args)
            except Exception as exc:  # pylint: disable=broad-except
                result["error"] = exc
            finally:
                done.set()

        events.invoke_main_thread(wrapper)

        if not done.wait(MAIN_THREAD_TIMEOUT):
            raise TimeoutError("Nicotine+ did not respond in time")

        if "error" in result:
            raise result["error"]

        return result.get("value")

    # HTTP API

    def search(self, term):

        now = time.monotonic()

        if now - self.last_search_time < MIN_SEARCH_INTERVAL:
            return 429, {"ok": False, "error": "too_many_requests"}

        try:
            self.run_in_main_thread(self._search, term)
        except ConnectionError:
            return 503, {"ok": False, "error": "not_connected"}
        except TimeoutError:
            return 504, {"ok": False, "error": "timeout"}
        except Exception as exc:  # pylint: disable=broad-except
            self.log("Search failed: %s", (exc,))
            return 500, {"ok": False, "error": "search_failed"}

        self.last_search_time = now
        return 200, {"ok": True, "term": term}

    def _search(self, term):

        if self.core.users.login_status == UserStatus.OFFLINE:
            raise ConnectionError("Nicotine+ is not connected to the Soulseek network")

        self.core.search.do_search(term, "global", switch_page=True)
