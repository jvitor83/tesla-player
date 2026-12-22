# Tesla Player Worker — APK Android (Cloudflare Tunnel + HTTPS Local com IP Virtual VPN)

Aplicativo Android (APK) focado **exclusivamente no worker** do Tesla Player ([`worker/server.py`](../server.py)).
Ele roda no celular **sem root**, oferecendo duas formas de contornar o bloqueio de IPs privados (`10.x` / `172.16.x` / `192.168.x`) do navegador do Tesla:

1. **Cloudflare Tunnel (`cloudflared`) embutido:** URL HTTPS pública na porta `443`, funcionando pelo **4G/LTE do carro** ou pelo **Hotspot**.
2. **HTTPS Local + VPN de IP Público Virtual (`7.7.7.7/32`, sem root):** tráfego 100% direto no Wi-Fi do **Hotspot** (~2 ms, 1x consumo de dados móveis), mantendo seu domínio DuckDNS / Cloudflare e certificado Let's Encrypt válido!

## Por que essa arquitetura?

- **Funciona em qualquer Tesla (sem bloqueio RFC 1918):**
  1. **Cloudflare Quick Tunnel (1-Clique · Grátis):** zero conta, zero domínio e zero certificado. Toque em **Start** e receba na hora uma URL `https://*.trycloudflare.com` (envie ao carro pelo QR Code).
  2. **Cloudflare Tunnel Fixo (Token · Grátis):** cole o comando/token de um túnel gratuito no Cloudflare Zero Trust (`one.dash.cloudflare.com`) apontando para `HTTP` → `127.0.0.1:8787` e tenha uma URL permanente (`https://tesla.seudominio.com`).
  3. **HTTPS Local + Virtual Public IP VPN (`7.7.7.7/32`, sem root):** cria uma interface `tun` local apenas com `/32` (sem rota padrão `0.0.0.0/0`, mantendo a internet do celular intacta), aponta o registro `A` do seu DuckDNS / Cloudflare para `7.7.7.7` (configurável em **Options**) e inclui o modo **Dual-TUN (Android 14/15/16)** para que clientes do Hotspot alcancem o servidor HTTPS em `0.0.0.0:8787` diretamente!
- **IP móvel (4G/5G) real:** YouTube não bloqueia com `YOUTUBE_BOT_CHECK` e provedores IPTV não bloqueiam IP de datacenter.
- **Mesmo `worker/server.py` do roteador Asuswrt-Merlin e do Docker:** o projeto usa **Chaquopy (Python 3.12)** e copia automaticamente `../server.py` durante o build do Gradle — zero duplicação e zero alterações no script do roteador.

```mermaid
flowchart LR
  Tesla["Navegador do Tesla"] -->|"Modo Tunnel: HTTPS :443 (LTE/Hotspot)"| CF["Cloudflare Edge"]
  CF -->|"libcloudflared.so"| APK["APK Android (server.py)"]
  Tesla -->|"Modo Local VPN: HTTPS :8787 -> 7.7.7.7 (Hotspot Wi-Fi)"| APK
  APK -->|"4G / 5G (IP movel)"| Net["YouTube / Provedores IPTV"]
```

---

## 1. Como obter e instalar o APK

### Opção A — Baixar pronto pelo GitHub Actions (mais rápido)
1. No repositório no GitHub, abra a aba **Actions → Worker Android APK (Chaquopy)**.
2. Abra a última execução verde e baixe o artefato **`tesla-player-worker-android-apk`** (extraia o ZIP e pegue `app-debug.apk`).
   *(Ou em **Releases**, quando houver tag `android-v*`.)*
3. Transfira para o Android e instale (habilite *"Instalar apps desconhecidos"* para o navegador/gerenciador de arquivos).

### Opção B — Compilar localmente
Requisitos: **JDK 17 ou 21**, **Android SDK (API 35)** e **Python 3.12** no `PATH`.

```sh
cd worker/android
./gradlew testDebugUnitTest assembleDebug
# APK gerado em:
# worker/android/app/build/outputs/apk/debug/app-debug.apk
```

*(O Gradle baixa e verifica via SHA-256 automaticamente o binário oficial `cloudflared-linux-arm64` e o empacota em `jniLibs/arm64-v8a/libcloudflared.so`. Para emulador x86_64 passe `-PincludeX86_64=true`.)*

---

## 2. Configuração guiada no app (Setup Wizard)

Ao abrir o app pela primeira vez, o **Setup Wizard** guia até ficar tudo verde (e pode ser reaberto pelo botão **Setup Wizard** no painel):

1. **Cloudflare Quick Tunnel (1-Click):**
   - Escolha **Cloudflare Quick Tunnel** → toque em **Next** → toque em **Start**!
   - Em ~10 segundos o app gera uma URL pública `https://*.trycloudflare.com` (já pronta para abrir no Tesla ou enviar pelo QR Code).
2. **Cloudflare Tunnel (Fixed URL):**
   - No [Cloudflare Zero Trust](https://one.dash.cloudflare.com/) → **Networks → Tunnels → Create a tunnel → Cloudflared**, copie o comando de instalação (ou token) e configure o **Public Hostname** apontando para:
     - **Service Type:** `HTTP`
     - **URL:** `127.0.0.1:8787` *(use `127.0.0.1`, não `localhost`)*
   - No app, cole o comando/token (o app extrai e valida o Tunnel ID automaticamente) e informe o **Public Hostname** → toque em **Start**.
3. **Direct Hotspot HTTPS + Virtual Public IP VPN (DuckDNS / Cloudflare DNS / Manual PEM):**
   - Escolha **DuckDNS**, **Cloudflare DNS** ou **Manual**, mantenha ativa a opção **Tesla Virtual Public IP VPN (`7.7.7.7`)** e conclua o certificado Let's Encrypt (DNS-01).
   - Ao tocar em **Start**, aceite a permissão de VPN local do Android (uma única vez): o app sobe o túnel local `/32` (`7.7.7.7` + compatibilidade Dual-TUN Android 14+), aponta seu domínio automaticamente para `7.7.7.7` e abre o HTTPS em `0.0.0.0:8787`.
   - Conecte o Wi-Fi do Tesla ao Hotspot do celular e abra `https://seu-dominio:8787/` no navegador do carro!
   - *(Observação: ocupa o slot único de VPN do Android enquanto ativo; o IP virtual e o modo Dual-TUN/Single-TUN podem ser ajustados em **Options**.)*

---

## 3. Usar no carro (dia a dia)

1. **Ligue o Hotspot Wi-Fi** do Android (use o botão **Abrir Hotspot** no app ou a barra rápida do Android).
2. **Inicie o Tesla Worker** (no app ou pelo bloco **Tesla Worker** que você pode adicionar nas **Configurações Rápidas** da barra de notificações do Android, logo ao lado do botão de Hotspot).
3. Aguarde ~2 segundos aparecer `Sincronizacao DNS: meu-dominio -> 192.168.x.1`.
4. Toque em **Testar /health** — se mostrar `Teste HTTPS OK: HTTP 200`, DNS + TLS estão 100% válidos!
5. Na primeira vez, configure o Tesla **sem digitar nada** pelo **QR Code** (veja a seção abaixo). Alternativa: toque em **Copiar Link Tesla** e abra no navegador do carro (ou salve como favorito):
   ```text
   https://jvitor83.github.io/tesla-player/#worker=https://SEU-DOMINIO:8787&token=SEU_TOKEN
   ```
6. Conecte o Wi-Fi do Tesla ao Hotspot do celular e aproveite!

### Configurar o Tesla pelo celular (QR Code, sem digitar)

1. No Tesla, abra o Tesla Player → botão **Worker** (barra do YouTube ou do IPTV) → **Configurar pelo celular (QR Code)**.
2. Aponte a **câmera do celular** para o QR Code e abra o link.
3. Na página que abrir, toque em **Abrir no app Tesla Worker** → o app pergunta **Enviar configuração para o Tesla?** → **Enviar**.
4. Em 1–2 segundos a tela do Tesla fica verde: **Worker recebido do celular e salvo!**

Detalhes:

- **Ainda não configurou o app?** Sem problema: leia o QR mesmo assim. O app avisa que o Tesla está aguardando, você conclui o assistente e, ao tocar em **Concluir** no passo 5, a configuração é enviada automaticamente (o QR vale 30 minutos).
- **Abrir direto no app (sem passar pelo navegador):** em *Configurações → Apps → Tesla Worker → Abrir por padrão → Adicionar links*, marque `jvitor83.github.io`. A câmera passa a abrir o app direto.
- **Segurança:** o QR contém um tópico aleatório e uma **chave AES-256-GCM** só no fragmento `#` da URL (nunca vai para servidor). O app cifra `{url, token}` e publica no relay público [ppng.io](https://ppng.io) (Piping Server, zero armazenamento); o relay só repassa dados cifrados em memória e só o Tesla que mostrou o QR consegue decifrar.
- **Worker no roteador/Docker/Cloudflare (sem o app)?** A mesma página do QR tem um formulário: digite (ou cole o link mágico) no celular e toque em **Enviar para o Tesla**.
- O celular precisa de internet (dados móveis) no momento do envio, e o Tesla também (para receber pelo relay).

### Automação 100% sem tocar no celular (Samsung Modos e Rotinas)

1. No app **Tesla Worker**, ative a opção **"Iniciar worker ao abrir o app"** e salve.
2. No Samsung: **Configurações → Modos e Rotinas → Rotinas → `+`**:
   - **Se:** `Dispositivo Bluetooth → Conectado → <Bluetooth do seu Tesla>`
   - **Então:**
     1. `Conexões → Roteador Wi-Fi → Ativado`
     2. `Aplicativos → Abrir um aplicativo → Tesla Worker`
3. Ao entrar no carro, o celular liga o Hotspot, abre o Tesla Worker, atualiza o DNS com o novo IP do Hotspot e sobe o servidor HTTPS sozinho!

---

## 4. Solução de problemas

| Sintoma | Causa provável / solução |
|---|---|
| `Teste /health` falha com `UnknownHostException` ou timeout | O DNS ainda está propagando (aguarde ~30–60s) ou o **DNS privado** configurado no celular/operadora está bloqueando respostas para IPs privados (*DNS Rebinding Protection*, comum em NextDNS/AdGuard com essa opção ativa). Em *Configurações → DNS Privado*, teste desativar ou usar `dns.google` / `one.one.one.one` (que não bloqueiam IPs privados). |
| No carro dá erro logo após ligar o Hotspot | Como o IP do Hotspot muda no Android 11+, o carro pode ter cache DNS de até 60s do IP anterior. Ligue o Hotspot + Worker ~15s antes ou recarregue a página do Tesla Player. |
| Worker para depois de alguns minutos com a tela apagada | Toque em **Desativar otimização de bateria** dentro do app (em Samsung/Xiaomi, marque também o app como *"Sem restrições"* em Bateria). |
| ACME falha na validação DNS-01 | Verifique o token do DuckDNS/Cloudflare nos logs do app. Para testar sem gastar limite da Let's Encrypt, ative temporariamente *"Usar Let's Encrypt Staging"* (lembre de desativar e emitir o de Produção depois — o navegador do Tesla só confia no certificado de Produção!). |
| `Nenhum IP local detectado` | O Hotspot Wi-Fi ainda está desligado. Ligue o Hotspot e toque em **Sincronizar DNS** (ou aguarde até 15s para detecção automática). |
