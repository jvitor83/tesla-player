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

## 2. Configuração guiada no app (Assistente em 5 passos)

Ao abrir o app pela primeira vez, o **Assistente de Configuração** guia passo a passo até ficar tudo verde (e pode ser reaberto a qualquer momento pelo botão **Assistente** no painel):

1. **Passo 1 — Preparar o Android:** libera notificações em segundo plano e desativa a otimização de bateria (com indicadores verdes de status).
2. **Passo 2 — Escolher provedor DNS:** escolha entre **DuckDNS (grátis, recomendado)**, **Cloudflare DNS (domínio próprio)** ou **Manual (importar PEM)**.
3. **Passo 3 — Configurar provedor DNS:** o app mostra um guia numerado **"Como configurar"**, um botão que abre direto a página do provedor no navegador (`duckdns.org` ou `Cloudflare > API Tokens`) e um botão **Testar conexão** para validar domínio + token na hora.
4. **Passo 4 — Certificado HTTPS (Let's Encrypt):** emite o certificado SSL/TLS real via DNS-01 (ou importa `fullchain.pem` + `privkey.pem` no modo Manual) com barra de progresso e log ao vivo.
5. **Passo 5 — Checklist "Tudo Verde" e Link do Tesla:** valida os 4 itens (Hotspot Wi-Fi, DNS sincronizado, Worker HTTPS ativo e Teste `/health`) e entrega os botões **Copiar Link Tesla** e **Compartilhar**.

Depois de concluído, o app abre direto no **Painel Principal** enxuto (com o resumo dos 4 indicadores verdes, botão grande de Iniciar/Parar, ações rápidas e diálogo **Opções** para porta, `WORKER_TOKEN` e opções avançadas).

### Resumo dos provedores DNS

- **DuckDNS (100% gratuito, sem comprar domínio):** faça login em <https://www.duckdns.org>, copie o **token** no topo e crie um subdomínio (ex.: `meu-tesla-worker` → `meu-tesla-worker.duckdns.org`).
- **Cloudflare DNS (domínio próprio no plano grátis):** em <https://dash.cloudflare.com/profile/api-tokens> → **Create Token → Edit zone DNS**, deixe `Zone → DNS → Edit` e adicione `Zone → Zone → Read` na sua zona. *(O app cria/atualiza o registro `A` com `proxied: false` e `TTL: 60s`.)*
- **Manual:** importe `fullchain.pem` e `privkey.pem` pelo app e aponte o registro `A` do seu domínio para o IP local do Hotspot.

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
