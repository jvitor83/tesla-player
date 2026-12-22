"""
Android / Chaquopy wrapper for the Tesla Player stream worker.

`server.py` (copied from `worker/server.py` at build time) remains untouched so
Asuswrt-Merlin / Entware stays the exact same codebase. This wrapper:

- Wraps `server.ReusableThreadingHTTPServer` in TLS (HTTPS) using the valid
  Let's Encrypt (or imported) certificate stored in the app's private directory.
- Performs the TLS handshake inside each client worker thread so a stalled TCP
  connection cannot block `accept()`.
- Supports hot-reloading the TLS certificate (`reload_certificate`) without
  restarting the server.
- Reverse-proxies the public Tesla Player web app (default:
  `https://jvitor83.github.io/tesla-player`) under `/` so the Tesla browser can
  open `https://<your-domain>:<port>/` **Same-Origin** (private -> private),
  completely avoiding Chromium's silent Local Network Access (LNA) block.
- Sends full Private Network Access / CORS headers (`Access-Control-Allow-Private-Network: true`,
  reflected `Origin` + `Vary: Origin`, `GET, HEAD, POST, OPTIONS`, and `*` + `Authorization`)
  on `OPTIONS` preflight and API responses for cross-origin access where supported.
- Caches immutable `/assets/*` bundles in RAM (and falls back to cached HTML if
  cellular drops briefly) so reloads over Hotspot Wi-Fi are near-instant.
- Forces `get_origin()` to the configured `https://<domain>:<port>` so signed
  `/proxy` URLs always point back to the phone over HTTPS.
- Updates `server.WORKER_TOKEN`, `HOST`, `PORT` and `PROXY_TTL_SECONDS` on
  every start (in Android the Python interpreter stays alive across restarts).
- Streams sanitized logs (never logging query strings/tokens) back to Kotlin.
"""

from collections import OrderedDict
import gzip
import os
import posixpath
import ssl
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

DEFAULT_FRONTEND_URL = "https://jvitor83.github.io/tesla-player"
WORKER_API_PATHS = frozenset({"/health", "/proxy", "/iptv/proxy", "/info", "/stream"})
CORS_BASE_HEADERS = (
    "Authorization",
    "Range",
    "Content-Type",
    "X-IPTV-User-Agent",
    "X-IPTV-Referer",
    "X-IPTV-Accept-Gzip",
)
FRONTEND_PROXY_TIMEOUT = 15.0
FRONTEND_CACHE_MAX_BYTES = 16 * 1024 * 1024
FRONTEND_CACHE_MAX_ITEM_BYTES = 4 * 1024 * 1024

_lock = threading.RLock()
_httpd = None
_thread = None
_log_callback = None
_server_mod = None
_public_url_box = [""]


def _emit(msg):
    cb = _log_callback
    if cb is not None:
        try:
            cb.onLog(str(msg))
            return
        except Exception:
            pass
    print(f"[android-worker] {msg}", file=sys.stderr, flush=True)


def _build_tls_context(cert_file, key_file):
    if not cert_file or not os.path.isfile(cert_file):
        raise FileNotFoundError(f"Certificate not found: {cert_file}")
    if not key_file or not os.path.isfile(key_file):
        raise FileNotFoundError(f"Private key not found: {key_file}")

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    # Disable TLS compression (CRIME)
    if hasattr(ssl, "OP_NO_COMPRESSION"):
        ctx.options |= ssl.OP_NO_COMPRESSION
    ctx.load_cert_chain(certfile=cert_file, keyfile=key_file)
    return ctx


def _load_server_module(host, port, token, proxy_ttl):
    global _server_mod
    os.environ["HOST"] = host
    os.environ["PORT"] = str(port)
    os.environ["WORKER_TOKEN"] = token
    os.environ["PROXY_TTL_SECONDS"] = str(proxy_ttl)

    if _server_mod is None:
        here = os.path.dirname(os.path.abspath(__file__))
        if here not in sys.path:
            sys.path.insert(0, here)
        import server as srv  # noqa: E402

        _server_mod = srv
    else:
        # Chaquopy keeps the Python process alive across Stop/Start on Android.
        _server_mod.HOST = host
        _server_mod.PORT = int(port)
        _server_mod.WORKER_TOKEN = token
        _server_mod.PROXY_TTL_SECONDS = int(proxy_ttl)

    return _server_mod


class _FrontendAssetCache:
    """Bounded thread-safe LRU cache for reverse-proxied frontend responses."""

    def __init__(self, max_bytes=FRONTEND_CACHE_MAX_BYTES, max_item_bytes=FRONTEND_CACHE_MAX_ITEM_BYTES):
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
    """Normalizes a frontend request path and rejects path traversal attempts."""
    path = raw_path or "/"
    if "\\" in path or "\x00" in path:
        return None
    segments = path.split("/")
    if any(seg == ".." for seg in segments):
        return None
    # Collapse duplicate slashes while preserving trailing slash semantics.
    had_trailing_slash = path.endswith("/")
    normalized = posixpath.normpath(path)
    if not normalized.startswith("/"):
        normalized = "/" + normalized
    if had_trailing_slash and not normalized.endswith("/"):
        normalized += "/"
    return normalized


def _make_server_classes(server_mod, public_url_box, access_log, frontend_url):
    asset_cache = _FrontendAssetCache()
    clean_frontend = (frontend_url or "").strip().rstrip("/")
    upstream_ssl_ctx = getattr(server_mod, "SSL_CTX", None)

    class AndroidWorkerHandler(server_mod.TeslaWorkerHandler):
        def get_origin(self):
            configured = (public_url_box[0] or "").strip().rstrip("/")
            if configured:
                return configured
            fwd_host = (self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or "").strip()
            if fwd_host:
                fwd_proto = (self.headers.get("X-Forwarded-Proto") or "").split(",", 1)[0].strip().lower()
                if fwd_proto not in ("http", "https"):
                    cf_visitor = (self.headers.get("CF-Visitor") or "").lower()
                    if '"https"' in cf_visitor or self.headers.get("CF-Ray"):
                        fwd_proto = "https"
                    else:
                        fwd_proto = "http"
                return f"{fwd_proto}://{fwd_host}"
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
            if clean_frontend and self._is_frontend_request():
                self._handle_frontend_proxy(is_head=True)
                return
            super().do_HEAD()

        def do_GET(self):
            if clean_frontend and self._is_frontend_request():
                self._handle_frontend_proxy(is_head=False)
                return
            super().do_GET()

        def _is_frontend_request(self):
            pathname = urlparse(self.path or "/").path or "/"
            return pathname not in WORKER_API_PATHS

        def _fetch_upstream_asset(self, upstream_url):
            req = Request(
                upstream_url,
                method="GET",
                headers={
                    "User-Agent": "Mozilla/5.0 TeslaPlayerWorkerProxy/1.0",
                    "Accept": self.headers.get("Accept") or "*/*",
                    "Accept-Encoding": "gzip",
                },
            )
            open_kwargs = {"timeout": FRONTEND_PROXY_TIMEOUT}
            if upstream_url.startswith("https://") and upstream_ssl_ctx is not None:
                open_kwargs["context"] = upstream_ssl_ctx

            with urlopen(req, **open_kwargs) as resp:
                raw_body = resp.read()
                content_type = resp.headers.get("Content-Type") or "application/octet-stream"
                content_encoding = (resp.headers.get("Content-Encoding") or "").strip().lower()
                cache_control = resp.headers.get("Cache-Control") or ""
                return {
                    "status": resp.status,
                    "body": raw_body,
                    "content_type": content_type,
                    "gzipped": content_encoding == "gzip",
                    "cache_control": cache_control,
                }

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
            parsed = urlparse(self.path or "/")
            pathname = _sanitize_frontend_path(parsed.path or "/")
            if pathname is None:
                self.send_json(400, {"error": "Invalid path"})
                return

            # Ensure relative links inside /pair/index.html resolve correctly.
            if pathname == "/pair":
                self.send_response(302)
                self.send_header("Location", "/pair/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            # If someone appends the repo prefix /tesla-player/ to the worker origin, redirect to /.
            if pathname == "/tesla-player" or pathname == "/tesla-player/":
                self.send_response(302)
                self.send_header("Location", "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            is_immutable = pathname.startswith("/assets/")
            cache_key = pathname
            if is_immutable:
                cached = asset_cache.get(cache_key)
                if cached is not None:
                    self._send_frontend_entry(cached, pathname, is_head=is_head)
                    return

            upstream_url = f"{clean_frontend}{pathname}"
            try:
                entry = self._fetch_upstream_asset(upstream_url)
                if entry["status"] == 200:
                    asset_cache.put(cache_key, entry)
                self._send_frontend_entry(entry, pathname, is_head=is_head)
            except HTTPError as err:
                err_body = b""
                try:
                    err_body = err.read()
                except Exception:
                    pass
                ctype = err.headers.get("Content-Type") if err.headers else None
                self.send_response(err.code)
                self.send_header("Content-Type", ctype or "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(err_body)))
                self.send_header("X-Tesla-Worker-Proxy", "frontend")
                self.end_headers()
                if not is_head and err_body:
                    self.wfile.write(err_body)
            except (URLError, OSError, TimeoutError) as err:
                # Fallback to last cached copy if mobile internet drops briefly.
                stale = asset_cache.get(cache_key)
                if stale is not None:
                    _emit(f"Frontend upstream unreachable ({err}); serving cached {pathname}")
                    self._send_frontend_entry(stale, pathname, is_head=is_head)
                    return
                _emit(f"Frontend proxy error ({pathname}): {err}")
                self.send_json(
                    502,
                    {
                        "error": "Frontend upstream unavailable",
                        "upstream": clean_frontend,
                        "detail": str(err),
                    },
                )

        def log_message(self, format, *args):  # noqa: A002
            status = str(args[1]) if len(args) > 1 else "-"
            is_error = status.isdigit() and int(status) >= 400
            if access_log or is_error:
                # Never log query strings (may contain ?token= or signatures).
                path_only = (self.path or "").split("?", 1)[0]
                _emit(f"{self.address_string()} {self.command} {path_only} -> {status}")

    class TlsThreadingHTTPServer(server_mod.ReusableThreadingHTTPServer):
        def __init__(self, server_address, handler_cls, tls_ctx):
            self._tls_lock = threading.RLock()
            self._tls_ctx = tls_ctx
            super().__init__(server_address, handler_cls)

        def swap_tls_context(self, new_ctx):
            with self._tls_lock:
                self._tls_ctx = new_ctx

        def process_request_thread(self, request, client_address):
            # Per-thread TLS handshake so a stalled TCP connection cannot block accept().
            with self._tls_lock:
                ctx = self._tls_ctx
            try:
                request.settimeout(15.0)
                tls_conn = ctx.wrap_socket(request, server_side=True)
                tls_conn.settimeout(None)
            except ssl.SSLError as err:
                _emit(f"TLS handshake failed ({client_address[0]}): {err.reason or err}")
                try:
                    request.close()
                except OSError:
                    pass
                return
            except OSError:
                try:
                    request.close()
                except OSError:
                    pass
                return
            super().process_request_thread(tls_conn, client_address)

    return AndroidWorkerHandler, TlsThreadingHTTPServer


def start_worker(
    host,
    port,
    token,
    public_url,
    cert_file="",
    key_file="",
    proxy_ttl=21600,
    access_log=True,
    log_callback=None,
    frontend_url=DEFAULT_FRONTEND_URL,
):
    """Starts the worker in a background daemon thread.

    - When `cert_file` and `key_file` are provided: wraps the socket in TLS (Local HTTPS mode).
    - When `cert_file` and `key_file` are both empty: binds plain HTTP on loopback (`127.0.0.1`),
      intended for Cloudflare Tunnel (`cloudflared`) which terminates HTTPS at Cloudflare's edge.
    """
    global _httpd, _thread, _log_callback

    with _lock:
        if _httpd is not None:
            stop_worker()

        _log_callback = log_callback

        token = (token or "").strip()
        if len(token) < 16:
            raise ValueError("WORKER_TOKEN must be at least 16 characters long.")

        port = int(port)
        if not (1024 <= port <= 65535):
            raise ValueError("Port must be between 1024 and 65535 on non-rooted Android.")

        cert_file = (cert_file or "").strip()
        key_file = (key_file or "").strip()
        use_tls = bool(cert_file or key_file)

        public_url = (public_url or "").strip().rstrip("/")
        if public_url and not public_url.startswith("https://"):
            raise ValueError(f"public_url must start with https:// (got: {public_url!r})")
        if use_tls and not public_url:
            raise ValueError("public_url is required when TLS is enabled.")
        if not use_tls and host not in ("127.0.0.1", "::1", "localhost"):
            raise ValueError(f"Plain HTTP tunnel mode must bind to loopback (got: {host!r})")

        clean_frontend = (frontend_url or "").strip().rstrip("/")
        if clean_frontend and not clean_frontend.startswith(("http://", "https://")):
            raise ValueError(f"frontend_url must start with http:// or https:// (got: {clean_frontend!r})")

        tls_ctx = _build_tls_context(cert_file, key_file) if use_tls else None
        server_mod = _load_server_module(host, port, token, int(proxy_ttl))
        _public_url_box[0] = public_url
        handler_cls, tls_server_cls = _make_server_classes(
            server_mod,
            _public_url_box,
            bool(access_log),
            clean_frontend,
        )

        if use_tls:
            httpd = tls_server_cls((host, port), handler_cls, tls_ctx)
        else:
            httpd = server_mod.ReusableThreadingHTTPServer((host, port), handler_cls)
        _httpd = httpd

        def _serve():
            try:
                proxy_note = f", frontend proxy -> {clean_frontend}" if clean_frontend else ""
                if use_tls:
                    _emit(f"HTTPS Worker active at https://{host}:{port} (origin: {public_url}{proxy_note})")
                else:
                    origin_note = public_url or "dynamic Host header"
                    _emit(f"Tunnel backend active at http://{host}:{port} (origin: {origin_note}{proxy_note})")
                httpd.serve_forever(poll_interval=0.5)
            except Exception as err:
                _emit(f"Server loop error: {err}")
            finally:
                try:
                    httpd.server_close()
                except Exception:
                    pass
                _emit("Worker server stopped.")

        t = threading.Thread(target=_serve, name="tesla-worker-server", daemon=True)
        _thread = t
        t.start()
        return public_url


def set_public_url(public_url):
    """Updates the advertised public HTTPS origin while the worker is running."""
    clean = (public_url or "").strip().rstrip("/")
    if clean and not clean.startswith("https://"):
        raise ValueError(f"public_url must start with https:// (got: {public_url!r})")
    with _lock:
        _public_url_box[0] = clean
        return clean


def reload_certificate(cert_file, key_file):
    """Hot-reloads the TLS certificate without dropping active streams."""
    with _lock:
        if _httpd is None or not hasattr(_httpd, "swap_tls_context"):
            return False
        new_ctx = _build_tls_context(cert_file, key_file)
        _httpd.swap_tls_context(new_ctx)
        _emit("TLS certificate hot-reloaded successfully.")
        return True


def stop_worker():
    """Gracefully shuts down the running worker."""
    global _httpd, _thread
    with _lock:
        httpd = _httpd
        thread = _thread
        _httpd = None
        _thread = None

    if httpd is not None:
        try:
            httpd.shutdown()
        except Exception:
            pass
        try:
            httpd.server_close()
        except Exception:
            pass

    if thread is not None and thread.is_alive():
        thread.join(timeout=3.0)


def is_running():
    with _lock:
        return _httpd is not None and _thread is not None and _thread.is_alive()
