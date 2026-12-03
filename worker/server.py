import gzip
import hashlib
import hmac
import json
import os
import re
import ssl
import sys
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, urlparse
from urllib.request import Request, urlopen

PORT = int(os.environ.get("PORT", "8787"))
HOST = os.environ.get("HOST", "127.0.0.1")
CHUNK_SIZE = 65536  # 64 KB por ciclo (zero buffer em RAM)
PROXY_TTL_SECONDS = int(os.environ.get("PROXY_TTL_SECONDS", "21600"))  # 6 horas
TOKEN_FILE = os.environ.get("WORKER_TOKEN_FILE", "/opt/etc/tesla-worker/.token")


def load_worker_token():
    token = os.environ.get("WORKER_TOKEN", "").strip()
    if token:
        return token
    if TOKEN_FILE and os.path.exists(TOKEN_FILE):
        with open(TOKEN_FILE, "r", encoding="utf-8") as fh:
            token = fh.read().strip()
        if token:
            return token
    return ""


WORKER_TOKEN = load_worker_token()


def build_ssl_context():
    for ca_path in (
        "/opt/etc/ssl/certs/ca-certificates.crt",
        "/opt/etc/ssl/cert.pem",
        "/etc/ssl/certs/ca-certificates.crt",
    ):
        if os.path.exists(ca_path):
            return ssl.create_default_context(cafile=ca_path)
    return ssl.create_default_context()


SSL_CTX = build_ssl_context()


def compute_proxy_sig(target_url, exp):
    msg = f"{exp}\n{target_url}".encode("utf-8")
    return hmac.new(WORKER_TOKEN.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def sign_proxy_url(origin, target_url):
    exp = int(time.time()) + PROXY_TTL_SECONDS
    sig = compute_proxy_sig(target_url, exp)
    return f"{origin}/proxy?url={quote(target_url, safe='')}&exp={exp}&sig={sig}"


def verify_proxy_signature(target_url, exp_str, sig):
    if not target_url or not exp_str or not sig:
        return False
    try:
        exp = int(exp_str)
    except ValueError:
        return False
    if exp < int(time.time()):
        return False
    expected = compute_proxy_sig(target_url, exp)
    return hmac.compare_digest(expected, sig)


def is_allowed_upstream_url(target_url):
    try:
        parsed = urlparse(target_url)
    except Exception:
        return False
    if parsed.scheme != "https":
        return False
    hostname = (parsed.hostname or "").lower()
    return hostname == "googlevideo.com" or hostname.endswith(".googlevideo.com")


class ResolveError(Exception):
    def __init__(self, message, code="RESOLVE_FAILED"):
        super().__init__(message)
        self.code = code


def parse_xtags_acont(url):
    """Extrai o valor de `acont` (original, dubbed, dubbed-auto, descriptive) do parâmetro xtags da URL."""
    if not url:
        return ""
    try:
        xtags_vals = parse_qs(urlparse(url).query).get("xtags") or []
        for raw in xtags_vals:
            for part in raw.split(":"):
                if part.startswith("acont="):
                    return part[6:].strip().lower()
    except Exception:
        pass
    return ""


def original_audio_priority(fmt):
    """Prioriza a faixa de áudio original em vídeos multi-idioma ou com auto-dublagem do YouTube."""
    audio_track = fmt.get("audioTrack") if isinstance(fmt.get("audioTrack"), dict) else None
    acont = parse_xtags_acont(fmt.get("url") or "")

    if acont == "original":
        return 100

    track_id = str((audio_track or {}).get("id") or "").strip().lower()
    display_name = str((audio_track or {}).get("displayName") or "").strip().lower()

    if track_id.endswith(".4") or ".4." in track_id or "original" in display_name:
        return 95

    is_non_original = (
        acont in ("dubbed", "dubbed-auto", "descriptive", "secondary")
        or track_id.endswith(".3")
        or track_id.endswith(".10")
        or track_id.endswith(".2")
        or "dubbed" in display_name
        or "dublado" in display_name
        or "descriptive" in display_name
        or "description" in display_name
    )
    if is_non_original:
        return 10

    # Vídeo de faixa única (sem metadados multi-áudio) já é o áudio original
    if audio_track is None and not acont:
        return 80

    if audio_track and audio_track.get("audioIsDefault"):
        return 50

    return 30


def pick_best_original_audio(adaptive_formats):
    """Seleciona o melhor stream de áudio MP4/AAC garantindo prioridade para o idioma original."""
    mp4_audio = [
        f
        for f in adaptive_formats
        if f.get("url")
        and (
            f.get("itag") in (140, 139)
            or "audio/mp4" in (f.get("mimeType") or "").lower()
        )
    ]
    candidates = mp4_audio
    if not candidates:
        candidates = [
            f
            for f in adaptive_formats
            if f.get("url") and (f.get("mimeType") or "").lower().startswith("audio/")
        ]
    if not candidates:
        return None

    def audio_sort_key(fmt):
        itag = fmt.get("itag")
        itag_rank = 3 if itag == 140 else (2 if itag == 139 else 1)
        bitrate = int(fmt.get("bitrate") or 0)
        return (original_audio_priority(fmt), itag_rank, bitrate)

    return max(candidates, key=audio_sort_key)


def resolve_stream_for_video(video_id, origin):
    # 1. Obter watch page para extrair visitorData, cookies e signatureTimestamp
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    watch_req = Request(
        watch_url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
    )

    with urlopen(watch_req, timeout=15, context=SSL_CTX) as watch_res:
        raw_html = watch_res.read()
        if watch_res.headers.get("Content-Encoding") == "gzip":
            raw_html = gzip.decompress(raw_html)
        watch_html = raw_html.decode("utf-8", errors="replace")
        cookies_list = watch_res.headers.get_all("Set-Cookie") or []
        set_cookie = ", ".join(cookies_list)

    visitor_match = re.search(r'"visitorData":\s*"([^"]+)"', watch_html)
    visitor_data = visitor_match.group(1) if visitor_match else ""

    sts_match = re.search(r'"signatureTimestamp":\s*(\d+)', watch_html)
    signature_timestamp = int(sts_match.group(1)) if sts_match else 20767

    # 2. Consultar endpoint InnerTube como cliente VISIONOS
    player_req_body = {
        "context": {
            "client": {
                "clientName": "VISIONOS",
                "clientVersion": "1.02",
                "deviceMake": "Apple",
                "deviceModel": "RealityDevice17,1",
                "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
                "osName": "visionOS",
                "osVersion": "26.5.23O471",
                "hl": "en",
                "timeZone": "UTC",
                "utcOffsetMinutes": 0,
                "visitorData": visitor_data,
            }
        },
        "videoId": video_id,
        "playbackContext": {
            "contentPlaybackContext": {
                "html5Preference": "HTML5_PREF_WANTS",
                "signatureTimestamp": signature_timestamp,
            }
        },
        "contentCheckOk": True,
        "racyCheckOk": True,
    }

    headers = {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
        "X-YouTube-Client-Name": "101",
        "X-YouTube-Client-Version": "1.02",
        "Origin": "https://www.youtube.com",
    }
    if visitor_data:
        headers["X-Goog-Visitor-Id"] = visitor_data
    if set_cookie:
        headers["Cookie"] = set_cookie

    player_req = Request(
        "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
        data=json.dumps(player_req_body).encode("utf-8"),
        headers=headers,
        method="POST",
    )

    try:
        with urlopen(player_req, timeout=15, context=SSL_CTX) as player_res:
            raw_json = player_res.read()
            if player_res.headers.get("Content-Encoding") == "gzip":
                raw_json = gzip.decompress(raw_json)
            player_data = json.loads(raw_json.decode("utf-8"))
    except HTTPError as e:
        raise ResolveError(f"InnerTube returned HTTP {e.code}")

    playability = player_data.get("playabilityStatus") or {}
    status = playability.get("status")
    if status != "OK":
        reason = playability.get("reason") or "unplayable"
        code = "YOUTUBE_BOT_CHECK" if status == "LOGIN_REQUIRED" else f"YOUTUBE_{status or 'UNPLAYABLE'}"
        raise ResolveError(f"YouTube playability status: {status} ({reason})", code=code)

    streaming_data = player_data.get("streamingData") or {}
    formats = streaming_data.get("formats") or []
    adaptive = streaming_data.get("adaptiveFormats") or []

    # Priorizar itag 18 (MP4 360p muxed) com áudio original, ou outro formato muxed direto
    itag18_candidates = [f for f in formats if f.get("itag") == 18 and f.get("url")]
    if itag18_candidates:
        target_video = max(itag18_candidates, key=original_audio_priority)
    else:
        muxed_candidates = [f for f in formats if f.get("url")]
        target_video = max(muxed_candidates, key=original_audio_priority) if muxed_candidates else None

    # Fallback para formatos adaptativos H.264
    if not target_video:
        for preferred_itag in (134, 135, 136, 160):
            target_video = next((f for f in adaptive if f.get("itag") == preferred_itag and f.get("url")), None)
            if target_video:
                break
    if not target_video:
        target_video = next(
            (f for f in adaptive if f.get("url") and "video/mp4" in (f.get("mimeType") or "")),
            None,
        )
    if not target_video:
        target_video = next(
            (f for f in adaptive if f.get("url") and (f.get("mimeType") or "").startswith("video/")),
            None,
        )

    # Formato de áudio priorizando sempre a faixa ORIGINAL (itag 140 = 128kbps AAC M4A, itag 139 = 48kbps AAC M4A)
    target_audio = pick_best_original_audio(adaptive) or target_video

    if not target_video or not target_video.get("url"):
        raise ResolveError("No playable stream URL found in YouTube InnerTube response")

    raw_mp4_url = target_video["url"]
    raw_audio_url = (target_audio or target_video).get("url") or raw_mp4_url
    title = (player_data.get("videoDetails") or {}).get("title") or f"YouTube ({video_id})"
    audio_track_info = (target_audio or {}).get("audioTrack") if isinstance((target_audio or {}).get("audioTrack"), dict) else None

    return {
        "videoId": video_id,
        "title": title,
        "mp4StreamUrl": sign_proxy_url(origin, raw_mp4_url),
        "rawMp4Url": raw_mp4_url,
        "audioUrl": sign_proxy_url(origin, raw_audio_url),
        "rawAudioUrl": raw_audio_url,
        "audioTrack": (audio_track_info or {}).get("displayName") or "original",
        "codec": target_video.get("mimeType") or "H.264 / AAC",
        "source": "innertube-visionos",
    }


class TeslaWorkerHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Silenciar logs de cada chunk de vídeo para não encher a RAM em /tmp
        pass

    def get_origin(self):
        proto = self.headers.get("X-Forwarded-Proto")
        host = self.headers.get("X-Forwarded-Host") or self.headers.get("Host") or f"{HOST}:{PORT}"
        if not proto:
            proto = "https" if ".ts.net" in host else "http"
        return f"{proto}://{host}"

    def is_authorized_bearer(self, query):
        auth_header = (self.headers.get("Authorization") or "").strip()
        if auth_header.lower().startswith("bearer "):
            provided = auth_header[7:].strip()
            if provided and hmac.compare_digest(provided, WORKER_TOKEN):
                return True
        token_param = (query.get("token") or [""])[0].strip()
        if token_param and hmac.compare_digest(token_param, WORKER_TOKEN):
            return True
        return False

    def send_unauthorized(self):
        self.send_json(
            401,
            {
                "error": "Unauthorized",
                "code": "WORKER_UNAUTHORIZED",
                "details": "Valid Bearer token or signed URL required.",
            },
            extra_headers={"WWW-Authenticate": 'Bearer realm="tesla-player-worker"'},
        )

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Range, Content-Type, Authorization")
        self.send_header("Access-Control-Max-Age", "86400")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self.handle_request()

    def do_GET(self):
        self.handle_request()

    def handle_request(self):
        parsed = urlparse(self.path)
        pathname = parsed.path
        query = parse_qs(parsed.query)

        if pathname in ("/", "/health"):
            ts = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
            self.send_json(
                200,
                {
                    "status": "ok",
                    "service": "tesla-player-worker",
                    "engine": "innertube-visionos-v2",
                    "auth": "required",
                    "message": "Tesla Player Python Stream Gateway is active",
                    "timestamp": ts,
                },
            )
            return

        if pathname == "/proxy":
            target_url = (query.get("url") or [None])[0]
            if not target_url:
                self.send_json(400, {"error": "Missing url parameter"})
                return
            exp_str = (query.get("exp") or [""])[0]
            sig = (query.get("sig") or [""])[0]
            if not (verify_proxy_signature(target_url, exp_str, sig) or self.is_authorized_bearer(query)):
                self.send_unauthorized()
                return
            if not is_allowed_upstream_url(target_url):
                self.send_json(
                    403,
                    {
                        "error": "Forbidden upstream host",
                        "code": "FORBIDDEN_UPSTREAM",
                        "details": "Only https://*.googlevideo.com URLs may be proxied.",
                    },
                )
                return
            self.proxy_upstream(target_url)
            return

        # /info and /stream always require Bearer auth
        if not self.is_authorized_bearer(query):
            self.send_unauthorized()
            return

        video_id = (query.get("id") or query.get("v") or [None])[0]
        if not video_id:
            self.send_json(400, {"error": "Missing required query parameter: id or v"})
            return

        if pathname == "/info":
            try:
                stream_info = resolve_stream_for_video(video_id, self.get_origin())
                self.send_json(
                    200,
                    stream_info,
                    extra_headers={"Cache-Control": "private, max-age=300"},
                )
            except Exception as err:
                code = getattr(err, "code", "RESOLVE_FAILED")
                is_bot_check = code == "YOUTUBE_BOT_CHECK"
                err_payload = {
                    "error": "Failed to resolve video info",
                    "code": code,
                    "details": str(err),
                }
                if is_bot_check:
                    err_payload["hint"] = (
                        "YouTube is gating requests from this IP behind a "
                        "\"Sign in to confirm you're not a bot\" check."
                    )
                self.send_json(403 if is_bot_check else 502, err_payload)
            return

        if pathname == "/stream":
            try:
                info = resolve_stream_for_video(video_id, self.get_origin())
                stream_type = (query.get("type") or [""])[0]
                target_url = info["rawAudioUrl"] if stream_type == "audio" else info["rawMp4Url"]
                if not is_allowed_upstream_url(target_url):
                    self.send_json(403, {"error": "Forbidden upstream host"})
                    return
                self.proxy_upstream(target_url)
            except Exception as err:
                self.send_json(502, {"error": "Stream failed", "message": str(err)})
            return

        self.send_json(404, {"error": "Not Found"})

    def proxy_upstream(self, target_url):
        req_headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
        }
        range_header = self.headers.get("Range")
        if range_header:
            req_headers["Range"] = range_header

        upstream_req = Request(target_url, headers=req_headers, method="GET")

        try:
            upstream_res = urlopen(upstream_req, timeout=25, context=SSL_CTX)
        except HTTPError as err:
            upstream_res = err
        except (URLError, Exception) as err:
            self.send_json(502, {"error": "Failed to proxy media bytes", "message": str(err)})
            return

        try:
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
            for k, v in upstream_res.headers.items():
                if k.lower() not in hop_by_hop:
                    self.send_header(k, v)

            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Range, Content-Type, Authorization")
            self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
            self.send_header("Cache-Control", "private, max-age=3600")
            self.end_headers()

            if self.command == "HEAD":
                return

            while True:
                chunk = upstream_res.read(CHUNK_SIZE)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            # Normal quando o player do Tesla avança o vídeo ou fecha a ligação
            pass
        finally:
            try:
                upstream_res.close()
            except Exception:
                pass


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    if not WORKER_TOKEN:
        print(
            f"ERRO: WORKER_TOKEN nao configurado. Defina WORKER_TOKEN ou crie {TOKEN_FILE}.",
            file=sys.stderr,
            flush=True,
        )
        sys.exit(1)
    server = ReusableThreadingHTTPServer((HOST, PORT), TeslaWorkerHandler)
    print(f"Worker Python autenticado ativo em http://{HOST}:{PORT}", flush=True)
    server.serve_forever()
