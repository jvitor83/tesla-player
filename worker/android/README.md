# Tesla Player Worker — APK Android (Hotspot + HTTPS Local)

Aplicativo Android (APK) focado **exclusivamente no worker** do Tesla Player ([`worker/server.py`](../server.py)).
Ele roda no celular **junto com o Hotspot Wi-Fi nativo do Android**, servindo o worker em **HTTPS local com certificado Let's Encrypt válido** direto pela rede do Hotspot.

## Por que essa arquitetura?

- **IP móvel (4G/5G) real:** YouTube não bloqueia com `YOUTUBE_BOT_CHECK` e provedores IPTV não bloqueiam IP de datacenter.
- **Zero dados móveis extras (1x franquia):** diferente de túneis (Cloudflare Tunnel / Tailscale Funnel), os bytes de vídeo trafegam do celular para o Tesla **pelo Wi-Fi local do Hotspot** (latência ~2 ms).
- **HTTPS válido de verdade (Let's Encrypt via DNS-01):** funciona direto com `https://jvitor83.github.io/tesla-player/`, mantendo **WebCodecs (`VideoDecoder`) por hardware** e **Google OAuth 2.0** 100% funcionais (inclui cabeçalho `Access-Control-Allow-Private-Network: true`).
- **Mesmo `worker/server.py` do roteador Asuswrt-Merlin e do Docker:** o projeto usa **Chaquopy (Python 3.12)** e copia automaticamente `../server.py` durante o build do Gradle — zero duplicação e zero alterações no script do roteador.

```mermaid
flowchart LR
  Tesla["Navegador do Tesla (https://jvitor83.github.io/tesla-player)"] -->|"HTTPS local :8787 (Wi-Fi do Hotspot · ~2ms)"| APK["Celular Android: Hotspot Wi-Fi + APK Tesla Worker (TLS + server.py)"]
  APK -->|"4G / 5G (IP movel · 1x dados)"| Net["YouTube / Provedores IPTV"]
```

---

## O que o APK faz (e o limite do Android)

- **Hotspot Wi-Fi:** no Android moderno (8+) sem root, apps comuns não podem ligar o Hotspot de internet sozinhos. O APK traz um botão **"Abrir Hotspot"**, um bloco **"Tesla Worker"** nas **Configurações Rápidas** (para ficar lado a lado com o botão nativo de Hotspot) e suporte a **auto-start ao abrir o app** (para automatizar 100% com **Modos e Rotinas da Samsung** ou **MacroDroid** ao conectar no Bluetooth do Tesla).
- **IP dinâmico do Hotspot:** no Android 11+, o IP do Hotspot (`192.168.x.1`) muda quando você religa o roteador. O APK detecta automaticamente o IP da interface do Hotspot (`ap0`, `swlan0`, `wlan1`, `wlan0`...) e **atualiza o registro DNS `A`** (DuckDNS ou Cloudflare) sozinho sempre que o IP mudar.
- **Certificado Let's Encrypt automático:** cliente **ACME v2 (DNS-01)** embutido no app (EC P-256), emite e renova o certificado automaticamente sem abrir nenhuma porta e recarrega o TLS a quente.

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

*(Por padrão gera apenas `arm64-v8a` para manter o APK leve; para emulador x86_64 passe `-PincludeX86_64=true`.)*

---

## 2. Configurar DNS + HTTPS (escolha UMA opção)

### Opção 1 — DuckDNS (100% gratuito, não precisa comprar domínio)

1. Acesse <https://www.duckdns.org> e entre com sua conta (GitHub/Google).
2. Crie um subdomínio (ex.: `meu-tesla-worker` → `meu-tesla-worker.duckdns.org`).
3. Copie o **token** exibido no topo da página do DuckDNS.
4. No app **Tesla Worker** no celular:
   - **Provedor DNS:** `DuckDNS (Gratis)`
   - **Domínio:** `meu-tesla-worker.duckdns.org`
   - **DuckDNS Token:** cole o token
   - **Porta HTTPS:** `8787` (padrão; no Android sem root precisa ser `>= 1024`)
   - **WORKER_TOKEN:** já vem um token forte gerado (ou cole o mesmo do seu roteador se quiser)
5. Toque em **Salvar Configurações**.
6. Toque em **Desativar otimização de bateria** (fundamental para o Android não pausar o worker com a tela apagada no bolso).
7. Toque em **Emitir / Renovar Certificado Let's Encrypt** e acompanhe o log (~30–90 segundos).

### Opção 2 — Cloudflare DNS (com domínio próprio no plano grátis)

1. No painel da Cloudflare (<https://dash.cloudflare.com>): **My Profile → API Tokens → Create Token → Edit zone DNS**:
   - **Permissions:** `Zone → DNS → Edit` e `Zone → Zone → Read`
   - **Zone Resources:** `Include → Specific zone → seudominio.com`
2. Copie o API Token gerado.
3. No app **Tesla Worker**:
   - **Provedor DNS:** `Cloudflare DNS`
   - **Domínio:** `cell.seudominio.com` (subdomínio dedicado ao celular)
   - **Cloudflare API Token:** cole o token
   - *(Opcional)* **Zone ID:** só precisa preencher se o token não tiver `Zone:Read`.
   - **Porta HTTPS:** `8787`
4. Toque em **Salvar Configurações** → **Emitir / Renovar Certificado Let's Encrypt**.

*(O app cria/atualiza o registro `A` automaticamente com `proxied: false` e `TTL: 60s`.)*

### Opção 3 — Manual (outro DNS / certificado já emitido)

Escolha **Manual (Importar PEM)**, informe o domínio, toque em **Importar fullchain.pem** e **Importar privkey.pem**, e mantenha o registro DNS `A` apontando para o IP local exibido no app.

---

## 3. Usar no carro (dia a dia)

1. **Ligue o Hotspot Wi-Fi** do Android (use o botão **Abrir Hotspot** no app ou a barra rápida do Android).
2. **Inicie o Tesla Worker** (no app ou pelo bloco **Tesla Worker** que você pode adicionar nas **Configurações Rápidas** da barra de notificações do Android, logo ao lado do botão de Hotspot).
3. Aguarde ~2 segundos aparecer `Sincronizacao DNS: meu-dominio -> 192.168.x.1`.
4. Toque em **Testar /health** — se mostrar `Teste HTTPS OK: HTTP 200`, DNS + TLS estão 100% válidos!
5. Na primeira vez, toque em **Copiar Link Tesla** e abra no navegador do carro (ou salve como favorito):
   ```text
   https://jvitor83.github.io/tesla-player/#worker=https://SEU-DOMINIO:8787&token=SEU_TOKEN
   ```
6. Conecte o Wi-Fi do Tesla ao Hotspot do celular e aproveite!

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
