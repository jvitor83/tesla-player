#!/usr/bin/env python3
"""
Tests the Chaquopy wrapper (`android_worker.py`) directly against the original
`worker/server.py` (without modifying a single line of `server.py`):
  - TLS 1.2+
  - GET /health -> 200 JSON (NOT hijacked by frontend reverse proxy)
  - Reverse proxy of public frontend under `/` (Same-Origin for Tesla browser):
      - GET / and HEAD / return upstream HTML + COOP header
      - /assets/* cached in RAM (still served if upstream shuts down)
      - Gzip upstream transparently decompressed when client doesn't accept gzip,
        or passed through when client sends Accept-Encoding: gzip
      - /pair redirects 302 -> /pair/
      - Path traversal (/../secret) rejected with 400
  - Full Private Network Access / CORS headers (#2):
      - OPTIONS with Origin -> 204, reflected Origin + Vary: Origin,
        Access-Control-Allow-Private-Network: true, GET/HEAD/POST/OPTIONS, * + Authorization
      - OPTIONS without Origin -> 204, Access-Control-Allow-Origin: *
      - API GET with Origin -> reflected Origin + Access-Control-Allow-Private-Network: true
  - Mandatory Bearer auth (401 without token)
  - SSRF protection on /iptv/proxy (403)
  - TLS certificate hot-reload (`reload_certificate`)
  - Restart with a new WORKER_TOKEN in the same Python process
"""

import gzip
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import os
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
WORKER_DIR = os.path.abspath(os.path.join(ROOT, ".."))
PY_WRAPPER_DIR = os.path.join(ROOT, "app", "src", "main", "python")

sys.path.insert(0, WORKER_DIR)
sys.path.insert(0, PY_WRAPPER_DIR)

import android_worker  # noqa: E402


def find_free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def generate_self_signed(tmp_dir, cn):
    cert = os.path.join(tmp_dir, f"{cn}.crt")
    key = os.path.join(tmp_dir, f"{cn}.key")
    subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "ec",
            "-pkeyopt", "ec_paramgen_curve:prime256v1",
            "-keyout", key, "-out", cert,
            "-days", "1", "-nodes", "-subj", f"/CN={cn}",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return cert, key


class CollectLogs:
    def __init__(self):
        self.lines = []

    def onLog(self, msg):
        self.lines.append(msg)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def start_mock_frontend():
    """Minimal mock of https://jvitor83.github.io/tesla-player for reverse-proxy tests."""
    hits = {"index": 0, "asset": 0}
    index_html = b"<!doctype html><html><title>Tesla Play Center</title><script src='./assets/app-abc.js'></script></html>"
    asset_js = b"console.log('tesla-player-bundle-ok');"
    asset_gz = gzip.compress(asset_js)

    class MockFrontendHandler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/tesla-player/" or self.path == "/tesla-player/index.html":
                hits["index"] += 1
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(index_html)))
                self.end_headers()
                self.wfile.write(index_html)
                return
            if self.path == "/tesla-player/assets/app-abc.js":
                hits["asset"] += 1
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript; charset=utf-8")
                self.send_header("Content-Encoding", "gzip")
                self.send_header("Content-Length", str(len(asset_gz)))
                self.end_headers()
                self.wfile.write(asset_gz)
                return
            self.send_response(404)
            self.send_header("Content-Length", "9")
            self.end_headers()
            self.wfile.write(b"not found")

        def log_message(self, format, *args):  # noqa: A002
            pass

    port = find_free_port()
    srv = HTTPServer(("127.0.0.1", port), MockFrontendHandler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, f"http://127.0.0.1:{port}/tesla-player", hits, index_html, asset_js


def main():
    client_ssl = ssl.create_default_context()
    client_ssl.check_hostname = False
    client_ssl.verify_mode = ssl.CERT_NONE

    mock_srv, mock_frontend_url, hits, expected_html, expected_js = start_mock_frontend()

    logs = CollectLogs()
    port = find_free_port()
    token1 = "android-test-token-one-0123456789"
    token2 = "android-test-token-two-9876543210"

    with tempfile.TemporaryDirectory() as tmp_dir:
        cert1, key1 = generate_self_signed(tmp_dir, "cert-one.local")
        cert2, key2 = generate_self_signed(tmp_dir, "cert-two.local")

        public_url = f"https://cell.example.com:{port}"
        android_worker.start_worker(
            host="127.0.0.1",
            port=port,
            token=token1,
            public_url=public_url,
            cert_file=cert1,
            key_file=key1,
            access_log=True,
            log_callback=logs,
            frontend_url=mock_frontend_url,
        )
        time.sleep(0.2)
        assert android_worker.is_running(), "Worker should be running"

        base = f"https://127.0.0.1:{port}"

        # 1. GET /health -> still returns JSON (not proxied to frontend!)
        health_req = Request(f"{base}/health", headers={"Origin": "https://jvitor83.github.io"})
        with urlopen(health_req, context=client_ssl, timeout=5) as res:
            assert res.status == 200
            data = json.loads(res.read().decode("utf-8"))
            assert data["status"] == "ok"
            assert res.headers.get("Access-Control-Allow-Origin") == "https://jvitor83.github.io"
            assert res.headers.get("Access-Control-Allow-Private-Network") == "true"

        # 2a. OPTIONS without Origin (backwards compatibility)
        opt_req = Request(
            f"{base}/info?id=test",
            method="OPTIONS",
            headers={"Access-Control-Request-Private-Network": "true"},
        )
        with urlopen(opt_req, context=client_ssl, timeout=5) as res:
            assert res.status == 204
            assert res.headers.get("Access-Control-Allow-Origin") == "*"
            assert res.headers.get("Access-Control-Allow-Private-Network") == "true"
            assert "POST" in (res.headers.get("Access-Control-Allow-Methods") or "")
            assert "*" in (res.headers.get("Access-Control-Allow-Headers") or "")
            assert "Authorization" in (res.headers.get("Access-Control-Allow-Headers") or "")

        # 2b. OPTIONS with Origin + custom requested header (PNA/LNA #2)
        opt_origin_req = Request(
            f"{base}/info?id=test",
            method="OPTIONS",
            headers={
                "Origin": "https://jvitor83.github.io",
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization, x-custom-test",
                "Access-Control-Request-Private-Network": "true",
            },
        )
        with urlopen(opt_origin_req, context=client_ssl, timeout=5) as res:
            assert res.status == 204
            assert res.headers.get("Access-Control-Allow-Origin") == "https://jvitor83.github.io"
            assert "Origin" in (res.headers.get("Vary") or "")
            assert res.headers.get("Access-Control-Allow-Private-Network") == "true"
            allow_hdrs = (res.headers.get("Access-Control-Allow-Headers") or "").lower()
            assert "*" in allow_hdrs and "authorization" in allow_hdrs and "x-custom-test" in allow_hdrs

        # 3. Frontend reverse proxy: GET / and HEAD / (Same-Origin #1)
        with urlopen(f"{base}/", context=client_ssl, timeout=5) as res:
            assert res.status == 200
            assert res.read() == expected_html
            assert res.headers.get("X-Tesla-Worker-Proxy") == "frontend"
            assert res.headers.get("Cross-Origin-Opener-Policy") == "same-origin-allow-popups"

        head_req = Request(f"{base}/", method="HEAD")
        with urlopen(head_req, context=client_ssl, timeout=5) as res:
            assert res.status == 200
            assert res.read() == b""
            assert int(res.headers.get("Content-Length") or "0") == len(expected_html)

        # 4. Frontend reverse proxy: gzip decompression + immutable /assets/* RAM cache
        # Client without Accept-Encoding: gzip -> gets decompressed JS
        with urlopen(f"{base}/assets/app-abc.js", context=client_ssl, timeout=5) as res:
            assert res.status == 200
            assert res.read() == expected_js
            assert res.headers.get("Content-Encoding") is None
            assert "immutable" in (res.headers.get("Cache-Control") or "")
        assert hits["asset"] == 1

        # Client WITH Accept-Encoding: gzip -> gets cached gzip directly (upstream NOT hit again!)
        gz_req = Request(f"{base}/assets/app-abc.js", headers={"Accept-Encoding": "gzip"})
        with urlopen(gz_req, context=client_ssl, timeout=5) as res:
            assert res.status == 200
            assert res.headers.get("Content-Encoding") == "gzip"
            assert gzip.decompress(res.read()) == expected_js
        assert hits["asset"] == 1, "Immutable /assets/* should be served from RAM cache"

        # 5. /pair -> 302 redirect to /pair/ and path traversal rejected with 400
        no_redir = build_opener(NoRedirect(), android_worker._server_mod.HTTPSHandler(context=client_ssl))
        try:
            no_redir.open(f"{base}/pair", timeout=5)
            raise AssertionError("Expected 302 redirect for /pair")
        except HTTPError as err:
            assert err.code == 302
            assert err.headers.get("Location") == "/pair/"

        try:
            urlopen(f"{base}/assets/../../etc/passwd", context=client_ssl, timeout=5)
            raise AssertionError("Expected 400 for path traversal")
        except HTTPError as err:
            assert err.code == 400

        # 6. Offline fallback: stop mock upstream; cached `/` and `/assets/*` still serve!
        mock_srv.shutdown()
        mock_srv.server_close()
        with urlopen(f"{base}/", context=client_ssl, timeout=5) as res:
            assert res.status == 200
            assert res.read() == expected_html

        # 7. Missing token -> 401
        try:
            urlopen(f"{base}/info?id=test", context=client_ssl, timeout=5)
            raise AssertionError("Expected 401 without token")
        except HTTPError as err:
            assert err.code == 401

        # 8. SSRF blocked on /iptv/proxy with valid token -> 403
        ssrf_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token1}"},
        )
        try:
            urlopen(ssrf_req, context=client_ssl, timeout=5)
            raise AssertionError("Expected 403 SSRF")
        except HTTPError as err:
            assert err.code == 403

        # 9. TLS certificate hot-reload
        assert android_worker.reload_certificate(cert2, key2) is True
        with socket.create_connection(("127.0.0.1", port), timeout=5) as raw:
            with client_ssl.wrap_socket(raw, server_hostname="cert-two.local") as s:
                der = s.getpeercert(binary_form=True)
                assert der and len(der) > 100

        # 10. Logs never leak token
        joined = "\n".join(logs.lines)
        assert token1 not in joined, "Token must never appear in logs!"
        assert "GET /health -> 200" in joined

        # 11. Stop & Restart with a new token in the same Python process (Chaquopy behavior)
        android_worker.stop_worker()
        assert not android_worker.is_running()

        android_worker.start_worker(
            host="127.0.0.1",
            port=port,
            token=token2,
            public_url=public_url,
            cert_file=cert2,
            key_file=key2,
            access_log=False,
            log_callback=logs,
            frontend_url="",
        )
        time.sleep(0.2)

        old_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token1}"},
        )
        try:
            urlopen(old_req, context=client_ssl, timeout=5)
            raise AssertionError("Old token should return 401 after restart")
        except HTTPError as err:
            assert err.code == 401

        new_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token2}"},
        )
        try:
            urlopen(new_req, context=client_ssl, timeout=5)
            raise AssertionError("Expected 403 SSRF with new token")
        except HTTPError as err:
            assert err.code == 403

        android_worker.stop_worker()
        assert not android_worker.is_running()

        # 12. Plain HTTP loopback mode (Cloudflare Tunnel backend, no local cert)
        try:
            android_worker.start_worker(
                host="0.0.0.0",
                port=port,
                token=token2,
                public_url="https://quick-test.trycloudflare.com",
                cert_file="",
                key_file="",
            )
            raise AssertionError("Plain HTTP tunnel mode must reject non-loopback host 0.0.0.0")
        except ValueError:
            pass

        mock_srv2, mock_frontend_url2, _, expected_html2, _ = start_mock_frontend()
        try:
            android_worker.start_worker(
                host="127.0.0.1",
                port=port,
                token=token2,
                public_url="",
                cert_file="",
                key_file="",
                access_log=True,
                log_callback=logs,
                frontend_url=mock_frontend_url2,
            )
            time.sleep(0.2)
            assert android_worker.is_running()
            assert android_worker.reload_certificate(cert1, key1) is False

            http_base = f"http://127.0.0.1:{port}"
            with urlopen(f"{http_base}/health", timeout=5) as res:
                assert res.status == 200
                assert json.loads(res.read().decode("utf-8"))["status"] == "ok"

            with urlopen(f"{http_base}/", timeout=5) as res:
                assert res.status == 200
                assert res.read() == expected_html2
                assert res.headers.get("X-Tesla-Worker-Proxy") == "frontend"

            assert android_worker.set_public_url("https://demo.trycloudflare.com") == "https://demo.trycloudflare.com"
            android_worker.stop_worker()
            assert not android_worker.is_running()
        finally:
            mock_srv2.shutdown()
            mock_srv2.server_close()

        # 13. Android YouTube 403 resilience: IP family extraction, DNS IPv4-first, 2AMB clients,
        #     strict full+tail probe, and transparent chunked-Range fallback when un-ranged GET returns 403!
        assert android_worker._extract_url_ip_family("https://rr1.googlevideo.com/videoplayback?ip=85.240.1.2&c=ANDROID") == socket.AF_INET
        assert android_worker._extract_url_ip_family("https://rr1.googlevideo.com/videoplayback?ip=2001%3A8a0%3A%3A1&c=VISIONOS") == socket.AF_INET6
        assert android_worker._extract_url_ip_family("https://rr1.googlevideo.com/videoplayback?c=VISIONOS") is None

        client_keys = [c["key"] for c in android_worker._server_mod.INNERTUBE_CLIENTS]
        assert "android_2amb" in client_keys and "ios_2amb" in client_keys, client_keys

        # Mock upstream media server that rejects un-ranged GET with 403 (simulating googlevideo.com),
        # serves Range requests cleanly, and enforces a cutoff on `/cutoff` after byte 65536!
        media_payload = bytes((i * 31) % 256 for i in range(300_000))
        media_calls = []

        class MockGoogleVideoHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                rng = self.headers.get("Range")
                ua = self.headers.get("User-Agent") or ""
                media_calls.append((self.path.split("?", 1)[0], rng, ua))
                if not rng:
                    self.send_response(403)
                    self.send_header("Content-Length", "9")
                    self.end_headers()
                    self.wfile.write(b"Forbidden")
                    return
                parsed_r = android_worker._parse_client_range(rng)
                assert parsed_r is not None
                start, end = parsed_r
                if end is None or end >= len(media_payload):
                    end = len(media_payload) - 1
                if self.path.startswith("/cutoff") and end > 100_000:
                    self.send_response(403)
                    self.send_header("Content-Length", "9")
                    self.end_headers()
                    self.wfile.write(b"Forbidden")
                    return
                slice_bytes = media_payload[start : end + 1]
                self.send_response(206)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Range", f"bytes {start}-{end}/{len(media_payload)}")
                self.send_header("Content-Length", str(len(slice_bytes)))
                self.end_headers()
                self.wfile.write(slice_bytes)

            def log_message(self, format, *args):  # noqa: A002
                pass

        media_port = find_free_port()
        media_srv = HTTPServer(("127.0.0.1", media_port), MockGoogleVideoHandler)
        threading.Thread(target=media_srv.serve_forever, daemon=True).start()

        orig_allowed = android_worker._server_mod.is_allowed_upstream_url
        orig_chunk_window = android_worker.PROXY_RANGE_CHUNK_BYTES
        try:
            android_worker._server_mod.is_allowed_upstream_url = lambda u: u.startswith(f"http://127.0.0.1:{media_port}/")
            android_worker.PROXY_RANGE_CHUNK_BYTES = 100_000  # force 3 stitched chunks for 300 KB payload

            range_only_url = f"http://127.0.0.1:{media_port}/rangeonly?c=VISIONOS&itag=134&ip=127.0.0.1&clen={len(media_payload)}"
            cutoff_url = f"http://127.0.0.1:{media_port}/cutoff?c=VISIONOS&itag=134&ip=127.0.0.1&clen={len(media_payload)}"

            # Cutoff stream (passes bytes=0-65535 but 403s near tail) MUST be rejected by probe!
            ok_cut, st_cut = android_worker._server_mod.probe_stream_url(cutoff_url, user_agent="Custom-UA/1.0")
            assert not ok_cut and st_cut == 403, (ok_cut, st_cut)

            # Range-only stream (403 on full GET, 206 on start + tail) MUST be accepted as chunked_range!
            ok_rng, st_rng = android_worker._server_mod.probe_stream_url(range_only_url, user_agent="Custom-UA/1.0")
            assert ok_rng and st_rng == 206, (ok_rng, st_rng)
            meta = android_worker._get_url_meta(range_only_url)
            assert meta["mode"] == "chunked_range" and meta["ua"] == "Custom-UA/1.0"

            # Start worker and verify GET /proxy (un-ranged!) returns full 200 OK stitched byte-for-byte!
            android_worker.start_worker(
                host="127.0.0.1",
                port=port,
                token=token2,
                public_url=f"https://cell.example.com:{port}",
                cert_file=cert2,
                key_file=key2,
                access_log=True,
                log_callback=logs,
                frontend_url="",
            )
            time.sleep(0.2)
            signed_proxy = android_worker._server_mod.sign_proxy_url(base, range_only_url)
            with urlopen(signed_proxy, context=client_ssl, timeout=10) as res:
                assert res.status == 200, res.status
                assert int(res.headers.get("Content-Length") or "0") == len(media_payload)
                got = res.read()
                assert got == media_payload, f"Stitched length mismatch: {len(got)} vs {len(media_payload)}"

            # Verify partial client Range request (seek) returns 206 with exact slice + Content-Range!
            seek_req = Request(signed_proxy, headers={"Range": "bytes=150000-"})
            with urlopen(seek_req, context=client_ssl, timeout=10) as res:
                assert res.status == 206, res.status
                assert res.headers.get("Content-Range") == f"bytes 150000-{len(media_payload) - 1}/{len(media_payload)}"
                assert res.read() == media_payload[150000:]

            # Verify on-the-fly 403 fallback even for an un-probed URL!
            unprobed_url = f"http://127.0.0.1:{media_port}/rangeonly?c=ANDROID&itag=18&ip=127.0.0.1&fresh=1"
            signed_unprobed = android_worker._server_mod.sign_proxy_url(base, unprobed_url)
            with urlopen(signed_unprobed, context=client_ssl, timeout=10) as res:
                assert res.status == 200, res.status
                assert res.read() == media_payload

            android_worker.stop_worker()
        finally:
            android_worker._server_mod.is_allowed_upstream_url = orig_allowed
            android_worker.PROXY_RANGE_CHUNK_BYTES = orig_chunk_window
            media_srv.shutdown()
            media_srv.server_close()

        # 14. Art Track / DRM / OTF / damaged format filtering, ISO BMFF DRM box probe rejection,
        #     per-client 403 fast-fail, and durationSec/isMuxed stream payload metadata.
        srv_mod = android_worker._server_mod
        keys = [c["key"] for c in srv_mod.INNERTUBE_CLIENTS]
        assert len(keys) == len(set(keys)), f"Duplicate client keys: {keys}"
        for expected_key in ("visionos", "ios_producer", "android_2amb", "ios_2amb", "android_vr", "tv_samsung"):
            assert expected_key in keys, f"Missing client {expected_key} in {keys}"
        assert keys.index("android_2amb") < keys.index("tv_samsung"), keys
        tv_cfg = [c for c in srv_mod.INNERTUBE_CLIENTS if c["key"] == "tv_samsung"][0]
        assert tv_cfg["client_fields"]["osVersion"] == "2.4.0", tv_cfg
        assert tv_cfg["client_fields"]["deviceModel"] == "UKS9800", tv_cfg

        # Format filters: DRM, OTF, live-segmented VOD, damaged/truncated duration
        assert srv_mod.is_drm_format({"drmFamilies": ["WIDEVINE"], "url": "https://x.googlevideo.com/v"})
        assert srv_mod.is_drm_format({"hasDrm": True, "url": "https://x.googlevideo.com/v"})
        assert srv_mod.is_drm_format({"mimeType": 'video/mp4; codecs="encv"', "url": "https://x.googlevideo.com/v"})
        assert not srv_mod.is_drm_format({"mimeType": 'video/mp4; codecs="avc1.4D4015"', "url": "https://x.googlevideo.com/v"})

        assert srv_mod.is_unplayable_format({"type": "FORMAT_STREAM_TYPE_OTF", "url": "https://x.googlevideo.com/v"})
        assert srv_mod.is_unplayable_format({"targetDurationSec": 5, "url": "https://x.googlevideo.com/v"}, is_live=False)
        assert not srv_mod.is_unplayable_format({"targetDurationSec": 5, "url": "https://x.googlevideo.com/v"}, is_live=True)
        assert srv_mod.is_damaged_format({"approxDurationMs": "120000"}, video_duration_sec=360)
        assert not srv_mod.is_damaged_format({"approxDurationMs": "359000"}, video_duration_sec=360)

        h264_ranked, fb_ranked = srv_mod.rank_video_candidates(
            formats=[
                {"itag": 18, "url": "https://rr1.googlevideo.com/drm18", "mimeType": 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', "drmFamilies": ["FAIRPLAY"]},
                {"itag": 18, "url": "https://rr1.googlevideo.com/otf18", "mimeType": 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', "type": "FORMAT_STREAM_TYPE_OTF"},
            ],
            adaptive=[
                {"itag": 134, "url": "https://rr1.googlevideo.com/dmg134", "mimeType": 'video/mp4; codecs="avc1.4D4015"', "height": 360, "approxDurationMs": "45000"},
                {"itag": 135, "url": "https://rr1.googlevideo.com/ok135", "mimeType": 'video/mp4; codecs="avc1.4D4016"', "height": 480, "approxDurationMs": "360000"},
                {"itag": 396, "url": "https://rr1.googlevideo.com/av1", "mimeType": 'video/mp4; codecs="av01.0.04M.08"', "height": 360, "approxDurationMs": "360000"},
            ],
            video_duration_sec=360,
            is_live=False,
        )
        assert [f["url"] for f in h264_ranked] == [
            "https://rr1.googlevideo.com/ok135",
            "https://rr1.googlevideo.com/dmg134",
        ], [f["url"] for f in h264_ranked]
        assert len(fb_ranked) == 1 and fb_ranked[0]["itag"] == 396

        aud_ranked = srv_mod.rank_audio_candidates(
            [
                {"itag": 140, "url": "https://rr1.googlevideo.com/drm140", "mimeType": 'audio/mp4; codecs="mp4a.40.2"', "hasDrm": True},
                {"itag": 140, "url": "https://rr1.googlevideo.com/dmg140", "mimeType": 'audio/mp4; codecs="mp4a.40.2"', "approxDurationMs": "30000"},
                {"itag": 140, "url": "https://rr1.googlevideo.com/ok140", "mimeType": 'audio/mp4; codecs="mp4a.40.2"', "approxDurationMs": "360000"},
            ],
            video_duration_sec=360,
            is_live=False,
        )
        assert [f["url"] for f in aud_ranked] == [
            "https://rr1.googlevideo.com/ok140",
            "https://rr1.googlevideo.com/dmg140",
        ], [f["url"] for f in aud_ranked]

        # ISO BMFF DRM box header inspection & HTML/JSON rejection
        def _box(fourcc, body):
            return (len(body) + 8).to_bytes(4, "big") + fourcc + body

        clean_mp4_head = _box(b"ftyp", b"isom\x00\x00\x02\x00isom") + _box(
            b"moov",
            _box(b"trak", _box(b"mdia", _box(b"minf", _box(b"stbl", _box(b"stsd", b"\x00" * 8 + _box(b"avc1", b"\x00" * 78))))))
        )
        drm_encv_head = _box(b"ftyp", b"isom\x00\x00\x02\x00isom") + _box(
            b"moov",
            _box(b"trak", _box(b"mdia", _box(b"minf", _box(b"stbl", _box(b"stsd", b"\x00" * 8 + _box(b"encv", b"\x00" * 78 + _box(b"sinf", b"\x00" * 8)))))))
        )
        drm_pssh_head = _box(b"ftyp", b"dash\x00\x00\x00\x00dash") + _box(b"moov", _box(b"pssh", b"\x00" * 20))

        assert srv_mod._is_valid_probe_payload(clean_mp4_head) is True
        assert srv_mod._is_valid_probe_payload(drm_encv_head) is False
        assert srv_mod._is_valid_probe_payload(drm_pssh_head) is False
        assert srv_mod._is_valid_probe_payload(b"<!DOCTYPE html><html>Error</html>") is False
        assert srv_mod._is_valid_probe_payload(b'{"error":"forbidden"}') is False
        assert srv_mod._is_valid_probe_payload(b"") is False

        # Verify probe_stream_url rejects DRM MP4 init headers with 415 on first GET (no Range fallback!)
        drm_hits = []

        class MockDrmHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                drm_hits.append(self.headers.get("Range"))
                body = drm_encv_head if self.path.startswith("/drm") else clean_mp4_head
                self.send_response(200)
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):  # noqa: A002
                pass

        drm_port = find_free_port()
        drm_srv = HTTPServer(("127.0.0.1", drm_port), MockDrmHandler)
        threading.Thread(target=drm_srv.serve_forever, daemon=True).start()
        orig_allowed2 = srv_mod.is_allowed_upstream_url
        try:
            srv_mod.is_allowed_upstream_url = lambda u: u.startswith(f"http://127.0.0.1:{drm_port}/")
            ok_drm, st_drm = srv_mod.probe_stream_url(f"http://127.0.0.1:{drm_port}/drm?ip=127.0.0.1")
            assert not ok_drm and st_drm == 415, (ok_drm, st_drm)
            assert len(drm_hits) == 1 and drm_hits[0] is None, f"DRM reject must skip Range retry: {drm_hits}"

            ok_clean, st_clean = srv_mod.probe_stream_url(f"http://127.0.0.1:{drm_port}/ok?ip=127.0.0.1")
            assert ok_clean and st_clean == 200, (ok_clean, st_clean)
        finally:
            srv_mod.is_allowed_upstream_url = orig_allowed2
            drm_srv.shutdown()
            drm_srv.server_close()

        # Verify per-client 403 fast-fail (max 2 video probes per 403'ing client) + durationSec/isMuxed metadata
        probe_calls = []
        orig_call_player = srv_mod.call_innertube_player
        orig_probe_url = srv_mod.probe_stream_url
        orig_sts = srv_mod.fetch_signature_timestamp
        try:
            def fake_call_player(client_cfg, video_id, visitor_data="", signature_timestamp=None):
                k = client_cfg["key"]
                if k == "visionos":
                    return {
                        "playabilityStatus": {"status": "OK"},
                        "videoDetails": {"title": "WE ARE EMPIRE", "lengthSeconds": "360"},
                        "streamingData": {
                            "adaptiveFormats": [
                                {"itag": 134, "url": "https://rr1.googlevideo.com/v_403_1", "mimeType": 'video/mp4; codecs="avc1.4D4015"', "height": 360},
                                {"itag": 135, "url": "https://rr1.googlevideo.com/v_403_2", "mimeType": 'video/mp4; codecs="avc1.4D4016"', "height": 480},
                                {"itag": 136, "url": "https://rr1.googlevideo.com/v_403_3", "mimeType": 'video/mp4; codecs="avc1.64001F"', "height": 720},
                                {"itag": 396, "url": "https://rr1.googlevideo.com/av1_403", "mimeType": 'video/mp4; codecs="av01.0.04M.08"', "height": 360},
                                {"itag": 140, "url": "https://rr1.googlevideo.com/a_403", "mimeType": 'audio/mp4; codecs="mp4a.40.2"'},
                            ]
                        },
                    }
                if k == "ios_producer":
                    return {"playabilityStatus": {"status": "UNPLAYABLE", "reason": "Blocked"}}
                if k == "android_2amb":
                    return {
                        "playabilityStatus": {"status": "OK"},
                        "videoDetails": {"title": "WE ARE EMPIRE", "lengthSeconds": "360"},
                        "streamingData": {
                            "formats": [
                                {"itag": 18, "url": "https://rr1.googlevideo.com/ok_itag18", "mimeType": 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', "width": 480, "height": 480},
                            ],
                            "adaptiveFormats": [
                                {"itag": 140, "url": "https://rr1.googlevideo.com/ok_a140", "mimeType": 'audio/mp4; codecs="mp4a.40.2"'},
                            ],
                        },
                    }
                return {"playabilityStatus": {"status": "ERROR"}}

            def fake_probe(url, user_agent=None, timeout=6):
                probe_calls.append(url)
                if "ok_" in url:
                    return True, 200
                return False, 403

            srv_mod.call_innertube_player = fake_call_player
            srv_mod.probe_stream_url = fake_probe
            srv_mod.fetch_signature_timestamp = lambda vid: 20802001

            resolved = srv_mod._resolve_stream_with_clients("lgctWTHHpCc", "lgctWTHHpCc", "https://worker.local", "vd-init")
            assert resolved["source"] == "innertube-android_2amb", resolved
            assert resolved["isMuxed"] is True, resolved
            assert resolved["durationSec"] == 360, resolved
            assert resolved["rawMp4Url"] == "https://rr1.googlevideo.com/ok_itag18"
            visionos_probes = [u for u in probe_calls if "403" in u]
            assert len(visionos_probes) == 2, f"Expected fast-fail after 2 403s, got {visionos_probes}"
        finally:
            srv_mod.call_innertube_player = orig_call_player
            srv_mod.probe_stream_url = orig_probe_url
            srv_mod.fetch_signature_timestamp = orig_sts

    print("android_worker.py + server.py HTTPS/Tunnel/Reverse-Proxy/PNA/403-Resilience/DRM/FastFail/hot-reload/restart: ALL TESTS PASSED!")


if __name__ == "__main__":
    main()
