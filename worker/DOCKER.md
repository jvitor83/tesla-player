# Tesla Player Worker em Container (Docker)

Este guia cobre **somente o worker** (`worker/server.py`), o gateway de stream (YouTube + proxy IPTV).
Ele **não** tem relação com o `remote-browser/`.

O cenário do roteador **Asuswrt-Merlin + Entware** continua igual: `server.py` e `S99tesla-worker` não foram alterados.
A versão em container é só um **wrapper** ([`container/entrypoint.py`](./container/entrypoint.py)) que importa o mesmo `server.py` e adapta o ambiente:

| | Roteador (Asuswrt-Merlin) | Container |
|---|---|---|
| Código | `server.py` | **o mesmo** `server.py` + wrapper `container/entrypoint.py` |
| Bind | `127.0.0.1:8787` | `0.0.0.0:$PORT` (porta injetada pela plataforma, padrão `8787`) |
| Token | `/opt/etc/tesla-worker/.token` | `WORKER_TOKEN` (env/secret) ou arquivo `/run/secrets/worker_token` |
| Serviço | `/opt/etc/init.d/S99tesla-worker` | Docker / Compose / PaaS (com `HEALTHCHECK` e desligamento limpo via SIGTERM) |
| HTTPS | Tailscale Funnel (`*.ts.net`) | TLS da plataforma, Caddy, Cloudflare Tunnel ou Tailscale Funnel |

```mermaid
flowchart LR
  Tesla["Navegador do Tesla (jvitor83.github.io/tesla-player)"] -->|"HTTPS + Bearer token"| Edge["HTTPS: plataforma / Caddy / Cloudflare Tunnel / Tailscale Funnel"]
  Edge -->|"HTTP :8787"| Worker["Container tesla-player-worker (entrypoint.py + server.py)"]
  Worker --> YT["YouTube (googlevideo.com)"]
  Worker --> IPTV["Provedores IPTV públicos"]
```

---

## Sumário

1. [Antes de começar (leia isto!)](#1-antes-de-começar-leia-isto)
2. [Arquivos](#2-arquivos)
3. [Gerar o token](#3-gerar-o-token)
4. [Rodar localmente / em qualquer host com Docker](#4-rodar-localmente--em-qualquer-host-com-docker)
5. [Expor com HTTPS usando Docker Compose](#5-expor-com-https-usando-docker-compose)
   - [A. VPS com domínio (Caddy + Let's Encrypt)](#a-vps-com-domínio-caddy--lets-encrypt)
   - [B. Servidor em casa / NAS (Cloudflare Tunnel)](#b-servidor-em-casa--nas-cloudflare-tunnel)
   - [C. Servidor em casa / NAS (Tailscale Funnel, igual ao roteador)](#c-servidor-em-casa--nas-tailscale-funnel-igual-ao-roteador)
6. [Plataformas de container (PaaS)](#6-plataformas-de-container-paas)
   - [Render](#render) · [Railway](#railway) · [Fly.io](#flyio) · [Google Cloud Run](#google-cloud-run) · [Koyeb](#koyeb) · [Portainer / Synology / Unraid / CasaOS](#portainer--synology--unraid--casaos)
7. [Imagem pronta no GitHub Container Registry (GHCR)](#7-imagem-pronta-no-github-container-registry-ghcr)
8. [Configurar o Tesla Player](#8-configurar-o-tesla-player)
9. [Verificar se está tudo funcionando](#9-verificar-se-está-tudo-funcionando)
10. [Variáveis de ambiente](#10-variáveis-de-ambiente)
11. [Segurança](#11-segurança)
12. [Atualizar](#12-atualizar)
13. [Solução de problemas](#13-solução-de-problemas)

---

## 1. Antes de começar (leia isto!)

> **IP residencial x IP de datacenter**
>
> No roteador, o worker sai para a internet com o **IP residencial** da sua casa. Em plataformas de nuvem (Render, Railway, Fly.io, Cloud Run, Koyeb, VPS...) o IP é de **datacenter**, e:
>
> - O **YouTube** frequentemente bloqueia IPs de datacenter com *"Sign in to confirm you're not a bot"*. O worker responde `403` com `"code": "YOUTUBE_BOT_CHECK"` em `/info`.
> - Muitos **provedores IPTV** bloqueiam IPs de datacenter, restringem por país ou limitam conexões por IP.
>
> **Recomendação:** para o YouTube funcionar de forma confiável, prefira rodar o container **em casa** (mini PC, Raspberry Pi, NAS) e expor via [Cloudflare Tunnel](#b-servidor-em-casa--nas-cloudflare-tunnel) ou [Tailscale Funnel](#c-servidor-em-casa--nas-tailscale-funnel-igual-ao-roteador). Se usar nuvem, faça o [teste do `/info`](#9-verificar-se-está-tudo-funcionando) logo depois do deploy.

Outros requisitos:

- **HTTPS é obrigatório.** O Tesla Player é servido via HTTPS (GitHub Pages), então o navegador bloqueia chamadas para um worker `http://` (*mixed content*). Todas as opções abaixo entregam HTTPS.
- O worker é **stateless** (sem banco, sem volume) e não usa dependências pip. Consome ~20–40 MB de RAM e faz streaming em blocos de 32–64 KB, sem guardar vídeo em memória.
- Imagem multi-arquitetura (`amd64` e `arm64`): roda em VPS x86, Raspberry Pi 4/5, NAS ARM e Apple Silicon.

## 2. Arquivos

```
worker/
├── server.py                     # worker original (roteador) - NÃO alterado
├── S99tesla-worker               # init script Entware - NÃO alterado
├── Dockerfile                    # imagem python:alpine, usuário não-root, HEALTHCHECK
├── .dockerignore                 # só server.py + entrypoint.py entram na imagem
├── docker-compose.yml            # worker + profiles opcionais "https" (Caddy) e "tunnel" (Cloudflare)
├── docker-compose.tailscale.yml  # override opcional: Tailscale Funnel
├── .env.example                  # modelo de variáveis (copie para .env)
├── DOCKER.md                     # este guia
└── container/
    ├── entrypoint.py             # wrapper de container (importa server.py)
    ├── Caddyfile                 # HTTPS automático (profile "https")
    └── tailscale-serve.json      # config do Funnel (override Tailscale)

.github/workflows/worker-image.yml  # publica ghcr.io/jvitor83/tesla-player-worker (amd64 + arm64)
```

## 3. Gerar o token

O worker é *fail-closed*: **não sobe sem token** (mínimo 16 caracteres). Gere um aleatório:

```sh
python3 -c 'import secrets; print(secrets.token_urlsafe(32))'
# ou
openssl rand -base64 32 | tr '+/' '-_' | tr -d '='
# ou, só com Docker:
docker run --rm python:3.12-alpine python -c 'import secrets; print(secrets.token_urlsafe(32))'
```

Guarde esse valor: ele vai na variável `WORKER_TOKEN` e no link de configuração do Tesla.
Você pode reaproveitar o mesmo token do roteador (`cat /opt/etc/tesla-worker/.token`) ou usar um diferente.

## 4. Rodar localmente / em qualquer host com Docker

### Com `docker run` (o mais simples)

```sh
# Usando a imagem pronta do GHCR (veja a seção 7)
docker run -d --name tesla-worker --restart unless-stopped \
  --read-only --cap-drop ALL --security-opt no-new-privileges \
  -p 127.0.0.1:8787:8787 \
  -e WORKER_TOKEN='COLE_SEU_TOKEN' \
  ghcr.io/jvitor83/tesla-player-worker:latest

# Ou buildando a partir do repositório
docker build -t tesla-player-worker ./worker
docker run -d --name tesla-worker -p 127.0.0.1:8787:8787 -e WORKER_TOKEN='COLE_SEU_TOKEN' tesla-player-worker
```

### Com Docker Compose

```sh
cd worker
cp .env.example .env
# edite .env e preencha WORKER_TOKEN=...
docker compose up -d --build
docker compose logs -f worker
curl http://127.0.0.1:8787/health
```

Por padrão a porta é publicada **só em `127.0.0.1`** do host. O acesso público passa por uma das opções HTTPS abaixo.
Se você já tem um proxy reverso no host (Traefik, Nginx Proxy Manager, etc.), use `WORKER_BIND=0.0.0.0` no `.env` ou conecte o proxy à rede do compose.

### Usando secret em arquivo em vez de variável

O wrapper também lê o token de `/run/secrets/worker_token` (ou do caminho em `WORKER_TOKEN_FILE`):

```sh
docker run -d -p 127.0.0.1:8787:8787 \
  -v /caminho/seguro/worker_token:/run/secrets/worker_token:ro \
  ghcr.io/jvitor83/tesla-player-worker:latest
```

O arquivo precisa ser legível pelo UID `10001` (usuário do container), ex.: `chmod 644` em um diretório protegido, ou `chown 10001 arquivo && chmod 400 arquivo`.

## 5. Expor com HTTPS usando Docker Compose

Todas as opções usam o mesmo `docker-compose.yml`. Escolha **uma**.

### A. VPS com domínio (Caddy + Let's Encrypt)

Para uma VPS (Hetzner, DigitalOcean, Oracle Cloud, Lightsail, Contabo...) com IP público.

1. Crie um registro DNS `A` (e `AAAA`, se tiver IPv6) apontando `worker.seudominio.com` para o IP da VPS.
2. Libere as portas **80** e **443** (TCP; e 443/UDP para HTTP/3) no firewall da VPS/provedor.
3. Instale o Docker: `curl -fsSL https://get.docker.com | sh`
4. Clone e configure:
   ```sh
   git clone https://github.com/jvitor83/tesla-player.git
   cd tesla-player/worker
   cp .env.example .env
   nano .env
   #   WORKER_TOKEN=<seu token>
   #   DOMAIN=worker.seudominio.com
   #   PUBLIC_URL=https://worker.seudominio.com
   ```
5. Suba:
   ```sh
   docker compose --profile https up -d --build
   docker compose logs -f caddy   # aguarde "certificate obtained successfully"
   ```
6. Teste: `curl https://worker.seudominio.com/health`

O Caddy renova o certificado sozinho e foi configurado com `flush_interval -1`, para streaming IPTV ao vivo sem buffer.

### B. Servidor em casa / NAS (Cloudflare Tunnel)

Não precisa abrir portas no roteador nem ter IP fixo. Requer um domínio gerenciado pela Cloudflare (plano gratuito).

1. Em <https://one.dash.cloudflare.com> → **Networks → Tunnels → Create a tunnel** → tipo **Cloudflared** → dê um nome (ex.: `tesla-worker`).
2. Na tela de instalação, copie **só o token** (o valor longo depois de `--token`).
3. Em **Public Hostname**, adicione:
   - Subdomain: `worker` · Domain: `seudominio.com`
   - Service Type: `HTTP` · URL: `worker:8787`
4. No `.env`:
   ```ini
   WORKER_TOKEN=<seu token do worker>
   CLOUDFLARE_TUNNEL_TOKEN=<token do tunel>
   PUBLIC_URL=https://worker.seudominio.com
   ```
5. Suba:
   ```sh
   docker compose --profile tunnel up -d --build
   docker compose logs -f cloudflared   # aguarde "Registered tunnel connection"
   ```

> Nota: os termos da Cloudflare restringem o uso da rede para servir grandes volumes de vídeo fora dos produtos de mídia dela. Para uso pessoal leve costuma funcionar, mas leia os termos. O Tailscale Funnel (opção C) é uma alternativa.

### C. Servidor em casa / NAS (Tailscale Funnel, igual ao roteador)

Mesma abordagem que você já usa no Asuswrt-Merlin, só que em qualquer máquina com Docker. URL final: `https://<TS_HOSTNAME>.<seu-tailnet>.ts.net`.

1. No admin do Tailscale (<https://login.tailscale.com/admin>):
   - **DNS** → habilite **MagicDNS** e **HTTPS Certificates**.
   - **Access controls** → confirme que o Funnel está permitido (a política padrão já inclui). Se não estiver, adicione:
     ```json
     "nodeAttrs": [{ "target": ["autogroup:member"], "attr": ["funnel"] }]
     ```
   - **Settings → Keys → Generate auth key** (não efêmera).
2. No `.env`:
   ```ini
   WORKER_TOKEN=<seu token do worker>
   TS_AUTHKEY=tskey-auth-...
   TS_HOSTNAME=tesla-worker
   PUBLIC_URL=https://tesla-worker.SEU-TAILNET.ts.net
   ```
   > Se o roteador já usa o hostname `tesla-worker`, escolha outro (ex.: `tesla-worker-docker`).
3. Suba combinando os dois arquivos:
   ```sh
   docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d --build
   docker compose -f docker-compose.yml -f docker-compose.tailscale.yml logs -f tailscale
   ```
4. Teste de fora do tailnet (ex.: 4G do celular): `https://tesla-worker.SEU-TAILNET.ts.net/health`.
   O primeiro acesso pode levar alguns segundos enquanto o certificado é emitido.

Nesse modo o worker compartilha a rede do container do Tailscale e **não** publica porta no host.

## 6. Plataformas de container (PaaS)

Em todas: o TLS (HTTPS) é da própria plataforma, o worker lê a porta de `$PORT` e o health check é `GET /health`.
Duas formas de deploy:

- **Pelo repositório Git** (build na plataforma): diretório raiz/contexto = `worker`, Dockerfile = `worker/Dockerfile`.
- **Pela imagem pronta**: `ghcr.io/jvitor83/tesla-player-worker:latest` (veja a [seção 7](#7-imagem-pronta-no-github-container-registry-ghcr)).

Depois do deploy, sempre defina `PUBLIC_URL` com a URL pública HTTPS gerada (opcional, mas evita problemas com proxies) e faça o [teste do `/info`](#9-verificar-se-está-tudo-funcionando).

### Render

1. <https://dashboard.render.com> → **New → Web Service**.
2. Escolha **Build and deploy from a Git repository** → selecione `jvitor83/tesla-player`.
   (Ou **Deploy an existing image** → `ghcr.io/jvitor83/tesla-player-worker:latest`.)
3. Configurações:
   - **Language / Runtime:** `Docker`
   - **Root Directory:** `worker`
   - **Dockerfile Path:** `./Dockerfile` · **Docker Build Context:** `.`
   - **Instance Type:** Free ou Starter
4. **Environment Variables:**
   - `WORKER_TOKEN` = seu token (ou clique em **Generate** para gerar um valor aleatório e depois copie)
5. **Advanced → Health Check Path:** `/health`
6. **Create Web Service**. URL: `https://<nome>.onrender.com`.
7. Volte em **Environment** e adicione `PUBLIC_URL=https://<nome>.onrender.com` (redeploy automático).

> No plano Free a instância "dorme" após ~15 min sem tráfego; a primeira requisição depois disso demora (cold start). O Render injeta `PORT` sozinho.

### Railway

1. <https://railway.com/new> → **Deploy from GitHub repo** → `jvitor83/tesla-player`.
2. No serviço criado → **Settings**:
   - **Source → Root Directory:** `/worker` (o Railway detecta o `Dockerfile`).
   - **Deploy → Healthcheck Path:** `/health`
   - (Opcional) **Watch Paths:** `/worker/**` para só redeployar quando o worker mudar.
3. **Variables:**
   - `WORKER_TOKEN` = seu token
   - `PORT` = `8787`
4. **Settings → Networking → Generate Domain** → porta `8787`.
5. Adicione `PUBLIC_URL=https://<seu-servico>.up.railway.app` nas Variables.

(Alternativa com imagem: **New → Docker Image** → `ghcr.io/jvitor83/tesla-player-worker:latest`.)

### Fly.io

Requer o CLI `flyctl` (<https://fly.io/docs/flyctl/install/>).

```sh
cd tesla-player/worker
fly auth login

# Cria o app e o fly.toml a partir do Dockerfile (sem deployar ainda)
fly launch --name tesla-worker-SEUNOME --region gru --internal-port 8787 --no-deploy
#   regiões: gru (São Paulo), mad (Madri), cdg (Paris), iad (Virgínia)... -> `fly platform regions`

fly secrets set WORKER_TOKEN='COLE_SEU_TOKEN' PUBLIC_URL='https://tesla-worker-SEUNOME.fly.dev'
fly deploy
fly scale count 1   # uma máquina basta
```

No `fly.toml` gerado, você pode adicionar o health check:

```toml
[[http_service.checks]]
  grace_period = "10s"
  interval = "30s"
  method = "GET"
  path = "/health"
  timeout = "5s"
```

Com a imagem pronta, sem build: `fly deploy --image ghcr.io/jvitor83/tesla-player-worker:latest`.

### Google Cloud Run

Requer `gcloud` autenticado e um projeto com billing.

```sh
PROJECT_ID=seu-projeto
REGION=southamerica-east1          # São Paulo; ou europe-southwest1 (Madri), us-central1...
gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

# 1) Token no Secret Manager
printf '%s' 'COLE_SEU_TOKEN' | gcloud secrets create tesla-worker-token --data-file=-
PROJECT_NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
gcloud secrets add-iam-policy-binding tesla-worker-token \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor

# 2) Build + deploy a partir da pasta worker (usa o Dockerfile)
gcloud run deploy tesla-worker \
  --source ./worker \
  --region "$REGION" \
  --allow-unauthenticated \
  --port 8787 \
  --memory 256Mi --cpu 1 \
  --timeout 3600 \
  --concurrency 40 \
  --min-instances 0 --max-instances 2 \
  --set-secrets WORKER_TOKEN=tesla-worker-token:latest

# 3) Fixe a URL pública
URL=$(gcloud run services describe tesla-worker --region "$REGION" --format='value(status.url)')
gcloud run services update tesla-worker --region "$REGION" --update-env-vars PUBLIC_URL="$URL"
echo "$URL"
```

- `--allow-unauthenticated` é necessário porque o navegador do Tesla não faz login IAM do Google; a proteção é o Bearer token do próprio worker.
- O Cloud Run encerra requisições após no máximo **60 minutos** (`--timeout 3600`). Um canal IPTV ao vivo será reconectado pelo player após esse tempo.
- O billing padrão cobra CPU durante todo o streaming. Use `--max-instances` para limitar o custo.
- Com a imagem pronta, troque `--source ./worker` por `--image` apontando para uma cópia no Artifact Registry (o Cloud Run não puxa direto do GHCR).

### Koyeb

1. <https://app.koyeb.com> → **Create Web Service** → **GitHub** → `jvitor83/tesla-player`
   (ou **Docker** → `ghcr.io/jvitor83/tesla-player-worker:latest`).
2. **Builder:** `Dockerfile` · **Work directory:** `worker` · **Dockerfile location:** `Dockerfile`.
3. **Environment variables:** `WORKER_TOKEN` (tipo *Secret*) e `PORT=8787`.
4. **Exposed ports:** `8787` HTTP, rota `/`.
5. **Health checks:** HTTP, porta `8787`, path `/health`.
6. Depois do deploy, adicione `PUBLIC_URL=https://<app>-<org>.koyeb.app`.

### Portainer / Synology / Unraid / CasaOS

Use a imagem pronta com este compose mínimo (cole em **Stacks → Add stack** no Portainer, ou no **Container Manager → Project** do Synology):

```yaml
services:
  worker:
    image: ghcr.io/jvitor83/tesla-player-worker:latest
    container_name: tesla-worker
    restart: unless-stopped
    init: true
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    environment:
      WORKER_TOKEN: "COLE_SEU_TOKEN"
      PUBLIC_URL: "https://worker.seudominio.com"
    ports:
      - "8787:8787"
```

Depois exponha a porta 8787 com HTTPS pelo proxy reverso do próprio NAS (Synology: **Painel de Controle → Portal de Login → Avançado → Proxy reverso**), por Cloudflare Tunnel ou por Tailscale. Para isso, os serviços `cloudflared`/`tailscale` do [`docker-compose.yml`](./docker-compose.yml) e do [`docker-compose.tailscale.yml`](./docker-compose.tailscale.yml) podem ser copiados para a mesma stack.

## 7. Imagem pronta no GitHub Container Registry (GHCR)

O workflow [`.github/workflows/worker-image.yml`](../.github/workflows/worker-image.yml) roda quando há push na `main` que altere o worker (ou manualmente em **Actions → Worker container image → Run workflow**). Ele:

1. Builda a imagem e faz um *smoke test* (`/health` = 200 e `/info` sem token = 401).
2. Publica `ghcr.io/jvitor83/tesla-player-worker` para `linux/amd64` e `linux/arm64` com as tags:
   - `latest` (branch `main`)
   - `sha-<commit>` (versão imutável)
   - `X.Y.Z` ao criar uma tag git `worker-vX.Y.Z` (ex.: `git tag worker-v1.0.0 && git push origin worker-v1.0.0`)

**Passo único depois da primeira execução:** pacotes novos no GHCR nascem **privados**. Para as plataformas puxarem a imagem sem credenciais:
GitHub → seu perfil → **Packages** → `tesla-player-worker` → **Package settings** → **Change visibility → Public**.
(A imagem não contém segredo nenhum: o token é sempre passado em runtime.)

## 8. Configurar o Tesla Player

Igual ao roteador. Abra uma vez no navegador do Tesla (ou salve como favorito privado):

```text
https://jvitor83.github.io/tesla-player/#worker=https://SEU-WORKER&token=SEU_TOKEN
```

Exemplos de `SEU-WORKER`: `https://worker.seudominio.com`, `https://tesla-worker.onrender.com`, `https://tesla-worker.SEU-TAILNET.ts.net`.

- O token fica no fragmento `#`, então **nunca é enviado** ao GitHub Pages nem aparece em logs de servidor.
- O app salva URL e token no `localStorage` e limpa o `#...` da barra de endereço.
- Dá para alternar entre o worker do roteador e o do container a qualquer momento pelo botão **Worker** na barra superior.

## 9. Verificar se está tudo funcionando

```sh
WORKER=https://SEU-WORKER
TOKEN=SEU_TOKEN

# 1. Health (público) -> {"status": "ok", ...}
curl -s "$WORKER/health"

# 2. Auth -> deve dar 401 sem token
curl -s -o /dev/null -w '%{http_code}\n' "$WORKER/info?id=aqz-KE-bpKQ"

# 3. Resolução do YouTube com token
curl -s -H "Authorization: Bearer $TOKEN" "$WORKER/info?id=aqz-KE-bpKQ" | head -c 600; echo
```

No teste 3:

- **`mp4StreamUrl` começando com `https://SEU-WORKER/proxy?...`**: tudo certo.
- **`mp4StreamUrl` começando com `http://`** ou com outro host: defina `PUBLIC_URL`.
- **`"code": "YOUTUBE_BOT_CHECK"`**: o YouTube está bloqueando o IP do provedor (veja a [seção 1](#1-antes-de-começar-leia-isto)). IPTV ainda pode funcionar; para YouTube, rode em casa ou troque de provedor/região.

## 10. Variáveis de ambiente

**Lidas pelo container** (wrapper + `server.py`):

| Variável | Padrão | Descrição |
|---|---|---|
| `WORKER_TOKEN` | — | **Obrigatória** (ou `WORKER_TOKEN_FILE`). Token Bearer, mínimo 16 caracteres. |
| `WORKER_TOKEN_FILE` | `/run/secrets/worker_token` | Arquivo com o token (Docker/K8s secrets). Usado só se `WORKER_TOKEN` estiver vazia. |
| `PORT` | `8787` | Porta HTTP interna. Plataformas PaaS injetam automaticamente. |
| `WORKER_HOST` | `0.0.0.0` | Interface de bind dentro do container. |
| `PUBLIC_URL` | (vazio) | URL pública HTTPS. Força a origem das URLs assinadas `/proxy?...&sig=`. Sem ela, a origem vem de `X-Forwarded-Proto`/`X-Forwarded-Host`/`Host`. |
| `PROXY_TTL_SECONDS` | `21600` | Validade das URLs de mídia assinadas (6 h). |
| `WORKER_ACCESS_LOG` | `0` | `1` imprime um access log (IP, método, caminho **sem** query string, status). |

**Usadas só pelo Docker Compose** (`.env`): `WORKER_IMAGE`, `WORKER_BIND`, `WORKER_HOST_PORT`, `DOMAIN` (profile `https`), `CLOUDFLARE_TUNNEL_TOKEN` (profile `tunnel`), `TS_AUTHKEY` e `TS_HOSTNAME` (override Tailscale).

## 11. Segurança

O modelo de segurança do `server.py` continua o mesmo:

- **Bearer token fail-closed**: o container sai com erro se não houver token (ou se ele for curto demais).
- **URLs de mídia assinadas com HMAC-SHA256**, com validade limitada.
- **Proteção SSRF**: `/proxy` só aceita `https://*.googlevideo.com`; `/iptv/proxy` bloqueia IPs privados, loopback, link-local, CGNAT/Tailnet, multicast e reservados em cada redirect. Dentro do container isso também impede o acesso à rede interna do Docker e ao metadata server da nuvem (`169.254.169.254`).

Hardening extra do container:

- Usuário **não-root** (UID `10001`), código somente leitura, sem `pip install`.
- O compose roda com `read_only: true`, `cap_drop: [ALL]`, `no-new-privileges`, `mem_limit` e `pids_limit`.
- O `.dockerignore` deixa entrar na imagem **só** `server.py` e `entrypoint.py`, então nenhum `.env` ou token vai parar na imagem.
- O access log opcional nunca registra a query string, onde poderiam estar `?token=` ou assinaturas.

Boas práticas:

- Nunca faça commit do `.env` (ele já está no `.gitignore`).
- Prefira o secret manager da plataforma (Render/Railway/Koyeb secrets, `fly secrets`, Secret Manager).
- Para revogar o acesso, troque o `WORKER_TOKEN` e reabra o link de configuração no Tesla.

## 12. Atualizar

```sh
# Compose com build local
git pull && docker compose up -d --build

# Compose com imagem do GHCR (WORKER_IMAGE=ghcr.io/... no .env)
docker compose pull worker && docker compose up -d --no-build

# docker run
docker pull ghcr.io/jvitor83/tesla-player-worker:latest && docker rm -f tesla-worker && docker run ... (mesmo comando)
```

Plataformas conectadas ao GitHub (Render, Railway, Koyeb) redeployam a cada push. No Fly.io rode `fly deploy`; no Cloud Run, repita o `gcloud run deploy`.

## 13. Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| Container sai logo ao iniciar: `ERRO: token nao configurado` | Defina `WORKER_TOKEN` (ou monte o secret). Veja `docker logs tesla-worker`. |
| `ERRO: token muito curto` | Gere um token com `secrets.token_urlsafe(32)`. |
| `401 WORKER_UNAUTHORIZED` | Token diferente entre o worker e o app. Reabra o link `#worker=...&token=...`. |
| Player não carrega, console com *Mixed Content* | O worker precisa estar em HTTPS e as URLs de `/info` devem ser `https://`. Defina `PUBLIC_URL`. |
| `403 YOUTUBE_BOT_CHECK` | IP de datacenter bloqueado pelo YouTube. Rode em casa (Tunnel/Funnel) ou troque de região/provedor. |
| IPTV `403 FORBIDDEN_UPSTREAM` | A URL aponta para IP privado/local (bloqueio SSRF intencional) ou para um redirect proibido. |
| IPTV `502 IPTV_UPSTREAM_ERROR` / timeout | Provedor bloqueando o IP do datacenter, geobloqueio ou limite de conexões da conta. |
| Canal ao vivo cai depois de X minutos | Timeout máximo de requisição da plataforma (ex.: Cloud Run 60 min). O player reconecta. Em VPS/casa não há esse limite. |
| Primeira requisição muito lenta | Cold start em planos gratuitos (Render Free, Cloud Run com `min-instances 0`, Fly com auto-stop). |
| Healthcheck `unhealthy` | `docker inspect --format '{{json .State.Health}}' tesla-worker`; confira se `PORT` bate com a porta exposta. |
| Caddy não emite certificado | DNS ainda não propagou ou portas 80/443 fechadas. Veja `docker compose logs caddy`. |
| Funnel não responde | HTTPS Certificates/MagicDNS desligados, atributo `funnel` ausente na ACL ou auth key expirada. Veja os logs do `tailscale`. |
