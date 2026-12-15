#!/usr/bin/env python3
"""
Testa o wrapper Chaquopy (`android_worker.py`) importando diretamente o
`worker/server.py` original (sem modificar uma linha dele):
  - TLS 1.2+ funcionando
  - GET /health -> 200
  - OPTIONS com Access-Control-Allow-Private-Network: true (PNA do Chromium/Tesla)
  - Auth Bearer obrigatória (401 sem token)
  - Proteção SSRF em /iptv/proxy (403)
  - Hot-reload do certificado TLS (reload_certificate)
  - Restart com novo WORKER_TOKEN no mesmo processo Python
"""

import json
import os
import socket
import ssl
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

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


def main():
    client_ssl = ssl.create_default_context()
    client_ssl.check_hostname = False
    client_ssl.verify_mode = ssl.CERT_NONE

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
        )
        time.sleep(0.2)
        assert android_worker.is_running(), "Worker deveria estar ativo"

        base = f"https://127.0.0.1:{port}"

        # 1. GET /health
        with urlopen(f"{base}/health", context=client_ssl, timeout=5) as res:
            assert res.status == 200
            data = json.loads(res.read().decode("utf-8"))
            assert data["status"] == "ok"

        # 2. OPTIONS (Private Network Access + CORS)
        opt_req = Request(
            f"{base}/info?id=test",
            method="OPTIONS",
            headers={"Access-Control-Request-Private-Network": "true"},
        )
        with urlopen(opt_req, context=client_ssl, timeout=5) as res:
            assert res.status == 204
            assert res.headers.get("Access-Control-Allow-Origin") == "*"
            assert res.headers.get("Access-Control-Allow-Private-Network") == "true"

        # 3. Sem token -> 401
        try:
            urlopen(f"{base}/info?id=test", context=client_ssl, timeout=5)
            raise AssertionError("Esperado 401 sem token")
        except HTTPError as err:
            assert err.code == 401

        # 4. SSRF bloqueado no /iptv/proxy com token valido -> 403
        ssrf_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token1}"},
        )
        try:
            urlopen(ssrf_req, context=client_ssl, timeout=5)
            raise AssertionError("Esperado 403 SSRF")
        except HTTPError as err:
            assert err.code == 403

        # 5. Hot-reload de certificado TLS
        assert android_worker.reload_certificate(cert2, key2) is True
        with socket.create_connection(("127.0.0.1", port), timeout=5) as raw:
            with client_ssl.wrap_socket(raw, server_hostname="cert-two.local") as s:
                der = s.getpeercert(binary_form=True)
                assert der and len(der) > 100

        # 6. Verifica que logs nao vazaram o token
        joined = "\n".join(logs.lines)
        assert token1 not in joined, "Token nao pode aparecer nos logs!"
        assert "GET /health -> 200" in joined

        # 7. Stop e Restart com token novo no mesmo interpretador Python (comportamento Chaquopy)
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
        )
        time.sleep(0.2)

        # Token antigo agora deve dar 401
        old_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token1}"},
        )
        try:
            urlopen(old_req, context=client_ssl, timeout=5)
            raise AssertionError("Token antigo deveria retornar 401 apos restart")
        except HTTPError as err:
            assert err.code == 401

        # Token novo autentica e bate no SSRF 403
        new_req = Request(
            f"{base}/iptv/proxy?url=http%3A%2F%2F127.0.0.1%2Fx",
            headers={"Authorization": f"Bearer {token2}"},
        )
        try:
            urlopen(new_req, context=client_ssl, timeout=5)
            raise AssertionError("Esperado 403 SSRF com novo token")
        except HTTPError as err:
            assert err.code == 403

        android_worker.stop_worker()
        assert not android_worker.is_running()

    print("android_worker.py + server.py HTTPS/PNA/hot-reload/restart: ALL TESTS PASSED!")


if __name__ == "__main__":
    main()
