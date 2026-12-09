# syntax=docker/dockerfile:1
#
# Tesla Player - Stream Worker (container image)
#
# Imagem minimalista (~75 MB descompactada, ~30 MB no registry) baseada em python:alpine, sem dependencias pip.
# Reutiliza o MESMO server.py do Asuswrt-Merlin atraves do wrapper
# container/entrypoint.py.
#
# Build (contexto = pasta worker/):
#   docker build -t tesla-player-worker ./worker
#
# Run:
#   docker run -d -p 8787:8787 -e WORKER_TOKEN=... tesla-player-worker

ARG PYTHON_VERSION=3.12
FROM python:${PYTHON_VERSION}-alpine

LABEL org.opencontainers.image.title="tesla-player-worker" \
      org.opencontainers.image.description="Zero-dependency Python stream gateway (YouTube + IPTV proxy) for Tesla Player" \
      org.opencontainers.image.source="https://github.com/jvitor83/tesla-player"

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8787

# ca-certificates: HTTPS para YouTube / provedores IPTV.
# Usuario sem privilegios (UID fixo para facilitar securityContext em Kubernetes).
RUN apk add --no-cache ca-certificates \
 && addgroup -S -g 10001 worker \
 && adduser -S -D -H -u 10001 -G worker -s /sbin/nologin worker

WORKDIR /app

# Arquivos pertencem ao root e sao somente leitura para o usuario do worker.
COPY server.py container/entrypoint.py ./
RUN python -m py_compile server.py entrypoint.py && chmod 0444 server.py entrypoint.py

USER 10001:10001

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["python", "/app/entrypoint.py", "healthcheck"]

ENTRYPOINT ["python", "/app/entrypoint.py"]
