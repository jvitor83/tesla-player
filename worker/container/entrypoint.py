#!/usr/bin/env python3
"""
Container wrapper for the Tesla Player stream worker.

`server.py` stays 100% focused on Asuswrt-Merlin / Entware (and keeps running
there unchanged through `S99tesla-worker`). This wrapper only adapts the
runtime to containers / PaaS platforms:

- Binds to 0.0.0.0 and honours the platform-injected `$PORT`
  (Render, Railway, Cloud Run, Fly.io, Koyeb, Heroku-like platforms...).
- Loads the token from `WORKER_TOKEN` or from a secret file
  (`WORKER_TOKEN_FILE`, default `/run/secrets/worker_token`), fail-closed.
- Optional `PUBLIC_URL` to force the public origin used in signed `/proxy` URLs
  when the platform proxy does not forward `X-Forwarded-Proto`/`Host` correctly.
- Optional `FRONTEND_UPSTREAM_URL` (e.g. `https://jvitor83.github.io/tesla-player`)
  to reverse-proxy the public web app under `/` for Same-Origin access (avoids
  Chromium Local Network Access blocks when running on a LAN/private IP).
- Full Private Network Access / CORS headers (`Access-Control-Allow-Private-Network: true`,
  reflected `Origin` + `Vary: Origin`, `GET, HEAD, POST, OPTIONS`, `*` + `Authorization`).
- Optional access log to stdout (`WORKER_ACCESS_LOG=1`).
- Graceful shutdown on SIGTERM/SIGINT (PID 1 ignores SIGTERM by default).
- `healthcheck` sub-command for Docker HEALTHCHECK (no curl/wget needed).

Usage:
    python entrypoint.py              # start the worker
    python entrypoint.py healthcheck  # exit 0 if /health answers 200
"""

from collections import OrderedDict
import gzip
import os
import posixpath
import signal
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

DEFAULT_PORT = 8787
DEFAULT_TOKEN_FILE = "/run/secrets/worker_token"
MIN_TOKEN_LENGTH = 16
WORKER_API_PATHS = frozenset({"/health", "/proxy", "/iptv/proxy", "/info", "/stream"})
CORS_BASE_HEADERS = (
    "Authorization",
    "Range",
    "Content-Type",
    "X-IPTV-User-Agent",
    "X-IPTV-Referer",
    "X-IPTV-Accept-Gzip",
)


def log(msg):
    print(f"[tesla-worker] {msg}", file=sys.stderr, flush=True)


def resolve_port():
    raw = (os.environ.get("PORT") or "").strip() or str(DEFAULT_PORT)
    try:
        port = int(raw)
    except ValueError:
        log(f"ERRO: PORT invalida: {raw!r}")
        sys.exit(1)
    if not 1 <= port <= 65535:
        log(f"ERRO: PORT fora do intervalo 1-65535: {port}")
        sys.exit(1)
    return port


def resolve_token():
    token = (os.environ.get("WORKER_TOKEN") or "").strip()
    source = "WORKER_TOKEN"
    if not token:
        token_file = (os.environ.get("WORKER_TOKEN_FILE") or "").strip() or DEFAULT_TOKEN_FILE
        source = token_file
        try:
            with open(token_file, "r", encoding="utf-8") as fh:
                token = fh.read().strip()
        except FileNotFoundError:
            token = ""
        except OSError as err:
            log(f"ERRO: nao foi possivel ler {token_file}: {err}")
            sys.exit(1)

    if not token:
        log(
            "ERRO: token nao configurado. Defina a variavel WORKER_TOKEN "
            f"(ou monte um secret em {DEFAULT_TOKEN_FILE} / WORKER_TOKEN_FILE).\n"
            "  Gere um token forte com:\n"
            "    python3 -c 'import secrets; print(secrets.token_urlsafe(32))'\n"
            "    # ou: openssl rand -base64 32 | tr '+/' '-_' | tr -d '='"
        )
        sys.exit(1)

    if len(token) < MIN_TOKEN_LENGTH:
        log(
            f"ERRO: token muito curto ({len(token)} caracteres, minimo {MIN_TOKEN_LENGTH}). "
            "Use um token aleatorio forte (ex.: secrets.token_urlsafe(32))."
        )
        sys.exit(1)

    return token, source


def run_healthcheck():
    port = resolve_port()
    try:
        with urlopen(f"http://127.0.0.1:{port}/health", timeout=4) as res:
            sys.exit(0 if res.status == 200 else 1)
    except Exception as err:  # noqa: BLE001 - any failure means unhealthy
        print(f"unhealthy: {err}", file=sys.stderr)
        sys.exit(1)


class _FrontendAssetCache:
    def __init__(self, max_bytes=16 * 1024 * 1024, max_item_bytes=4 * 1024 * 1024):
        self._lock = threading.Lock()
        self._entries = OrderedDict()
        self._total_bytes = 0
        self._max_bytes = max_bytes
        self._max_item_bytes = max_item_bytes

    def get(self, key):
        with self._lock:
            entry = self._entries.get(key)
            if entry is not None:
                self._entries.move_to_end(key)
            return entry

    def put(self, key, entry):
        size = len(entry["body"])
        if size > self._max_item_bytes:
            return
        with self._lock:
            old = self._entries.pop(key, None)
            if old is not None:
                self._total_bytes -= len(old["body"])
            while self._entries and self._total_bytes + size > self._max_bytes:
                _, evicted = self._entries.popitem(last=False)
                self._total_bytes -= len(evicted["body"])
            self._entries[key] = entry
            self._total_bytes += size


def _sanitize_frontend_path(raw_path):
    path = raw_path or "/"
    if "\\" in path or "\x00" in path:
        return None
    if any(seg == ".." for seg in path.split("/")):
        return None
    had_trailing_slash = path.endswith("/")
    normalized = posixpath.normpath(path)
    if not normalized.startswith("/"):
        normalized = "/" + normalized
    if had_trailing_slash and not normalized.endswith("/"):
        normalized += "/"
    return normalized


def main():
    host = (os.environ.get("WORKER_HOST") or "").strip() or "0.0.0.0"
    port = resolve_port()
    token, token_source = resolve_token()
    public_url = (os.environ.get("PUBLIC_URL") or "").strip().rstrip("/")
    frontend_url = (os.environ.get("FRONTEND_UPSTREAM_URL") or "").strip().rstrip("/")
    access_log = (os.environ.get("WORKER_ACCESS_LOG") or "").strip().lower() in ("1", "true", "yes", "on")

    if public_url and not public_url.startswith(("http://", "https://")):
        log(f"ERRO: PUBLIC_URL deve comecar com https:// (recebido: {public_url!r})")
        sys.exit(1)

    if frontend_url and not frontend_url.startswith(("http://", "https://")):
        log(f"ERRO: FRONTEND_UPSTREAM_URL deve comecar com http:// ou https:// (recebido: {frontend_url!r})")
        sys.exit(1)

    # server.py reads its configuration from the environment at import time,
    # so everything must be set BEFORE importing it.
    os.environ["HOST"] = host
    os.environ["PORT"] = str(port)
    os.environ["WORKER_TOKEN"] = token

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import server  # noqa: E402  (the unchanged Asuswrt-Merlin worker)

    asset_cache = _FrontendAssetCache()
    upstream_ssl_ctx = getattr(server, "SSL_CTX", None)

    class ContainerWorkerHandler(server.TeslaWorkerHandler):
        def get_origin(self):
            if public_url:
                return public_url
            return super().get_origin()

        def _cors_origin(self):
            origin = (self.headers.get("Origin") or "").strip()
            return origin if origin else "*"

        def _cors_allow_headers(self):
            req_hdrs = (self.headers.get("Access-Control-Request-Headers") or "").strip()
            merged = ["*"]
            seen = {"*"}
            for name in CORS_BASE_HEADERS:
                low = name.lower()
                if low not in seen:
                    merged.append(name)
                    seen.add(low)
            if req_hdrs:
                for raw in req_hdrs.split(","):
                    name = raw.strip()
                    low = name.lower()
                    if name and low not in seen:
                        merged.append(name)
                        seen.add(low)
            return ", ".join(merged)

        def send_response(self, code, message=None):
            self._pna_header_sent = False
            self._vary_origin_sent = False
            self._needs_vary_origin = False
            super().send_response(code, message)

        def send_header(self, keyword, value):
            low = keyword.lower()
            if low == "access-control-allow-private-network":
                self._pna_header_sent = True
            elif low == "vary" and "origin" in str(value).lower():
                self._vary_origin_sent = True
            elif low == "access-control-allow-origin" and str(value).strip() == "*":
                reflected = self._cors_origin()
                value = reflected
                if reflected != "*":
                    self._needs_vary_origin = True
            elif low == "access-control-allow-methods" and "POST" not in str(value).upper():
                value = "GET, HEAD, POST, OPTIONS"
            super().send_header(keyword, value)

        def end_headers(self):
            if getattr(self, "_needs_vary_origin", False) and not getattr(self, "_vary_origin_sent", False):
                super().send_header("Vary", "Origin")
                self._vary_origin_sent = True
            if not getattr(self, "_pna_header_sent", False):
                super().send_header("Access-Control-Allow-Private-Network", "true")
                self._pna_header_sent = True
            super().end_headers()

        def do_OPTIONS(self):
            self.send_response(204)
            origin = self._cors_origin()
            self.send_header("Access-Control-Allow-Origin", origin)
            if origin != "*":
                self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", self._cors_allow_headers())
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_HEAD(self):
            if frontend_url and self._is_frontend_request():
                self._handle_frontend_proxy(is_head=True)
                return
            super().do_HEAD()

        def do_GET(self):
            if frontend_url and self._is_frontend_request():
                self._handle_frontend_proxy(is_head=False)
                return
            super().do_GET()

        def _is_frontend_request(self):
            pathname = urlparse(self.path or "/").path or "/"
            return pathname not in WORKER_API_PATHS

        def _send_frontend_entry(self, entry, pathname, is_head):
            body = entry["body"]
            gzipped = entry["gzipped"]
            client_accepts_gzip = "gzip" in (self.headers.get("Accept-Encoding") or "").lower()
            if gzipped and not client_accepts_gzip:
                try:
                    body = gzip.decompress(body)
                    gzipped = False
                except OSError:
                    pass
            is_immutable = pathname.startswith("/assets/")
            is_html = "text/html" in entry["content_type"].lower() or pathname in ("/", "/index.html", "/pair/", "/pair/index.html")
            self.send_response(entry["status"])
            self.send_header("Content-Type", entry["content_type"])
            self.send_header("Content-Length", str(len(body)))
            if gzipped:
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Vary", "Accept-Encoding")
            if is_immutable:
                self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            elif is_html:
                self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
                self.send_header("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
            elif entry["cache_control"]:
                self.send_header("Cache-Control", entry["cache_control"])
            else:
                self.send_header("Cache-Control", "public, max-age=3600")
            self.send_header("X-Tesla-Worker-Proxy", "frontend")
            self.end_headers()
            if not is_head and body:
                self.wfile.write(body)

        def _handle_frontend_proxy(self, is_head=False):
            pathname = _sanitize_frontend_path(urlparse(self.path or "/").path or "/")
            if pathname is None:
                self.send_json(400, {"error": "Invalid path"})
                return
            if pathname == "/pair":
                self.send_response(302)
                self.send_header("Location", "/pair/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if pathname in ("/tesla-player", "/tesla-player/"):
                self.send_response(302)
                self.send_header("Location", "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            if pathname.startswith("/assets/"):
                cached = asset_cache.get(pathname)
                if cached is not None:
                    self._send_frontend_entry(cached, pathname, is_head=is_head)
                    return

            upstream_url = f"{frontend_url}{pathname}"
            try:
                req = Request(
                    upstream_url,
                    method="GET",
                    headers={
                        "User-Agent": "Mozilla/5.0 TeslaPlayerWorkerProxy/1.0",
                        "Accept": self.headers.get("Accept") or "*/*",
                        "Accept-Encoding": "gzip",
                    },
                )
                open_kwargs = {"timeout": 15.0}
                if upstream_url.startswith("https://") and upstream_ssl_ctx is not None:
                    open_kwargs["context"] = upstream_ssl_ctx
                with urlopen(req, **open_kwargs) as resp:
                    entry = {
                        "status": resp.status,
                        "body": resp.read(),
                        "content_type": resp.headers.get("Content-Type") or "application/octet-stream",
                        "gzipped": (resp.headers.get("Content-Encoding") or "").strip().lower() == "gzip",
                        "cache_control": resp.headers.get("Cache-Control") or "",
                    }
                if entry["status"] == 200:
                    asset_cache.put(pathname, entry)
                self._send_frontend_entry(entry, pathname, is_head=is_head)
            except HTTPError as err:
                err_body = err.read() if err.fp else b""
                ctype = err.headers.get("Content-Type") if err.headers else None
                self.send_response(err.code)
                self.send_header("Content-Type", ctype or "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(err_body)))
                self.send_header("X-Tesla-Worker-Proxy", "frontend")
                self.end_headers()
                if not is_head and err_body:
                    self.wfile.write(err_body)
            except (URLError, OSError, TimeoutError) as err:
                stale = asset_cache.get(pathname)
                if stale is not None:
                    self._send_frontend_entry(stale, pathname, is_head=is_head)
                    return
                self.send_json(502, {"error": "Frontend upstream unavailable", "detail": str(err)})

        def log_message(self, format, *args):  # noqa: A002 - signature from BaseHTTPRequestHandler
            if access_log:
                # Never log the query string: it can contain ?token= or signed URLs.
                path_only = (self.path or "").split("?", 1)[0]
                status = args[1] if len(args) > 1 else "-"
                log(f"{self.address_string()} {self.command} {path_only} {status}")

    httpd = server.ReusableThreadingHTTPServer((host, port), ContainerWorkerHandler)

    def handle_stop(signum, _frame):
        log(f"sinal {signal.Signals(signum).name} recebido, encerrando...")
        # shutdown() blocks until serve_forever() exits, so call it from another thread.
        threading.Thread(target=httpd.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, handle_stop)
    signal.signal(signal.SIGINT, handle_stop)

    log(f"Worker ativo em http://{host}:{port} (token via {token_source})")
    if frontend_url:
        log(f"Proxy reverso de front-end ativo: / -> {frontend_url}")
    if public_url:
        log(f"PUBLIC_URL fixada: {public_url}")
        target = public_url if frontend_url else "https://jvitor83.github.io/tesla-player"
        log(f"Link de configuracao do Tesla: {target}/#worker={public_url}&token=<SEU_TOKEN>")

    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
        log("Worker encerrado.")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "healthcheck":
        run_healthcheck()
    main()
