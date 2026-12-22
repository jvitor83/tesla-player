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
from contextlib import contextmanager
import gzip
import json
import os
import posixpath
import re
import socket
import ssl
import sys
import threading
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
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
URL_META_MAX_ENTRIES = 256
PROXY_RANGE_CHUNK_BYTES = 2 * 1024 * 1024  # 2 MiB chunks when googlevideo requires ranged GETs

_YOUTUBE_HOST_SUFFIXES = ("youtube.com", "googlevideo.com", "youtu.be")
_CONTENT_RANGE_RE = re.compile(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", re.IGNORECASE)
_REQ_RANGE_RE = re.compile(r"bytes=(\d+)-(\d*)", re.IGNORECASE)

_lock = threading.RLock()
_httpd = None
_thread = None
_log_callback = None
_server_mod = None
_public_url_box = [""]

_ORIG_GETADDRINFO = socket.getaddrinfo
_DNS_PATCHED = False
_SERVER_PATCHED = False
_THREAD_STATE = threading.local()

_URL_META_LOCK = threading.Lock()
_URL_META = OrderedDict()


def _emit(msg):
    cb = _log_callback
    if cb is not None:
        try:
            cb.onLog(str(msg))
            return
        except Exception:
            pass
    print(f"[android-worker] {msg}", file=sys.stderr, flush=True)


def _is_youtube_or_googlevideo_host(host):
    if not host or not isinstance(host, str):
        return False
    low = host.strip().lower().rstrip(".")
    return any(low == suffix or low.endswith("." + suffix) for suffix in _YOUTUBE_HOST_SUFFIXES)


def _extract_url_ip_family(target_url):
    """Detects whether a googlevideo URL's signed `ip=` query parameter is IPv4 or IPv6."""
    if not target_url:
        return None
    try:
        vals = parse_qs(urlparse(target_url).query).get("ip") or []
        if not vals:
            return None
        ip_val = vals[0].strip()
        if ":" in ip_val:
            return socket.AF_INET6
        if "." in ip_val:
            return socket.AF_INET
    except Exception:
        pass
    return None


def _ip_family_label(family):
    if family == socket.AF_INET:
        return "ipv4"
    if family == socket.AF_INET6:
        return "ipv6"
    return "auto"


def _extract_url_diag(target_url):
    """Returns sanitized diagnostic metadata (client, itag, ip family, host) without secrets."""
    try:
        parsed = urlparse(target_url or "")
        qs = parse_qs(parsed.query)
        c_val = (qs.get("c") or ["?"])[0]
        itag = (qs.get("itag") or ["?"])[0]
        ip_fam = _ip_family_label(_extract_url_ip_family(target_url))
        host = parsed.hostname or "?"
        return c_val, itag, ip_fam, host
    except Exception:
        return "?", "?", "auto", "?"


def _extract_url_clen(target_url):
    try:
        vals = parse_qs(urlparse(target_url or "").query).get("clen") or []
        if vals:
            return int(vals[0])
    except Exception:
        pass
    return 0


def _save_url_meta(url, ua, mode="direct", ip_family=None):
    if not url:
        return
    with _URL_META_LOCK:
        _URL_META.pop(url, None)
        _URL_META[url] = {
            "ua": ua,
            "mode": mode,
            "ip_family": ip_family,
        }
        while len(_URL_META) > URL_META_MAX_ENTRIES:
            _URL_META.popitem(last=False)


def _get_url_meta(url):
    if not url:
        return None
    with _URL_META_LOCK:
        meta = _URL_META.get(url)
        if meta is not None:
            _URL_META.move_to_end(url)
            return dict(meta)
        return None


def _android_getaddrinfo(host, port, family=0, type=0, proto=0, flags=0):  # noqa: A002
    """Ensures consistent IPv4/IPv6 selection for YouTube & GoogleVideo on dual-stack Android networks.

    On dual-stack 4G/5G and Wi-Fi 6 networks, connecting to `www.youtube.com` over IPv6 and
    subsequently to `*.googlevideo.com` over IPv4 (or vice-versa) causes immediate HTTP 403
    because YouTube binds the signed stream URL to the exact `ip=` address used in `/info`.

    We reorder (prefer) the target family ahead of the alternate family rather than excluding
    it, so IPv4-only or IPv6-only/NAT64 networks still fall back seamlessly without failing.
    """
    res = _ORIG_GETADDRINFO(host, port, family, type, proto, flags)
    if family not in (0, socket.AF_UNSPEC):
        return res

    forced = getattr(_THREAD_STATE, "forced_ip_family", None)
    preferred = forced if forced in (socket.AF_INET, socket.AF_INET6) else (
        socket.AF_INET if _is_youtube_or_googlevideo_host(host) else None
    )
    if preferred is None:
        return res

    primary = [item for item in res if item[0] == preferred]
    secondary = [item for item in res if item[0] != preferred]
    return primary + secondary if primary else res


def _install_android_dns_patch():
    global _DNS_PATCHED
    if not _DNS_PATCHED:
        socket.getaddrinfo = _android_getaddrinfo
        _DNS_PATCHED = True


@contextmanager
def _with_ip_family(family):
    prev = getattr(_THREAD_STATE, "forced_ip_family", None)
    _THREAD_STATE.forced_ip_family = family
    try:
        yield
    finally:
        _THREAD_STATE.forced_ip_family = prev


def _build_android_innertube_clients(orig_clients, server_mod):
    """Adds 2026 `params='2AMB'` Android/iOS fallback clients while preserving original clients."""
    android_2amb = {
        "key": "android_2amb",
        "client_name": "ANDROID",
        "client_id": "3",
        "client_version": "21.26.364",
        "user_agent": server_mod.ANDROID_USER_AGENT,
        "needs_sts": False,
        "params": "2AMB",
        "client_fields": {
            "androidSdkVersion": 30,
            "osName": "Android",
            "osVersion": "11",
        },
    }
    ios_2amb = {
        "key": "ios_2amb",
        "client_name": "IOS",
        "client_id": "5",
        "client_version": "21.26.4",
        "user_agent": server_mod.IOS_USER_AGENT,
        "needs_sts": False,
        "params": "2AMB",
        "client_fields": {
            "deviceMake": "Apple",
            "deviceModel": "iPhone16,2",
            "userAgent": server_mod.IOS_USER_AGENT,
            "osName": "iPhone",
            "osVersion": "18.3.2.22D82",
        },
    }

    ordered = []
    inserted_2amb = False
    for cfg in orig_clients:
        if cfg.get("key") == "visionos_compat" and not inserted_2amb:
            ordered.append(android_2amb)
            ordered.append(ios_2amb)
            inserted_2amb = True
        ordered.append(cfg)
    if not inserted_2amb:
        ordered.append(android_2amb)
        ordered.append(ios_2amb)
    return tuple(ordered)


def _install_android_server_patches(server_mod):
    """Applies Android-only runtime enhancements on top of unmodified `worker/server.py`."""
    global _SERVER_PATCHED
    if _SERVER_PATCHED:
        return

    _install_android_dns_patch()

    orig_call_player = server_mod.call_innertube_player
    orig_resolve = server_mod.resolve_stream_for_video
    ssl_ctx = getattr(server_mod, "SSL_CTX", None)
    reject_codes = getattr(server_mod, "PROBE_REJECT_HTTP_CODES", frozenset((400, 401, 403, 404, 410, 429)))

    server_mod.INNERTUBE_CLIENTS = _build_android_innertube_clients(
        server_mod.INNERTUBE_CLIENTS, server_mod
    )

    def _android_call_innertube_player(client_cfg, video_id, visitor_data="", signature_timestamp=None):
        extra_params = client_cfg.get("params")
        if not extra_params:
            return orig_call_player(
                client_cfg,
                video_id,
                visitor_data=visitor_data,
                signature_timestamp=signature_timestamp,
            )

        client_ctx = {
            "clientName": client_cfg["client_name"],
            "clientVersion": client_cfg["client_version"],
            "hl": "en",
            "timeZone": "UTC",
            "utcOffsetMinutes": 0,
        }
        client_ctx.update(client_cfg.get("client_fields") or {})
        if visitor_data:
            client_ctx["visitorData"] = visitor_data

        player_req_body = {
            "context": {"client": client_ctx},
            "videoId": video_id,
            "params": extra_params,
            "contentCheckOk": True,
            "racyCheckOk": True,
        }
        if signature_timestamp:
            player_req_body["playbackContext"] = {
                "contentPlaybackContext": {
                    "html5Preference": "HTML5_PREF_WANTS",
                    "signatureTimestamp": int(signature_timestamp),
                }
            }

        headers = {
            "Content-Type": "application/json",
            "User-Agent": client_cfg["user_agent"],
            "X-YouTube-Client-Name": str(client_cfg["client_id"]),
            "X-YouTube-Client-Version": str(client_cfg["client_version"]),
            "Origin": "https://www.youtube.com",
        }
        if visitor_data:
            headers["X-Goog-Visitor-Id"] = visitor_data

        req = Request(
            "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
            data=json.dumps(player_req_body).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        open_kwargs = {"timeout": 12}
        if ssl_ctx is not None:
            open_kwargs["context"] = ssl_ctx
        with urlopen(req, **open_kwargs) as player_res:
            return json.loads(server_mod._read_response_text(player_res))

    def _probe_single_get(url, ua, range_val=None, timeout=6):
        hdrs = {"User-Agent": ua}
        if range_val:
            hdrs["Range"] = range_val
        req = Request(url, headers=hdrs, method="GET")
        open_kwargs = {"timeout": timeout}
        if url.startswith("https://") and ssl_ctx is not None:
            open_kwargs["context"] = ssl_ctx
        with urlopen(req, **open_kwargs) as res:
            status = getattr(res, "status", None) or res.getcode()
            ctype = (res.headers.get("Content-Type") or "").lower()
            if status in (200, 206) and "text/html" not in ctype and "application/json" not in ctype:
                res.read(64)
                return True, status
            return False, status

    def _android_probe_stream_url(url, user_agent=None, timeout=6):
        """Strict Android probe matching real `/proxy` fetches:

        1. Enforces the exact IP family embedded in `ip=` so dual-stack mismatches are caught.
        2. Verifies an un-ranged GET (what the Tesla player sends at byte 0), plus a tail-byte
           range check when `clen` is known (catches PO-token mid-stream 403 cutoffs).
        3. If un-ranged GET returns 403, tests ranged chunks (`bytes=0-65535` + tail) and marks
           the URL for transparent chunked-Range proxying if both succeed.
        4. Never silently accepts a URL when the probe fails with a socket/TLS error.
        """
        if not url or not server_mod.is_allowed_upstream_url(url):
            return False, 403

        ua = user_agent or server_mod.user_agent_for_googlevideo_url(url)
        ip_family = _extract_url_ip_family(url)
        clen = _extract_url_clen(url)
        tail_range = f"bytes={clen - 64}-{clen - 1}" if clen > 131072 else None

        with _with_ip_family(ip_family):
            # Step 1: Test un-ranged GET (identical to browser's initial fetch)
            try:
                ok, status = _probe_single_get(url, ua, range_val=None, timeout=timeout)
                if ok:
                    if tail_range:
                        try:
                            tail_ok, tail_status = _probe_single_get(url, ua, range_val=tail_range, timeout=min(timeout, 5))
                            if not tail_ok and tail_status in reject_codes:
                                return False, tail_status
                        except HTTPError as tail_err:
                            if tail_err.code in reject_codes:
                                return False, tail_err.code
                        except Exception:
                            pass
                    _save_url_meta(url, ua=ua, mode="direct", ip_family=ip_family)
                    return True, status
                if status in reject_codes:
                    direct_status = status
                else:
                    return False, status
            except HTTPError as err:
                direct_status = err.code
                try:
                    err.close()
                except Exception:
                    pass
                if direct_status != 403:
                    return False, direct_status
            except Exception:
                return False, None

            # Step 2: Direct un-ranged GET returned 403 -> check if ranged chunk download works
            if direct_status == 403:
                try:
                    r_ok, r_status = _probe_single_get(url, ua, range_val="bytes=0-65535", timeout=min(timeout, 5))
                    if not r_ok:
                        return False, r_status or 403
                    if tail_range:
                        t_ok, t_status = _probe_single_get(url, ua, range_val=tail_range, timeout=min(timeout, 5))
                        if not t_ok:
                            return False, t_status or 403
                    _save_url_meta(url, ua=ua, mode="chunked_range", ip_family=ip_family)
                    return True, 206
                except HTTPError as err:
                    code = err.code
                    try:
                        err.close()
                    except Exception:
                        pass
                    return False, code
                except Exception:
                    return False, 403

            return False, direct_status

    def _android_resolve_stream(video_id, origin):
        try:
            info = orig_resolve(video_id, origin)
            raw_mp4 = info.get("rawMp4Url") or ""
            c_val, itag, ip_fam, _ = _extract_url_diag(raw_mp4)
            meta = _get_url_meta(raw_mp4) or {}
            mode = meta.get("mode", "direct")
            _emit(
                f"Resolved stream -> source={info.get('source', '?')} c={c_val} itag={itag} ip={ip_fam} mode={mode}"
            )
            return info
        except Exception as err:
            code = getattr(err, "code", type(err).__name__)
            _emit(f"Resolve failed ({code}): {err}")
            raise

    server_mod.call_innertube_player = _android_call_innertube_player
    server_mod.probe_stream_url = _android_probe_stream_url
    server_mod.resolve_stream_for_video = _android_resolve_stream
    _SERVER_PATCHED = True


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
        _install_android_server_patches(_server_mod)
    else:
        # Chaquopy keeps the Python process alive across Stop/Start on Android.
        _server_mod.HOST = host
        _server_mod.PORT = int(port)
        _server_mod.WORKER_TOKEN = token
        _server_mod.PROXY_TTL_SECONDS = int(proxy_ttl)
        _install_android_server_patches(_server_mod)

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


def _parse_client_range(range_header):
    """Parses `Range: bytes=start-end` into `(start, end_or_none)` or `None`."""
    if not range_header:
        return None
    m = _REQ_RANGE_RE.search(range_header.strip())
    if not m:
        return None
    start = int(m.group(1))
    end = int(m.group(2)) if m.group(2) else None
    if end is not None and end < start:
        return None
    return start, end


def _make_server_classes(server_mod, public_url_box, access_log, frontend_url):
    asset_cache = _FrontendAssetCache()
    clean_frontend = (frontend_url or "").strip().rstrip("/")
    upstream_ssl_ctx = getattr(server_mod, "SSL_CTX", None)
    chunk_size = getattr(server_mod, "CHUNK_SIZE", 65536)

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

        def _send_upstream_response(self, upstream_res):
            status = getattr(upstream_res, "status", None) or upstream_res.getcode()
            self.send_response(status)

            hop_by_hop = {
                "transfer-encoding",
                "connection",
                "keep-alive",
                "proxy-authenticate",
                "proxy-authorization",
                "te",
                "trailers",
                "upgrade",
                "access-control-allow-origin",
                "access-control-allow-methods",
                "access-control-allow-headers",
                "access-control-expose-headers",
                "cache-control",
            }
            has_content_length = False
            for k, v in upstream_res.headers.items():
                kl = k.lower()
                if kl not in hop_by_hop:
                    if kl == "content-length":
                        has_content_length = True
                    self.send_header(k, v)

            if not has_content_length and self.command != "HEAD" and status not in (204, 304):
                self.close_connection = True
                self.send_header("Connection", "close")

            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header(
                "Access-Control-Allow-Headers",
                "Range, Content-Type, Authorization, X-IPTV-User-Agent, X-IPTV-Referer",
            )
            self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
            self.send_header("Cache-Control", "private, max-age=3600")
            self.end_headers()

            if self.command == "HEAD":
                return

            while True:
                chunk = upstream_res.read(chunk_size)
                if not chunk:
                    break
                self.wfile.write(chunk)

        def _proxy_chunked_range(self, target_url, ua, range_header, ip_family):
            """Streams media via bounded 2 MiB Range GETs stitched into a single 200/206 response."""
            parsed_range = _parse_client_range(range_header)
            client_requested_range = parsed_range is not None
            req_start = parsed_range[0] if parsed_range else 0
            req_end = parsed_range[1] if parsed_range else None

            first_end = (
                min(req_start + PROXY_RANGE_CHUNK_BYTES - 1, req_end)
                if req_end is not None
                else (req_start + PROXY_RANGE_CHUNK_BYTES - 1)
            )

            open_kwargs = {"timeout": 25}
            if target_url.startswith("https://") and upstream_ssl_ctx is not None:
                open_kwargs["context"] = upstream_ssl_ctx

            first_req = Request(
                target_url,
                headers={"User-Agent": ua, "Range": f"bytes={req_start}-{first_end}"},
                method="GET",
            )
            with _with_ip_family(ip_family):
                try:
                    first_res = urlopen(first_req, **open_kwargs)
                except HTTPError as err:
                    return False, err

            try:
                first_status = getattr(first_res, "status", None) or first_res.getcode()
                if first_status != 206:
                    # Server returned full 200 or non-206 — stream directly.
                    self._send_upstream_response(first_res)
                    return True, None

                cr_header = first_res.headers.get("Content-Range") or ""
                cr_match = _CONTENT_RANGE_RE.search(cr_header)
                if not cr_match or cr_match.group(3) == "*":
                    self._send_upstream_response(first_res)
                    return True, None

                chunk_start = int(cr_match.group(1))
                chunk_end = int(cr_match.group(2))
                total_size = int(cr_match.group(3))
                effective_end = min(req_end, total_size - 1) if req_end is not None else (total_size - 1)
                total_to_send = max(0, effective_end - chunk_start + 1)

                out_status = 206 if client_requested_range else 200
                self.send_response(out_status)

                skip_hdrs = {
                    "transfer-encoding",
                    "connection",
                    "keep-alive",
                    "proxy-authenticate",
                    "proxy-authorization",
                    "te",
                    "trailers",
                    "upgrade",
                    "content-length",
                    "content-range",
                    "accept-ranges",
                    "access-control-allow-origin",
                    "access-control-allow-methods",
                    "access-control-allow-headers",
                    "access-control-expose-headers",
                    "cache-control",
                }
                for k, v in first_res.headers.items():
                    if k.lower() not in skip_hdrs:
                        self.send_header(k, v)

                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(total_to_send))
                if client_requested_range:
                    self.send_header("Content-Range", f"bytes {chunk_start}-{effective_end}/{total_size}")
                self.send_header("Access-Control-Allow-Origin", "*")
                self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
                self.send_header(
                    "Access-Control-Allow-Headers",
                    "Range, Content-Type, Authorization, X-IPTV-User-Agent, X-IPTV-Referer",
                )
                self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
                self.send_header("Cache-Control", "private, max-age=3600")
                self.end_headers()

                if self.command == "HEAD":
                    return True, None

                bytes_written = 0
                while True:
                    buf = first_res.read(chunk_size)
                    if not buf:
                        break
                    self.wfile.write(buf)
                    bytes_written += len(buf)
            finally:
                try:
                    first_res.close()
                except Exception:
                    pass

            next_pos = chunk_start + bytes_written
            if next_pos <= chunk_end:
                next_pos = chunk_end + 1

            while next_pos <= effective_end:
                seg_end = min(next_pos + PROXY_RANGE_CHUNK_BYTES - 1, effective_end)
                seg_req = Request(
                    target_url,
                    headers={"User-Agent": ua, "Range": f"bytes={next_pos}-{seg_end}"},
                    method="GET",
                )
                seg_res = None
                try:
                    with _with_ip_family(ip_family):
                        seg_res = urlopen(seg_req, **open_kwargs)
                    seg_written = 0
                    while True:
                        buf = seg_res.read(chunk_size)
                        if not buf:
                            break
                        self.wfile.write(buf)
                        seg_written += len(buf)
                    if seg_written <= 0:
                        break
                    next_pos += seg_written
                except (BrokenPipeError, ConnectionResetError, OSError):
                    self.close_connection = True
                    return True, None
                except Exception as err:
                    _emit(f"Chunked /proxy interrupted at byte {next_pos}/{total_size}: {err}")
                    self.close_connection = True
                    return True, None
                finally:
                    if seg_res is not None:
                        try:
                            seg_res.close()
                        except Exception:
                            pass
            return True, None

        def proxy_upstream(self, target_url):
            meta = _get_url_meta(target_url) or {}
            ua = meta.get("ua") or server_mod.user_agent_for_googlevideo_url(target_url)
            ip_family = meta.get("ip_family") or _extract_url_ip_family(target_url)
            preferred_mode = meta.get("mode") or "direct"
            range_header = self.headers.get("Range")

            if preferred_mode == "chunked_range":
                try:
                    handled, err_res = self._proxy_chunked_range(target_url, ua, range_header, ip_family)
                    if handled:
                        return
                    upstream_res = err_res
                except (BrokenPipeError, ConnectionResetError, OSError):
                    self.close_connection = True
                    return
                except Exception as err:
                    self.send_json(502, {"error": "Failed to proxy media bytes", "message": str(err)})
                    return
            else:
                req_headers = {"User-Agent": ua}
                if range_header:
                    req_headers["Range"] = range_header
                upstream_req = Request(target_url, headers=req_headers, method="GET")
                open_kwargs = {"timeout": 25}
                if target_url.startswith("https://") and upstream_ssl_ctx is not None:
                    open_kwargs["context"] = upstream_ssl_ctx

                try:
                    with _with_ip_family(ip_family):
                        upstream_res = urlopen(upstream_req, **open_kwargs)
                except HTTPError as err:
                    if err.code == 403:
                        # Fallback to bounded 2 MiB Range chunks before giving up with 403!
                        try:
                            handled, fallback_err = self._proxy_chunked_range(
                                target_url, ua, range_header, ip_family
                            )
                            if handled:
                                try:
                                    err.close()
                                except Exception:
                                    pass
                                _save_url_meta(target_url, ua=ua, mode="chunked_range", ip_family=ip_family)
                                return
                            if fallback_err is not None:
                                try:
                                    err.close()
                                except Exception:
                                    pass
                                upstream_res = fallback_err
                            else:
                                upstream_res = err
                        except (BrokenPipeError, ConnectionResetError, OSError):
                            try:
                                err.close()
                            except Exception:
                                pass
                            self.close_connection = True
                            return
                        except Exception:
                            upstream_res = err
                    else:
                        upstream_res = err
                except (URLError, Exception) as err:
                    self.send_json(502, {"error": "Failed to proxy media bytes", "message": str(err)})
                    return

            try:
                status = getattr(upstream_res, "status", None) or upstream_res.getcode()
                if status >= 400:
                    c_val, itag, ip_fam, host = _extract_url_diag(target_url)
                    _emit(
                        f"Proxy upstream HTTP {status} (c={c_val}, itag={itag}, ip={ip_fam}, "
                        f"range={'yes' if range_header else 'no'}, mode={preferred_mode}, host={host})"
                    )
                self._send_upstream_response(upstream_res)
            except (BrokenPipeError, ConnectionResetError, OSError):
                self.close_connection = True
            finally:
                try:
                    upstream_res.close()
                except Exception:
                    pass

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
