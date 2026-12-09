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
- Optional access log to stdout (`WORKER_ACCESS_LOG=1`).
- Graceful shutdown on SIGTERM/SIGINT (PID 1 ignores SIGTERM by default).
- `healthcheck` sub-command for Docker HEALTHCHECK (no curl/wget needed).

Usage:
    python entrypoint.py              # start the worker
    python entrypoint.py healthcheck  # exit 0 if /health answers 200
"""

import os
import signal
import sys
import threading

DEFAULT_PORT = 8787
DEFAULT_TOKEN_FILE = "/run/secrets/worker_token"
MIN_TOKEN_LENGTH = 16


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
    from urllib.request import urlopen

    port = resolve_port()
    try:
        with urlopen(f"http://127.0.0.1:{port}/health", timeout=4) as res:
            sys.exit(0 if res.status == 200 else 1)
    except Exception as err:  # noqa: BLE001 - any failure means unhealthy
        print(f"unhealthy: {err}", file=sys.stderr)
        sys.exit(1)


def main():
    host = (os.environ.get("WORKER_HOST") or "").strip() or "0.0.0.0"
    port = resolve_port()
    token, token_source = resolve_token()
    public_url = (os.environ.get("PUBLIC_URL") or "").strip().rstrip("/")
    access_log = (os.environ.get("WORKER_ACCESS_LOG") or "").strip().lower() in ("1", "true", "yes", "on")

    if public_url and not public_url.startswith(("http://", "https://")):
        log(f"ERRO: PUBLIC_URL deve comecar com https:// (recebido: {public_url!r})")
        sys.exit(1)

    # server.py reads its configuration from the environment at import time,
    # so everything must be set BEFORE importing it.
    os.environ["HOST"] = host
    os.environ["PORT"] = str(port)
    os.environ["WORKER_TOKEN"] = token

    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import server  # noqa: E402  (the unchanged Asuswrt-Merlin worker)

    class ContainerWorkerHandler(server.TeslaWorkerHandler):
        def get_origin(self):
            if public_url:
                return public_url
            return super().get_origin()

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
    if public_url:
        log(f"PUBLIC_URL fixada: {public_url}")
        log(
            "Link de configuracao do Tesla: "
            f"https://jvitor83.github.io/tesla-player/#worker={public_url}&token=<SEU_TOKEN>"
        )

    try:
        httpd.serve_forever()
    finally:
        httpd.server_close()
        log("Worker encerrado.")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "healthcheck":
        run_healthcheck()
    main()
