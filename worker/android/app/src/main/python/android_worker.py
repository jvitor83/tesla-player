"""
Android / Chaquopy wrapper for the Tesla Player stream worker.

`server.py` (copied from `worker/server.py` at build time) remains untouched so
Asuswrt-Merlin / Entware and Docker stay the exact same codebase. This wrapper:

- Wraps `server.ReusableThreadingHTTPServer` in TLS (HTTPS) using the valid
  Let's Encrypt (or imported) certificate stored in the app's private directory.
- Performs the TLS handshake inside each client worker thread so a stalled TCP
  connection cannot block `accept()`.
- Supports hot-reloading the TLS certificate (`reload_certificate`) without
  restarting the server.
- Injects `Access-Control-Allow-Private-Network: true` on CORS preflight
  (`OPTIONS`) so Chromium / Tesla browser allows `https://jvitor83.github.io`
  to talk to the local Hotspot IP (`192.168.x.x`) over valid HTTPS.
- Forces `get_origin()` to the configured `https://<domain>:<port>` so signed
  `/proxy` URLs always point back to the phone over HTTPS.
- Updates `server.WORKER_TOKEN`, `HOST`, `PORT` and `PROXY_TTL_SECONDS` on
  every start (in Android the Python interpreter stays alive across restarts).
- Streams sanitized logs (never logging query strings/tokens) back to Kotlin.
"""

import os
import ssl
import sys
import threading

_lock = threading.RLock()
_httpd = None
_thread = None
_log_callback = None
_server_mod = None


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
        raise FileNotFoundError(f"Certificado nao encontrado: {cert_file}")
    if not key_file or not os.path.isfile(key_file):
        raise FileNotFoundError(f"Chave privada nao encontrada: {key_file}")

    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    # Desabilita compressao TLS (CRIME) e prioriza cifras modernas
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
        # O processo Python do Chaquopy persiste entre Parar/Iniciar no Android.
        _server_mod.HOST = host
        _server_mod.PORT = int(port)
        _server_mod.WORKER_TOKEN = token
        _server_mod.PROXY_TTL_SECONDS = int(proxy_ttl)

    return _server_mod


def _make_server_classes(server_mod, public_url, access_log):
    class AndroidWorkerHandler(server_mod.TeslaWorkerHandler):
        def get_origin(self):
            if public_url:
                return public_url
            return super().get_origin()

        def do_OPTIONS(self):
            self.send_response(204)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
            self.send_header(
                "Access-Control-Allow-Headers",
                "Range, Content-Type, Authorization, X-IPTV-User-Agent, X-IPTV-Referer, X-IPTV-Accept-Gzip",
            )
            # Necessario para Private Network Access (PNA) do Chromium/Tesla:
            # pagina HTTPS publica (GitHub Pages) -> HTTPS em IP privado do Hotspot.
            self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Access-Control-Max-Age", "86400")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def end_headers(self):
            # Se o navegador incluir o cabecalho PNA em GET/HEAD, devolve permissao.
            if (self.headers.get("Access-Control-Request-Private-Network") or "").lower() == "true":
                if self.command != "OPTIONS":
                    self.send_header("Access-Control-Allow-Private-Network", "true")
            super().end_headers()

        def log_message(self, format, *args):  # noqa: A002
            status = str(args[1]) if len(args) > 1 else "-"
            is_error = status.isdigit() and int(status) >= 400
            if access_log or is_error:
                # Nunca registra a query string (pode conter ?token= ou assinaturas).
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
            # Handshake TLS por thread: evita que uma conexao TCP travada
            # bloqueie o accept() para os demais clientes/streams.
            with self._tls_lock:
                ctx = self._tls_ctx
            try:
                request.settimeout(15.0)
                tls_conn = ctx.wrap_socket(request, server_side=True)
                tls_conn.settimeout(None)
            except ssl.SSLError as err:
                _emit(f"TLS handshake falhou ({client_address[0]}): {err.reason or err}")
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
    cert_file,
    key_file,
    proxy_ttl=21600,
    access_log=True,
    log_callback=None,
):
    """Starts the HTTPS worker in a background daemon thread."""
    global _httpd, _thread, _log_callback

    with _lock:
        if _httpd is not None:
            stop_worker()

        _log_callback = log_callback

        token = (token or "").strip()
        if len(token) < 16:
            raise ValueError("WORKER_TOKEN deve ter pelo menos 16 caracteres.")

        port = int(port)
        if not (1024 <= port <= 65535):
            raise ValueError("No Android sem root a porta deve estar entre 1024 e 65535.")

        public_url = (public_url or "").strip().rstrip("/")
        if not public_url.startswith("https://"):
            raise ValueError(f"public_url deve comecar com https:// (recebido: {public_url!r})")

        tls_ctx = _build_tls_context(cert_file, key_file)
        server_mod = _load_server_module(host, port, token, int(proxy_ttl))
        handler_cls, server_cls = _make_server_classes(server_mod, public_url, bool(access_log))

        httpd = server_cls((host, port), handler_cls, tls_ctx)
        _httpd = httpd

        def _serve():
            try:
                _emit(f"Worker HTTPS ativo em https://{host}:{port} (origem: {public_url})")
                httpd.serve_forever(poll_interval=0.5)
            except Exception as err:
                _emit(f"Erro no loop do servidor: {err}")
            finally:
                try:
                    httpd.server_close()
                except Exception:
                    pass
                _emit("Worker HTTPS encerrado.")

        t = threading.Thread(target=_serve, name="tesla-worker-https", daemon=True)
        _thread = t
        t.start()
        return public_url


def reload_certificate(cert_file, key_file):
    """Hot-reloads the TLS certificate without dropping active streams."""
    with _lock:
        if _httpd is None:
            return False
        new_ctx = _build_tls_context(cert_file, key_file)
        _httpd.swap_tls_context(new_ctx)
        _emit("Certificado TLS recarregado a quente com sucesso.")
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
