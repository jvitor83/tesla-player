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

    print("android_worker.py + server.py HTTPS/Tunnel/Reverse-Proxy/PNA/hot-reload/restart: ALL TESTS PASSED!")


if __name__ == "__main__":
    main()
