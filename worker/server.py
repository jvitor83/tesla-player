import gzip
import hashlib
import hmac
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
import threading
import time
import zlib
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, quote, urljoin, urlparse
from urllib.request import (
    HTTPHandler,
    HTTPRedirectHandler,
    HTTPSHandler,
    Request,
    build_opener,
    urlopen,
)

PORT = int(os.environ.get("PORT", "8787"))
HOST = os.environ.get("HOST", "127.0.0.1")
CHUNK_SIZE = 65536  # 64 KB por ciclo (zero buffer em RAM)
IPTV_CHUNK_SIZE = 32768  # 32 KB para baixa latência em streams IPTV ao vivo
IPTV_MAX_REDIRECTS = 5
IPTV_DEFAULT_TIMEOUT = 45
IPTV_MAX_TIMEOUT = 180
DEFAULT_IPTV_USER_AGENT = "VLC/3.0.20 LibVLC/3.0.20"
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


BLOCKED_IPTV_HOST_SUFFIXES = (
    ".local",
    ".localhost",
    ".internal",
    ".lan",
    ".home.arpa",
    ".arpa",
    ".ts.net",
)


def _is_public_ip(ip_str):
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False
    if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
        addr = addr.ipv4_mapped
    return (
        addr.is_global
        and not addr.is_private
        and not addr.is_loopback
        and not addr.is_link_local
        and not addr.is_multicast
        and not addr.is_reserved
        and not addr.is_unspecified
    )


def validate_iptv_url(target_url):
    """Valida URL IPTV (http/https) bloqueando hosts locais/privados (proteção SSRF)."""
    try:
        parsed = urlparse(target_url)
    except Exception:
        return False, "Malformed URL"

    if parsed.scheme not in ("http", "https"):
        return False, "Only http:// and https:// URLs are allowed"

    hostname = (parsed.hostname or "").strip().lower().rstrip(".")
    if not hostname:
        return False, "Missing hostname"

    if hostname == "localhost" or any(hostname.endswith(s) for s in BLOCKED_IPTV_HOST_SUFFIXES):
        return False, "Local or private hostname is forbidden"

    try:
        port = parsed.port
    except ValueError:
        return False, "Invalid port"
    if port is not None and not (1 <= port <= 65535):
        return False, "Port out of range"

    # Se já for literal IP, validar diretamente sem DNS
    try:
        ipaddress.ip_address(hostname)
        if not _is_public_ip(hostname):
            return False, "Private, loopback, or reserved IP address is forbidden"
        return True, ""
    except ValueError:
        pass

    try:
        addrinfo = socket.getaddrinfo(
            hostname,
            port or (443 if parsed.scheme == "https" else 80),
            type=socket.SOCK_STREAM,
        )
    except OSError as err:
        return False, f"DNS resolution failed: {err}"

    if not addrinfo:
        return False, "Host did not resolve to any IP address"

    for info in addrinfo:
        ip_str = info[4][0]
        if not _is_public_ip(ip_str):
            return False, "Resolved host points to a non-public IP address"

    return True, ""


def sanitize_header_value(raw_value, max_len=256):
    if not raw_value:
        return ""
    cleaned = re.sub(r"[\r\n\x00-\x1f]+", " ", str(raw_value)).strip()
    return cleaned[:max_len]


class SafeIptvRedirectHandler(HTTPRedirectHandler):
    """Segue redirects HTTP/HTTPS de provedores IPTV validando proteção SSRF em cada hop."""

    def __init__(self, max_redirects=IPTV_MAX_REDIRECTS):
        super().__init__()
        self._max_redirects = max_redirects
        self._redirect_count = 0

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        self._redirect_count += 1
        if self._redirect_count > self._max_redirects:
            raise HTTPError(newurl, 502, "Too many redirects", headers, fp)

        resolved_url = urljoin(req.full_url, newurl)
        allowed, reason = validate_iptv_url(resolved_url)
        if not allowed:
            raise HTTPError(
                resolved_url,
                403,
                f"Forbidden redirect target: {reason}",
                headers,
                fp,
            )

        new_req = super().redirect_request(req, fp, code, msg, headers, resolved_url)
        if new_req is not None:
            for header_name in ("User-Agent", "Referer", "Range", "Accept-Encoding"):
                val = req.get_header(header_name)
                if val and not new_req.has_header(header_name):
                    new_req.add_header(header_name, val)
        return new_req


VOD_PATH_RE = re.compile(r"/(?:movie|movies|series|vod)/", re.IGNORECASE)
VOD_EXT_RE = re.compile(r"\.(?:mkv|mp4|avi|mov|m4v|wmv|flv|webm)(?:$|[?|])", re.IGNORECASE)


def is_iptv_vod_url(raw_line):
    url_part = raw_line.split("|", 1)[0].strip()
    if not url_part:
        return False
    return bool(VOD_PATH_RE.search(url_part) or VOD_EXT_RE.search(url_part))


def parse_iptv_timeout(raw_val):
    try:
        val = int(raw_val)
        return max(10, min(val, IPTV_MAX_TIMEOUT))
    except (TypeError, ValueError):
        return IPTV_DEFAULT_TIMEOUT


DEFAULT_WEB_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
VISIONOS_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/26.0 Safari/605.1.15"
)
VISIONOS_COMPAT_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
IOS_PRODUCER_USER_AGENT = (
    "com.google.ios.youtubeproducer/0.147.945 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"
)
TV_SAMSUNG_USER_AGENT = (
    "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 "
    "(KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36"
)
ANDROID_KIDS_USER_AGENT = (
    "com.google.android.apps.youtube.kids/10.17.0 (Linux; U; Android 11) gzip"
)
ANDROID_USER_AGENT = (
    "com.google.android.youtube/21.26.364 (Linux; U; Android 11) gzip"
)
IOS_USER_AGENT = (
    "com.google.ios.youtube/21.26.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"
)

GOOGLEVIDEO_UA_BY_CLIENT = {
    "VISIONOS": VISIONOS_USER_AGENT,
    "IOS_PRODUCER": IOS_PRODUCER_USER_AGENT,
    "TVHTML5": TV_SAMSUNG_USER_AGENT,
    "ANDROID_KIDS": ANDROID_KIDS_USER_AGENT,
    "ANDROID": ANDROID_USER_AGENT,
    "IOS": IOS_USER_AGENT,
}

INNERTUBE_CLIENTS = (
    {
        "key": "visionos",
        "client_name": "VISIONOS",
        "client_id": "101",
        "client_version": "1.02",
        "user_agent": VISIONOS_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "deviceMake": "Apple",
            "deviceModel": "RealityDevice17,1",
            "userAgent": VISIONOS_USER_AGENT,
            "osName": "visionOS",
            "osVersion": "26.5.23O471",
        },
    },
    {
        "key": "ios_producer",
        "client_name": "IOS_PRODUCER",
        "client_id": "92",
        "client_version": "0.147.945",
        "user_agent": IOS_PRODUCER_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "deviceMake": "Apple",
            "deviceModel": "iPhone16,2",
            "userAgent": IOS_PRODUCER_USER_AGENT,
            "osName": "iPhone",
            "osVersion": "18.3.2.22D82",
        },
    },
    {
        "key": "visionos_compat",
        "client_name": "VISIONOS",
        "client_id": "101",
        "client_version": "0.1",
        "user_agent": VISIONOS_COMPAT_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "deviceMake": "Apple",
            "deviceModel": "RealityDevice14,1",
            "userAgent": VISIONOS_COMPAT_USER_AGENT,
            "osName": "visionOS",
            "osVersion": "1.3.21O771",
        },
    },
    {
        "key": "tv_samsung",
        "client_name": "TVHTML5",
        "client_id": "7",
        "client_version": "5.20260707",
        "user_agent": TV_SAMSUNG_USER_AGENT,
        "needs_sts": True,
        "client_fields": {
            "userAgent": TV_SAMSUNG_USER_AGENT,
        },
    },
    {
        "key": "android_kids",
        "client_name": "ANDROID_KIDS",
        "client_id": "18",
        "client_version": "10.17.0",
        "user_agent": ANDROID_KIDS_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "androidSdkVersion": 30,
            "osName": "Android",
            "osVersion": "11",
        },
    },
    {
        "key": "android",
        "client_name": "ANDROID",
        "client_id": "3",
        "client_version": "21.26.364",
        "user_agent": ANDROID_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "androidSdkVersion": 30,
            "osName": "Android",
            "osVersion": "11",
        },
    },
    {
        "key": "ios",
        "client_name": "IOS",
        "client_id": "5",
        "client_version": "21.26.4",
        "user_agent": IOS_USER_AGENT,
        "needs_sts": False,
        "client_fields": {
            "deviceMake": "Apple",
            "deviceModel": "iPhone16,2",
            "userAgent": IOS_USER_AGENT,
            "osName": "iPhone",
            "osVersion": "18.3.2.22D82",
        },
    },
)

PREFERRED_H264_ITAGS = (134, 135, 136, 298, 133, 137, 299, 160)
PREFERRED_AV1_ITAGS = (396, 397, 398, 395, 399, 394)
KNOWN_H264_ITAGS = frozenset((18, 22, 133, 134, 135, 136, 137, 160, 298, 299))
DEFAULT_SIGNATURE_TIMESTAMP = 20802001
METADATA_CACHE_TTL_SECONDS = 1800  # 30 minutos
PROBE_REJECT_HTTP_CODES = frozenset((400, 401, 403, 404, 410, 429))
YOUTUBE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{11}$")

_CACHE_LOCK = threading.Lock()
_VISITOR_CACHE = {"value": "", "expires_at": 0.0}
_STS_CACHE = {"value": 0, "expires_at": 0.0}


def user_agent_for_googlevideo_url(target_url):
    """Retorna um User-Agent compatível com o cliente InnerTube que gerou a URL googlevideo."""
    if not target_url:
        return DEFAULT_WEB_USER_AGENT
    try:
        client_vals = parse_qs(urlparse(target_url).query).get("c") or []
        if client_vals:
            client_key = client_vals[0].strip().upper()
            if client_key in GOOGLEVIDEO_UA_BY_CLIENT:
                return GOOGLEVIDEO_UA_BY_CLIENT[client_key]
    except Exception:
        pass
    return DEFAULT_WEB_USER_AGENT


class ResolveError(Exception):
    def __init__(self, message, code="RESOLVE_FAILED"):
        super().__init__(message)
        self.code = code


def _read_response_text(res):
    raw = res.read()
    if (res.headers.get("Content-Encoding") or "").lower() == "gzip":
        raw = gzip.decompress(raw)
    return raw.decode("utf-8", errors="replace")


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


def is_drc_audio(fmt):
    """Identifica faixas de áudio DRC (Dynamic Range Compression) para preferir o áudio padrão."""
    if fmt.get("isDrc"):
        return True
    url = fmt.get("url") or ""
    if not url:
        return False
    try:
        xtags_vals = parse_qs(urlparse(url).query).get("xtags") or []
        for raw in xtags_vals:
            for part in raw.split(":"):
                if part.strip().lower() == "drc=1":
                    return True
    except Exception:
        pass
    return False


def is_aac_mp4_audio(fmt):
    itag = fmt.get("itag")
    if itag in (140, 139, 141):
        return True
    mime = (fmt.get("mimeType") or "").lower()
    if "audio/mp4" not in mime:
        return False
    return "mp4a" in mime or "codecs=" not in mime


def is_h264_mp4(fmt):
    if fmt.get("itag") in KNOWN_H264_ITAGS:
        return True
    mime = (fmt.get("mimeType") or "").lower()
    return "video/mp4" in mime and ("avc1" in mime or "avc3" in mime)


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


def rank_audio_candidates(adaptive_formats):
    """Ordena os streams de áudio priorizando idioma original, AAC (mp4a) e faixas não-DRC."""
    aac_mp4 = [f for f in adaptive_formats if f.get("url") and is_aac_mp4_audio(f)]
    other_mp4 = [
        f
        for f in adaptive_formats
        if f.get("url") and not is_aac_mp4_audio(f) and "audio/mp4" in (f.get("mimeType") or "").lower()
    ]
    other_audio = [
        f
        for f in adaptive_formats
        if f.get("url")
        and (f.get("mimeType") or "").lower().startswith("audio/")
        and "audio/mp4" not in (f.get("mimeType") or "").lower()
    ]

    def audio_sort_key(fmt):
        itag = fmt.get("itag")
        aac_rank = 2 if is_aac_mp4_audio(fmt) else (1 if "audio/mp4" in (fmt.get("mimeType") or "").lower() else 0)
        itag_rank = 3 if itag == 140 else (2 if itag == 139 else 1)
        non_drc_rank = 0 if is_drc_audio(fmt) else 1
        bitrate = int(fmt.get("bitrate") or 0)
        return (original_audio_priority(fmt), aac_rank, itag_rank, non_drc_rank, bitrate)

    ordered = sorted(aac_mp4, key=audio_sort_key, reverse=True)
    ordered.extend(sorted(other_mp4, key=audio_sort_key, reverse=True))
    ordered.extend(sorted(other_audio, key=audio_sort_key, reverse=True))
    return ordered


def pick_best_original_audio(adaptive_formats):
    """Seleciona o melhor stream de áudio MP4/AAC garantindo prioridade para o idioma original."""
    candidates = rank_audio_candidates(adaptive_formats)
    return candidates[0] if candidates else None


def rank_video_candidates(formats, adaptive):
    """Separa candidatos de vídeo MP4 em H.264 prioritários e fallback MP4 (ex.: AV1) sem WebM."""
    h264_candidates = []
    seen_urls = set()

    def add_candidate(target_list, fmt):
        url = fmt.get("url")
        if url and url not in seen_urls:
            seen_urls.add(url)
            target_list.append(fmt)

    # 1. Muxed itag 18 (MP4 360p H.264 Baseline + AAC) com áudio original
    itag18_candidates = sorted(
        [f for f in formats if f.get("itag") == 18 and f.get("url")],
        key=original_audio_priority,
        reverse=True,
    )
    for fmt in itag18_candidates:
        add_candidate(h264_candidates, fmt)

    # 2. Outros formatos muxed MP4 H.264 (ex.: itag 22)
    other_muxed_h264 = sorted(
        [f for f in formats if f.get("url") and f.get("itag") != 18 and is_h264_mp4(f)],
        key=original_audio_priority,
        reverse=True,
    )
    for fmt in other_muxed_h264:
        add_candidate(h264_candidates, fmt)

    # 3. Adaptativos H.264 (avc1) na ordem ideal de fluidez/compatibilidade para o navegador Tesla
    for preferred_itag in PREFERRED_H264_ITAGS:
        for fmt in adaptive:
            if fmt.get("itag") == preferred_itag and fmt.get("url") and is_h264_mp4(fmt):
                add_candidate(h264_candidates, fmt)

    # 4. Qualquer outro adaptativo MP4 H.264 restante, ordenado por altura próxima a 480p
    remaining_h264 = [f for f in adaptive if f.get("url") and is_h264_mp4(f)]
    remaining_h264.sort(key=lambda f: (abs(int(f.get("height") or 480) - 480), int(f.get("bitrate") or 0)))
    for fmt in remaining_h264:
        add_candidate(h264_candidates, fmt)

    # 5. Fallback MP4 não-H.264 (ex.: AV1 av01 para WebCodecs quando o vídeo não tiver avc1)
    fallback_mp4 = []
    for preferred_itag in PREFERRED_AV1_ITAGS:
        for fmt in adaptive:
            if (
                fmt.get("itag") == preferred_itag
                and fmt.get("url")
                and "video/mp4" in (fmt.get("mimeType") or "").lower()
            ):
                add_candidate(fallback_mp4, fmt)

    other_mp4 = [
        f
        for f in (list(formats) + list(adaptive))
        if f.get("url") and "video/mp4" in (f.get("mimeType") or "").lower()
    ]
    other_mp4.sort(key=lambda f: (abs(int(f.get("height") or 480) - 480), int(f.get("bitrate") or 0)))
    for fmt in other_mp4:
        add_candidate(fallback_mp4, fmt)

    return h264_candidates, fallback_mp4


def fetch_visitor_data(video_id=None, force_refresh=False):
    """Obtém visitorData de forma rápida (sw.js_data -> visitor_id -> watch com SOCS=CAI) e faz cache."""
    now = time.time()
    if not force_refresh:
        with _CACHE_LOCK:
            if _VISITOR_CACHE["value"] and _VISITOR_CACHE["expires_at"] > now:
                return _VISITOR_CACHE["value"]

    visitor_data = ""

    # 1. sw.js_data (~4 KB, sem redirecionamento de consentimento GDPR e sem baixar 1.5 MB de HTML)
    try:
        req = Request(
            "https://www.youtube.com/sw.js_data",
            headers={
                "User-Agent": DEFAULT_WEB_USER_AGENT,
                "Cookie": "SOCS=CAI",
            },
        )
        with urlopen(req, timeout=8, context=SSL_CTX) as res:
            body = _read_response_text(res).lstrip()
            if body.startswith(")]}'"):
                body = body[4:].lstrip()
            sw_data = json.loads(body)
            candidate = sw_data[0][2][0][0][13]
            if isinstance(candidate, str) and len(candidate) >= 10:
                visitor_data = candidate
    except Exception:
        pass

    # 2. Fallback via endpoint leve /youtubei/v1/visitor_id
    if not visitor_data:
        try:
            payload = {
                "context": {
                    "client": {
                        "clientName": "WEB",
                        "clientVersion": "2.20261201.00.00",
                        "hl": "en",
                    }
                }
            }
            req = Request(
                "https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false",
                data=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": DEFAULT_WEB_USER_AGENT,
                    "Origin": "https://www.youtube.com",
                    "Cookie": "SOCS=CAI",
                },
                method="POST",
            )
            with urlopen(req, timeout=8, context=SSL_CTX) as res:
                data = json.loads(_read_response_text(res))
                candidate = (data.get("responseContext") or {}).get("visitorData") or ""
                if isinstance(candidate, str) and len(candidate) >= 10:
                    visitor_data = candidate
        except Exception:
            pass

    # 3. Último fallback: watch page com Cookie SOCS=CAI (evita tela consent.youtube.com na UE)
    if not visitor_data and video_id:
        try:
            req = Request(
                f"https://www.youtube.com/watch?v={video_id}",
                headers={
                    "User-Agent": DEFAULT_WEB_USER_AGENT,
                    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                    "Cookie": "SOCS=CAI",
                },
            )
            with urlopen(req, timeout=12, context=SSL_CTX) as res:
                watch_html = _read_response_text(res)
                visitor_match = re.search(r'"visitorData":\s*"([^"]+)"', watch_html)
                if visitor_match:
                    visitor_data = visitor_match.group(1)
        except Exception:
            pass

    if visitor_data:
        with _CACHE_LOCK:
            _VISITOR_CACHE["value"] = visitor_data
            _VISITOR_CACHE["expires_at"] = time.time() + METADATA_CACHE_TTL_SECONDS

    return visitor_data


def fetch_signature_timestamp(video_id):
    """Obtém signatureTimestamp atualizado do player base.js (com cache de 30 min) para clientes TVHTML5."""
    now = time.time()
    with _CACHE_LOCK:
        if _STS_CACHE["value"] and _STS_CACHE["expires_at"] > now:
            return _STS_CACHE["value"]

    sts = 0
    try:
        req = Request(
            f"https://www.youtube.com/watch?v={video_id}",
            headers={
                "User-Agent": DEFAULT_WEB_USER_AGENT,
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Cookie": "SOCS=CAI",
            },
        )
        with urlopen(req, timeout=12, context=SSL_CTX) as res:
            watch_html = _read_response_text(res)

        sts_match = re.search(r'"signatureTimestamp":\s*(\d+)', watch_html)
        if sts_match:
            sts = int(sts_match.group(1))
        else:
            js_match = re.search(r'"jsUrl":\s*"([^"]+)"', watch_html)
            if js_match:
                js_path = js_match.group(1).replace("\\/", "/")
                js_url = js_path if js_path.startswith("http") else urljoin("https://www.youtube.com", js_path)
                js_req = Request(js_url, headers={"User-Agent": DEFAULT_WEB_USER_AGENT})
                with urlopen(js_req, timeout=12, context=SSL_CTX) as js_res:
                    js_text = _read_response_text(js_res)
                sts_js_match = re.search(r"signatureTimestamp\s*:\s*(\d+)", js_text)
                if sts_js_match:
                    sts = int(sts_js_match.group(1))
    except Exception:
        pass

    if sts > 0:
        with _CACHE_LOCK:
            _STS_CACHE["value"] = sts
            _STS_CACHE["expires_at"] = time.time() + METADATA_CACHE_TTL_SECONDS
        return sts

    return DEFAULT_SIGNATURE_TIMESTAMP


def resolve_canonical_music_video_id(video_id, visitor_data=""):
    """Consulta navigation/resolve_url no YouTube Music para faixas relançadas sob novo videoId."""
    try:
        client_ctx = {
            "clientName": "WEB_REMIX",
            "clientVersion": "1.20261201.03.00",
            "hl": "en",
        }
        if visitor_data:
            client_ctx["visitorData"] = visitor_data
        payload = {
            "context": {"client": client_ctx},
            "url": f"https://music.youtube.com/watch?v={video_id}",
        }
        headers = {
            "Content-Type": "application/json",
            "User-Agent": DEFAULT_WEB_USER_AGENT,
            "Origin": "https://music.youtube.com",
            "X-YouTube-Client-Name": "67",
        }
        if visitor_data:
            headers["X-Goog-Visitor-Id"] = visitor_data
        req = Request(
            "https://music.youtube.com/youtubei/v1/navigation/resolve_url?prettyPrint=false",
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        with urlopen(req, timeout=8, context=SSL_CTX) as res:
            data = json.loads(_read_response_text(res))
        resolved_id = (
            ((data.get("endpoint") or {}).get("watchEndpoint") or {}).get("videoId") or ""
        ).strip()
        if resolved_id and resolved_id != video_id and YOUTUBE_ID_RE.match(resolved_id):
            return resolved_id
    except Exception:
        pass
    return None


def probe_stream_url(url, user_agent=None, timeout=6):
    """Testa rapidamente se a URL googlevideo responde 200/206 (rejeita 403/404/410 antes de enviar ao player)."""
    if not url or not is_allowed_upstream_url(url):
        return False, 403
    req = Request(
        url,
        headers={
            "User-Agent": user_agent or user_agent_for_googlevideo_url(url),
            "Range": "bytes=0-63",
        },
        method="GET",
    )
    try:
        with urlopen(req, timeout=timeout, context=SSL_CTX) as res:
            status = getattr(res, "status", None) or res.getcode()
            content_type = (res.headers.get("Content-Type") or "").lower()
            if status in (200, 206) and "text/html" not in content_type and "application/json" not in content_type:
                res.read(64)
                return True, status
            return False, status
    except HTTPError as err:
        if err.code in PROBE_REJECT_HTTP_CODES:
            return False, err.code
        return True, err.code
    except Exception:
        # Em caso de timeout transitório de rede móvel, não descarta o stream sem necessidade
        return True, None


def call_innertube_player(client_cfg, video_id, visitor_data="", signature_timestamp=None):
    """Consulta o endpoint /youtubei/v1/player para um cliente InnerTube específico (sem enviar Cookie malformado)."""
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

    player_req = Request(
        "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
        data=json.dumps(player_req_body).encode("utf-8"),
        headers=headers,
        method="POST",
    )

    with urlopen(player_req, timeout=12, context=SSL_CTX) as player_res:
        return json.loads(_read_response_text(player_res))


def _build_stream_payload(requested_video_id, origin, client_cfg, player_data, target_video, target_audio):
    raw_mp4_url = target_video["url"]
    raw_audio_url = (target_audio or target_video).get("url") or raw_mp4_url
    title = (player_data.get("videoDetails") or {}).get("title") or f"YouTube ({requested_video_id})"
    audio_track_info = (
        (target_audio or {}).get("audioTrack")
        if isinstance((target_audio or {}).get("audioTrack"), dict)
        else None
    )
    return {
        "videoId": requested_video_id,
        "title": title,
        "mp4StreamUrl": sign_proxy_url(origin, raw_mp4_url),
        "rawMp4Url": raw_mp4_url,
        "audioUrl": sign_proxy_url(origin, raw_audio_url),
        "rawAudioUrl": raw_audio_url,
        "audioTrack": (audio_track_info or {}).get("displayName") or "original",
        "codec": target_video.get("mimeType") or "H.264 / AAC",
        "source": f"innertube-{client_cfg['key']}",
    }


def _select_verified_audio(target_video, is_muxed_video, adaptive, client_ua):
    ranked_audio = rank_audio_candidates(adaptive)
    if not ranked_audio:
        return target_video, None

    has_multi_audio = any(
        isinstance(f.get("audioTrack"), dict) or bool(parse_xtags_acont(f.get("url") or ""))
        for f in ranked_audio
    )
    if is_muxed_video and not has_multi_audio:
        return target_video, None

    last_reject_status = None
    for audio_fmt in ranked_audio[:3]:
        audio_url = audio_fmt.get("url")
        if not audio_url:
            continue
        if audio_url == target_video.get("url"):
            return audio_fmt, None
        ok, status = probe_stream_url(audio_url, user_agent=client_ua)
        if ok:
            return audio_fmt, None
        if status in PROBE_REJECT_HTTP_CODES:
            last_reject_status = status

    if is_muxed_video:
        return target_video, None
    return None, last_reject_status


def _resolve_stream_with_clients(requested_video_id, target_video_id, origin, visitor_data):
    best_non_h264_result = None
    last_error_code = "RESOLVE_FAILED"
    last_error_message = "No playable stream URL found in YouTube InnerTube response"
    forbidden_error_message = ""
    bot_check_message = ""
    had_unplayable = False
    refreshed_visitor_once = False

    for client_cfg in INNERTUBE_CLIENTS:
        sts = fetch_signature_timestamp(target_video_id) if client_cfg.get("needs_sts") else None
        try:
            player_data = call_innertube_player(
                client_cfg,
                target_video_id,
                visitor_data=visitor_data,
                signature_timestamp=sts,
            )
        except HTTPError as err:
            last_error_code = f"HTTP_{err.code}"
            last_error_message = f"InnerTube ({client_cfg['key']}) returned HTTP {err.code}"
            continue
        except Exception as err:
            last_error_message = f"InnerTube ({client_cfg['key']}) failed: {err}"
            continue

        playability = player_data.get("playabilityStatus") or {}
        status = playability.get("status")

        # Se o primeiro cliente receber LOGIN_REQUIRED com visitorData em cache, renova visitorData 1x
        if status == "LOGIN_REQUIRED" and not refreshed_visitor_once:
            refreshed_visitor_once = True
            fresh_vd = fetch_visitor_data(target_video_id, force_refresh=True)
            if fresh_vd and fresh_vd != visitor_data:
                visitor_data = fresh_vd
                try:
                    player_data = call_innertube_player(
                        client_cfg,
                        target_video_id,
                        visitor_data=visitor_data,
                        signature_timestamp=sts,
                    )
                    playability = player_data.get("playabilityStatus") or {}
                    status = playability.get("status")
                except Exception:
                    continue

        if status != "OK":
            reason = playability.get("reason") or "unplayable"
            msg = f"YouTube playability status ({client_cfg['key']}): {status} ({reason})"
            if status == "LOGIN_REQUIRED":
                bot_check_message = bot_check_message or msg
                last_error_code = "YOUTUBE_BOT_CHECK"
            else:
                had_unplayable = True
                last_error_code = f"YOUTUBE_{status or 'UNPLAYABLE'}"
            last_error_message = msg
            continue

        streaming_data = player_data.get("streamingData") or {}
        formats = streaming_data.get("formats") or []
        adaptive = streaming_data.get("adaptiveFormats") or []
        muxed_urls = {f.get("url") for f in formats if f.get("url")}
        client_ua = client_cfg["user_agent"]

        h264_candidates, fallback_mp4_candidates = rank_video_candidates(formats, adaptive)

        # Tentar primeiro candidatos H.264 (avc1) testando alcance real (evita 403 no /proxy)
        for target_video in h264_candidates[:2]:
            v_url = target_video.get("url")
            ok, probe_status = probe_stream_url(v_url, user_agent=client_ua)
            if ok:
                is_muxed = v_url in muxed_urls
                target_audio, audio_reject_status = _select_verified_audio(
                    target_video, is_muxed, adaptive, client_ua
                )
                if target_audio is not None:
                    return _build_stream_payload(
                        requested_video_id,
                        origin,
                        client_cfg,
                        player_data,
                        target_video,
                        target_audio,
                    )
                if audio_reject_status in PROBE_REJECT_HTTP_CODES:
                    forbidden_error_message = (
                        f"Audio probe ({client_cfg['key']}) returned HTTP {audio_reject_status}"
                    )
                continue
            if probe_status in PROBE_REJECT_HTTP_CODES:
                forbidden_error_message = (
                    f"Stream probe ({client_cfg['key']} itag={target_video.get('itag')}) "
                    f"returned HTTP {probe_status}"
                )

        # Guardar fallback MP4 não-H.264 (ex.: AV1) mas seguir tentando outros clientes por H.264
        if best_non_h264_result is None:
            for target_video in fallback_mp4_candidates[:2]:
                v_url = target_video.get("url")
                ok, probe_status = probe_stream_url(v_url, user_agent=client_ua)
                if ok:
                    is_muxed = v_url in muxed_urls
                    target_audio, audio_reject_status = _select_verified_audio(
                        target_video, is_muxed, adaptive, client_ua
                    )
                    if target_audio is not None:
                        best_non_h264_result = _build_stream_payload(
                            requested_video_id,
                            origin,
                            client_cfg,
                            player_data,
                            target_video,
                            target_audio,
                        )
                        break
                    if audio_reject_status in PROBE_REJECT_HTTP_CODES:
                        forbidden_error_message = (
                            f"Audio probe ({client_cfg['key']}) returned HTTP {audio_reject_status}"
                        )
                    continue
                if probe_status in PROBE_REJECT_HTTP_CODES:
                    forbidden_error_message = (
                        f"Stream probe ({client_cfg['key']} itag={target_video.get('itag')}) "
                        f"returned HTTP {probe_status}"
                    )

    if best_non_h264_result is not None:
        return best_non_h264_result

    if forbidden_error_message:
        raise ResolveError(forbidden_error_message, code="STREAM_FORBIDDEN")
    if bot_check_message and not had_unplayable:
        raise ResolveError(bot_check_message, code="YOUTUBE_BOT_CHECK")
    raise ResolveError(last_error_message, code=last_error_code)


def resolve_stream_for_video(video_id, origin):
    visitor_data = fetch_visitor_data(video_id)
    try:
        return _resolve_stream_with_clients(video_id, video_id, origin, visitor_data)
    except ResolveError as err:
        if err.code in ("YOUTUBE_UNPLAYABLE", "YOUTUBE_ERROR"):
            canonical_id = resolve_canonical_music_video_id(video_id, visitor_data=visitor_data)
            if canonical_id and canonical_id != video_id:
                return _resolve_stream_with_clients(video_id, canonical_id, origin, visitor_data)
        raise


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
        self.send_header(
            "Access-Control-Allow-Headers",
            "Range, Content-Type, Authorization, X-IPTV-User-Agent, X-IPTV-Referer, X-IPTV-Accept-Gzip",
        )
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
                    "engine": "innertube-multi-v3",
                    "auth": "required",
                    "iptvProxy": True,
                    "iptvLiveFilter": True,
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

        if pathname == "/iptv/proxy":
            target_url = (query.get("url") or [None])[0]
            if not target_url:
                self.send_json(400, {"error": "Missing url parameter"})
                return
            exp_str = (query.get("exp") or [""])[0]
            sig = (query.get("sig") or [""])[0]
            if not (verify_proxy_signature(target_url, exp_str, sig) or self.is_authorized_bearer(query)):
                self.send_unauthorized()
                return
            allowed, reason = validate_iptv_url(target_url)
            if not allowed:
                self.send_json(
                    403,
                    {
                        "error": "Forbidden upstream URL",
                        "code": "FORBIDDEN_UPSTREAM",
                        "details": reason,
                    },
                )
                return
            custom_ua = sanitize_header_value(
                self.headers.get("X-IPTV-User-Agent") or (query.get("ua") or [""])[0]
            )
            custom_ref = sanitize_header_value(
                self.headers.get("X-IPTV-Referer") or (query.get("ref") or [""])[0],
                max_len=512,
            )
            req_timeout = parse_iptv_timeout((query.get("timeout") or [None])[0])
            filter_mode = ((query.get("filter") or [""])[0]).strip().lower()
            accept_gzip = (
                self.headers.get("X-IPTV-Accept-Gzip") == "1"
                or filter_mode == "live"
            )
            self.proxy_iptv_upstream(
                target_url,
                user_agent=custom_ua,
                referer=custom_ref,
                timeout_sec=req_timeout,
                accept_gzip=accept_gzip,
                filter_live=(filter_mode == "live"),
            )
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

    def _write_chunked(self, data):
        if not data:
            return
        self.wfile.write(f"{len(data):x}\r\n".encode("ascii"))
        self.wfile.write(data)
        self.wfile.write(b"\r\n")
        self.wfile.flush()

    def _stream_filtered_live_m3u(self, upstream_res, content_encoding):
        """Filtra listas M3U gigantes linha-a-linha (zero RAM) descartando VOD (/movie/, /series/, .mkv/.mp4)."""
        is_gzip = "gzip" in (content_encoding or "").lower()
        decompressor = zlib.decompressobj(16 + zlib.MAX_WBITS) if is_gzip else None
        read_fn = getattr(upstream_res, "read1", None) or upstream_res.read

        line_buf = bytearray()
        pending_meta = []
        out_buf = bytearray()
        passthrough_hls = False
        header_checked = False

        def emit_bytes(b):
            out_buf.extend(b)
            if len(out_buf) >= 16384:
                self._write_chunked(bytes(out_buf))
                out_buf.clear()

        def process_line(raw_line_bytes):
            nonlocal passthrough_hls, header_checked
            text_line = raw_line_bytes.decode("utf-8", errors="replace").strip()
            if not text_line:
                return
            if not header_checked:
                upper_head = text_line.upper()
                if (
                    upper_head.startswith("#EXT-X-TARGETDURATION:")
                    or upper_head.startswith("#EXT-X-STREAM-INF:")
                    or upper_head.startswith("#EXT-X-MEDIA-SEQUENCE:")
                ):
                    passthrough_hls = True
                    header_checked = True
                    for m in pending_meta:
                        emit_bytes(m)
                    pending_meta.clear()
                    emit_bytes((text_line + "\n").encode("utf-8"))
                    return
                if not text_line.startswith("#"):
                    header_checked = True

            if passthrough_hls:
                emit_bytes((text_line + "\n").encode("utf-8"))
                return

            if text_line.startswith("#"):
                upper = text_line.upper()
                if upper.startswith("#EXTM3U"):
                    emit_bytes((text_line + "\n").encode("utf-8"))
                elif (
                    upper.startswith("#EXTINF:")
                    or upper.startswith("#EXTGRP:")
                    or upper.startswith("#EXTVLCOPT:")
                ):
                    pending_meta.append((text_line + "\n").encode("utf-8"))
                return

            # Linha de URL de canal
            if not is_iptv_vod_url(text_line):
                for m in pending_meta:
                    emit_bytes(m)
                emit_bytes((text_line + "\n").encode("utf-8"))
            pending_meta.clear()

        while True:
            raw_chunk = read_fn(CHUNK_SIZE)
            if not raw_chunk:
                break
            decoded = decompressor.decompress(raw_chunk) if decompressor else raw_chunk
            if not decoded:
                continue
            line_buf.extend(decoded)
            start = 0
            while True:
                nl = line_buf.find(b"\n", start)
                if nl < 0:
                    break
                process_line(bytes(line_buf[start:nl]))
                start = nl + 1
            if start > 0:
                del line_buf[:start]

        if decompressor:
            tail = decompressor.flush()
            if tail:
                line_buf.extend(tail)
        if line_buf:
            process_line(bytes(line_buf))
        if out_buf:
            self._write_chunked(bytes(out_buf))
            out_buf.clear()
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    def proxy_iptv_upstream(
        self,
        target_url,
        user_agent="",
        referer="",
        timeout_sec=IPTV_DEFAULT_TIMEOUT,
        accept_gzip=False,
        filter_live=False,
    ):
        req_headers = {
            "User-Agent": user_agent or DEFAULT_IPTV_USER_AGENT,
            "Accept": "*/*",
        }
        if referer:
            req_headers["Referer"] = referer
        range_header = self.headers.get("Range")
        if range_header:
            req_headers["Range"] = range_header
        elif accept_gzip:
            req_headers["Accept-Encoding"] = "gzip"

        upstream_req = Request(target_url, headers=req_headers, method="GET")
        opener = build_opener(
            HTTPHandler(),
            HTTPSHandler(context=SSL_CTX),
            SafeIptvRedirectHandler(),
        )

        try:
            upstream_res = opener.open(upstream_req, timeout=timeout_sec)
        except HTTPError as err:
            if err.code == 403 and "Forbidden redirect target" in str(err.reason):
                self.send_json(
                    403,
                    {
                        "error": "Forbidden redirect target",
                        "code": "FORBIDDEN_UPSTREAM",
                        "details": str(err.reason),
                    },
                )
                return
            upstream_res = err
        except (URLError, Exception) as err:
            self.send_json(
                502,
                {
                    "error": "Failed to proxy IPTV upstream",
                    "code": "IPTV_UPSTREAM_ERROR",
                    "details": str(err),
                },
            )
            return

        try:
            status = getattr(upstream_res, "status", None) or upstream_res.getcode()
            final_url = ""
            try:
                final_url = upstream_res.geturl() or target_url
            except Exception:
                final_url = target_url

            upstream_encoding = upstream_res.headers.get("Content-Encoding", "")
            do_live_filter = filter_live and status == 200 and self.command != "HEAD"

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
                "x-final-url",
            }
            if do_live_filter:
                hop_by_hop.add("content-length")
                hop_by_hop.add("content-encoding")

            has_content_length = False
            for k, v in upstream_res.headers.items():
                lower_k = k.lower()
                if lower_k not in hop_by_hop:
                    if lower_k == "content-length":
                        has_content_length = True
                    self.send_header(k, v)

            use_chunked = do_live_filter or ((not has_content_length) and (self.command != "HEAD"))
            if use_chunked:
                self.send_header("Transfer-Encoding", "chunked")

            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header(
                "Access-Control-Allow-Headers",
                "Range, Content-Type, Authorization, X-IPTV-User-Agent, X-IPTV-Referer, X-IPTV-Accept-Gzip",
            )
            self.send_header(
                "Access-Control-Expose-Headers",
                "Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Final-URL",
            )
            if final_url:
                self.send_header("X-Final-URL", sanitize_header_value(final_url, max_len=2048))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()

            if self.command == "HEAD":
                return

            if do_live_filter:
                self._stream_filtered_live_m3u(upstream_res, upstream_encoding)
                return

            read_fn = getattr(upstream_res, "read1", None) or upstream_res.read
            while True:
                chunk = read_fn(IPTV_CHUNK_SIZE)
                if not chunk:
                    break
                if use_chunked:
                    self._write_chunked(chunk)
                else:
                    self.wfile.write(chunk)
                    self.wfile.flush()

            if use_chunked:
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            # Normal quando o usuário troca de canal ou fecha o player no Tesla
            self.close_connection = True
        finally:
            try:
                upstream_res.close()
            except Exception:
                pass

    def proxy_upstream(self, target_url):
        req_headers = {
            "User-Agent": user_agent_for_googlevideo_url(target_url),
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
                chunk = upstream_res.read(CHUNK_SIZE)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, OSError):
            # Normal quando o player do Tesla avança o vídeo ou fecha a ligação
            self.close_connection = True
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
