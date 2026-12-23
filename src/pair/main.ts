/**
 * Phone-side pairing page (opened by scanning a QR code shown in Tesla Player on any browser/device).
 *
 * Supports three modes encoded in the `#fragment`:
 *  - `worker` (default): delivers `{ worker, token }` either via the Android "Tesla Worker" app
 *    (`intent://`) or via the manual form on this page.
 *  - `iptv` (`m=iptv`): delivers `{ playlistUrl }` (M3U/M3U8 URL, Xtream `get.php` link, or built
 *    from Xtream Server + Username + Password).
 *  - `oauth` (`m=oauth`): delivers `{ clientId }` (Google OAuth 2.0 Web Client ID).
 *
 * The encryption key lives only in the URL `#fragment` and in memory; the relay only sees ciphertext.
 */
import './pair.css';
import {
  PairingTimeoutError,
  buildPairingFragment,
  isAcceptableOauthClientId,
  isAcceptablePlaylistUrl,
  isAcceptableWorkerUrl,
  isPairingSupported,
  normalizeWorkerUrl,
  parsePairingParams,
  publishIptvPairingPayload,
  publishOauthPairingPayload,
  publishPairingPayload,
  type PairingSession,
} from '../services/workerPairing';

const ANDROID_PACKAGE = 'com.jvitor83.teslaworker';
const ANDROID_INSTALL_GUIDE =
  'https://github.com/jvitor83/tesla-player/blob/main/worker/android/README.md';
const WORKER_GUIDE = 'https://github.com/jvitor83/tesla-player/blob/main/worker/README.md';

type Lang = 'en' | 'pt' | 'es';

const STRINGS = {
  en: {
    title: 'Send Worker settings to Tesla Player',
    subtitle: 'Your player screen is waiting. Choose how to send the Worker URL + token:',
    invalidTitle: 'Open this page from a QR Code',
    invalid:
      'Invalid or incomplete pairing link. In Tesla Player (on your car, computer, or tablet), open Worker settings, IPTV → Load Playlist, or Google Cloud → OAuth Client ID and generate a QR code to scan with your phone.',
    openApp: 'Open Tesla Player',
    unsupported:
      'This browser does not support the required encryption (WebCrypto). Open the link in Chrome or Safari.',
    appTitle: 'I use the Tesla Worker app (Android Hotspot)',
    appDesc:
      'The app sends its own HTTPS address and token automatically. Finish the app wizard first ("all green").',
    appButton: 'Open in the Tesla Worker app',
    appNotAndroid: 'The Tesla Worker app is Android only. Use the option below instead.',
    appMissing:
      'The Tesla Worker app does not seem to be installed on this phone. Install the APK and scan the QR code again, or use the option below.',
    appInstall: 'How to install the APK',
    manualTitle: 'I have another Worker (router, Docker, Cloudflare)',
    manualDesc:
      'Type it here on the phone (much easier than on the car screen). Tip: paste the magic link (#worker=...&token=...) in the URL field and both fields are filled in.',
    urlLabel: 'Worker URL (HTTPS)',
    urlPlaceholder: 'https://your-router.ts.net',
    tokenLabel: 'Access token (WORKER_TOKEN)',
    tokenPlaceholder: 'Paste the token',
    showToken: 'Show',
    hideToken: 'Hide',
    test: 'Test connection',
    testing: 'Testing...',
    testOk: 'Worker online (HTTP 200).',
    testFail:
      'Could not reach {url}/health from this phone. It may still work from the player network (e.g. Hotspot/LAN only). Error: {error}',
    send: 'Send to player',
    sending: 'Sending (encrypted)...',
    invalidUrl: 'Enter a valid HTTPS URL (the player page is HTTPS, so http:// would be blocked).',
    missingToken: 'Enter the access token.',
    sendFail:
      'Failed to send through the relay: {error}. Check the phone internet connection and try again.',
    sendTimeout:
      'Timed out waiting for the player screen to receive it. Make sure the QR code is still open on the player screen and try again.',
    successTitle: 'Sent! Look at the player screen.',
    successDesc:
      'Tesla Player received the Worker settings (end-to-end encrypted) and saved them automatically. You can close this page.',
    privacy:
      'Privacy: the encryption key exists only in this QR link. The relay (ppng.io) only streams ciphertext and stores nothing and your credentials never appear in any server URL.',
    guide: 'Worker documentation',

    // IPTV mode
    iptvTitle: 'Send IPTV playlist URL',
    iptvSubtitle:
      'Your Tesla Player screen is waiting. Paste your M3U/M3U8 or Xtream link below and send it straight to the player:',
    iptvUrlCardTitle: 'M3U / M3U8 or Xtream link',
    iptvUrlLabel: 'Playlist URL',
    iptvUrlPlaceholder:
      'http://server:8080/get.php?username=...&password=...&type=m3u_plus&output=ts',
    iptvSend: 'Send playlist to player',
    iptvInvalidUrl: 'Enter a valid http:// or https:// playlist URL.',
    iptvXtreamToggle: 'Or enter Xtream Codes (Server + Username + Password)',
    iptvXtreamDesc:
      'If your provider gave you separate credentials instead of a single URL, fill them in below:',
    iptvXtreamServerLabel: 'Server URL',
    iptvXtreamServerPlaceholder: 'http://server.example.com:8080',
    iptvXtreamUserLabel: 'Username',
    iptvXtreamPassLabel: 'Password',
    iptvXtreamSend: 'Build & send Xtream link',
    iptvXtreamMissing: 'Fill in Server URL, Username, and Password.',
    iptvSuccessTitle: 'Playlist sent! Look at the player screen.',
    iptvSuccessDesc:
      'Tesla Player received the playlist URL (end-to-end encrypted) and is already loading your channels. You can close this page.',

    // Google OAuth 2.0 Client ID mode
    oauthTitle: 'Send Google OAuth 2.0 Client ID',
    oauthSubtitle:
      'Your Tesla Player screen is waiting. Paste your Google OAuth 2.0 Client ID below and send it straight to the player:',
    oauthCardTitle: 'Google OAuth 2.0 Client ID (Web Application)',
    oauthCardDesc:
      'Tip: paste the Client ID directly (ending in .apps.googleusercontent.com) or paste the JSON downloaded from Google Cloud Console.',
    oauthClientIdLabel: 'OAuth 2.0 Client ID',
    oauthClientIdPlaceholder: '1234567890-abcdefg.apps.googleusercontent.com',
    oauthSend: 'Send Client ID to player',
    oauthInvalidClientId:
      'Enter a valid Google OAuth 2.0 Client ID (e.g. 1234567890-abcdefg.apps.googleusercontent.com).',
    oauthSuccessTitle: 'Client ID sent! Look at the player screen.',
    oauthSuccessDesc:
      'Tesla Player received your Google OAuth 2.0 Client ID (end-to-end encrypted) and saved it automatically. You can close this page.',
  },
  pt: {
    title: 'Enviar configuração do Worker para o Tesla Player',
    subtitle: 'A tela do player está aguardando. Escolha como enviar a URL + token do Worker:',
    invalidTitle: 'Abra esta página por um QR Code',
    invalid:
      'Link de pareamento inválido ou incompleto. No Tesla Player (no carro, computador ou tablet), abra as configurações do Worker, IPTV → Carregar Lista ou Google Cloud → OAuth Client ID e gere um QR Code para ler com o celular.',
    openApp: 'Abrir Tesla Player',
    unsupported:
      'Este navegador não suporta a criptografia necessária (WebCrypto). Abra o link no Chrome ou Safari.',
    appTitle: 'Uso o app Tesla Worker (Hotspot Android)',
    appDesc:
      'O app envia o próprio endereço HTTPS e o token automaticamente. Conclua antes o assistente do app ("tudo verde").',
    appButton: 'Abrir no app Tesla Worker',
    appNotAndroid: 'O app Tesla Worker é só para Android. Use a opção abaixo.',
    appMissing:
      'Parece que o app Tesla Worker não está instalado neste celular. Instale o APK e leia o QR Code de novo, ou use a opção abaixo.',
    appInstall: 'Como instalar o APK',
    manualTitle: 'Tenho outro Worker (roteador, Docker, Cloudflare)',
    manualDesc:
      'Digite aqui no celular (bem mais fácil que na tela do carro). Dica: cole o link mágico (#worker=...&token=...) no campo URL que os dois campos são preenchidos.',
    urlLabel: 'URL do Worker (HTTPS)',
    urlPlaceholder: 'https://seu-roteador.ts.net',
    tokenLabel: 'Token de acesso (WORKER_TOKEN)',
    tokenPlaceholder: 'Cole o token',
    showToken: 'Mostrar',
    hideToken: 'Ocultar',
    test: 'Testar conexão',
    testing: 'Testando...',
    testOk: 'Worker online (HTTP 200).',
    testFail:
      'Não foi possível acessar {url}/health a partir deste celular. Pode funcionar mesmo assim na rede do player (ex.: só no Hotspot/LAN). Erro: {error}',
    send: 'Enviar para o player',
    sending: 'Enviando (criptografado)...',
    invalidUrl: 'Informe uma URL HTTPS válida (a página do player é HTTPS, então http:// seria bloqueado).',
    missingToken: 'Informe o token de acesso.',
    sendFail: 'Falha ao enviar pelo relay: {error}. Verifique a internet do celular e tente de novo.',
    sendTimeout:
      'Tempo esgotado aguardando a tela do player receber. Confirme que o QR Code ainda está aberto lá e tente de novo.',
    successTitle: 'Enviado! Olhe a tela do player.',
    successDesc:
      'O Tesla Player recebeu a configuração do Worker (criptografada ponta a ponta) e salvou automaticamente. Pode fechar esta página.',
    privacy:
      'Privacidade: a chave de criptografia existe só neste link do QR. O relay (ppng.io) só repassa dados cifrados sem armazenar nada e suas credenciais nunca aparecem em URL de servidor.',
    guide: 'Documentação do Worker',

    // Modo IPTV
    iptvTitle: 'Enviar URL da lista IPTV',
    iptvSubtitle:
      'A tela do Tesla Player está aguardando. Cole abaixo sua URL M3U/M3U8 ou link Xtream e envie direto para o player:',
    iptvUrlCardTitle: 'Link M3U / M3U8 ou Xtream',
    iptvUrlLabel: 'URL da lista',
    iptvUrlPlaceholder:
      'http://servidor:8080/get.php?username=...&password=...&type=m3u_plus&output=ts',
    iptvSend: 'Enviar lista para o player',
    iptvInvalidUrl: 'Informe uma URL válida começando com http:// ou https://.',
    iptvXtreamToggle: 'Ou informar dados Xtream (Servidor + Usuário + Senha)',
    iptvXtreamDesc:
      'Se o seu provedor passou servidor, usuário e senha separados em vez de um link pronto, preencha abaixo:',
    iptvXtreamServerLabel: 'Servidor (URL)',
    iptvXtreamServerPlaceholder: 'http://servidor.exemplo.com:8080',
    iptvXtreamUserLabel: 'Usuário',
    iptvXtreamPassLabel: 'Senha',
    iptvXtreamSend: 'Montar e enviar link Xtream',
    iptvXtreamMissing: 'Preencha Servidor, Usuário e Senha.',
    iptvSuccessTitle: 'Lista enviada! Olhe a tela do player.',
    iptvSuccessDesc:
      'O Tesla Player recebeu a URL da lista (criptografada ponta a ponta) e já está carregando os canais. Pode fechar esta página.',

    // Modo Google OAuth 2.0 Client ID
    oauthTitle: 'Enviar Google OAuth 2.0 Client ID',
    oauthSubtitle:
      'A tela do Tesla Player está aguardando. Cole abaixo seu Google OAuth 2.0 Client ID e envie direto para o player:',
    oauthCardTitle: 'Google OAuth 2.0 Client ID (Web Application)',
    oauthCardDesc:
      'Dica: cole o Client ID diretamente (terminando em .apps.googleusercontent.com) ou cole o JSON baixado do Google Cloud Console.',
    oauthClientIdLabel: 'OAuth 2.0 Client ID',
    oauthClientIdPlaceholder: '1234567890-abcdefg.apps.googleusercontent.com',
    oauthSend: 'Enviar Client ID para o player',
    oauthInvalidClientId:
      'Informe um Google OAuth 2.0 Client ID válido (ex.: 1234567890-abcdefg.apps.googleusercontent.com).',
    oauthSuccessTitle: 'Client ID enviado! Olhe a tela do player.',
    oauthSuccessDesc:
      'O Tesla Player recebeu seu Google OAuth 2.0 Client ID (criptografado ponta a ponta) e salvou automaticamente. Pode fechar esta página.',
  },
  es: {
    title: 'Enviar la configuración del Worker a Tesla Player',
    subtitle: 'La pantalla del reproductor está esperando. Elige cómo enviar la URL + token del Worker:',
    invalidTitle: 'Abre esta página desde un código QR',
    invalid:
      'Enlace de emparejamiento inválido o incompleto. En Tesla Player (en el coche, ordenador o tablet), abre la configuración del Worker, IPTV → Cargar lista o Google Cloud → OAuth Client ID y genera un código QR para escanear con el móvil.',
    openApp: 'Abrir Tesla Player',
    unsupported:
      'Este navegador no soporta el cifrado necesario (WebCrypto). Abre el enlace en Chrome o Safari.',
    appTitle: 'Uso la app Tesla Worker (Hotspot Android)',
    appDesc:
      'La app envía su propia dirección HTTPS y el token automáticamente. Completa antes el asistente de la app ("todo verde").',
    appButton: 'Abrir en la app Tesla Worker',
    appNotAndroid: 'La app Tesla Worker es solo para Android. Usa la opción de abajo.',
    appMissing:
      'Parece que la app Tesla Worker no está instalada en este móvil. Instala el APK y escanea el QR de nuevo, o usa la opción de abajo.',
    appInstall: 'Cómo instalar el APK',
    manualTitle: 'Tengo otro Worker (router, Docker, Cloudflare)',
    manualDesc:
      'Escríbelo aquí en el móvil (mucho más fácil que en la pantalla del coche). Consejo: pega el enlace mágico (#worker=...&token=...) en el campo URL y se rellenan ambos campos.',
    urlLabel: 'URL del Worker (HTTPS)',
    urlPlaceholder: 'https://tu-router.ts.net',
    tokenLabel: 'Token de acceso (WORKER_TOKEN)',
    tokenPlaceholder: 'Pega el token',
    showToken: 'Mostrar',
    hideToken: 'Ocultar',
    test: 'Probar conexión',
    testing: 'Probando...',
    testOk: 'Worker en línea (HTTP 200).',
    testFail:
      'No se pudo acceder a {url}/health desde este móvil. Puede funcionar igualmente en la red del reproductor (p. ej. solo Hotspot/LAN). Error: {error}',
    send: 'Enviar al reproductor',
    sending: 'Enviando (cifrado)...',
    invalidUrl: 'Introduce una URL HTTPS válida (la página es HTTPS, así que http:// sería bloqueado).',
    missingToken: 'Introduce el token de acceso.',
    sendFail: 'Error al enviar por el relay: {error}. Revisa la conexión del móvil e inténtalo de nuevo.',
    sendTimeout:
      'Tiempo agotado esperando a que la pantalla del reproductor lo reciba. Comprueba que el código QR siga abierto allí e inténtalo de nuevo.',
    successTitle: '¡Enviado! Mira la pantalla del reproductor.',
    successDesc:
      'Tesla Player recibió la configuración del Worker (cifrada de extremo a extremo) y la guardó automáticamente. Puedes cerrar esta página.',
    privacy:
      'Privacidad: la clave de cifrado existe solo en este enlace del QR. El relay (ppng.io) solo retransmite datos cifrados sin guardar nada y tus credenciales nunca aparecen en ninguna URL de servidor.',
    guide: 'Documentación del Worker',

    // Modo IPTV
    iptvTitle: 'Enviar URL de lista IPTV',
    iptvSubtitle:
      'La pantalla de Tesla Player está esperando. Pega abajo tu URL M3U/M3U8 o enlace Xtream y envíalo al reproductor:',
    iptvUrlCardTitle: 'Enlace M3U / M3U8 o Xtream',
    iptvUrlLabel: 'URL de la lista',
    iptvUrlPlaceholder:
      'http://servidor:8080/get.php?username=...&password=...&type=m3u_plus&output=ts',
    iptvSend: 'Enviar lista al reproductor',
    iptvInvalidUrl: 'Introduce una URL válida que empiece con http:// o https://.',
    iptvXtreamToggle: 'O introducir datos Xtream (Servidor + Usuario + Contraseña)',
    iptvXtreamDesc:
      'Si tu proveedor te dio servidor, usuario y contraseña por separado en lugar de un enlace, complétalos abajo:',
    iptvXtreamServerLabel: 'Servidor (URL)',
    iptvXtreamServerPlaceholder: 'http://servidor.ejemplo.com:8080',
    iptvXtreamUserLabel: 'Usuario',
    iptvXtreamPassLabel: 'Contraseña',
    iptvXtreamSend: 'Generar y enviar enlace Xtream',
    iptvXtreamMissing: 'Completa Servidor, Usuario y Contraseña.',
    iptvSuccessTitle: '¡Lista enviada! Mira la pantalla del reproductor.',
    iptvSuccessDesc:
      'Tesla Player recibió la URL de la lista (cifrada de extremo a extremo) y ya está cargando tus canales. Puedes cerrar esta página.',

    // Modo Google OAuth 2.0 Client ID
    oauthTitle: 'Enviar Google OAuth 2.0 Client ID',
    oauthSubtitle:
      'La pantalla de Tesla Player está esperando. Pega abajo tu Google OAuth 2.0 Client ID y envíalo al reproductor:',
    oauthCardTitle: 'Google OAuth 2.0 Client ID (Web Application)',
    oauthCardDesc:
      'Consejo: pega el Client ID directamente (terminado en .apps.googleusercontent.com) o pega el JSON descargado de Google Cloud Console.',
    oauthClientIdLabel: 'OAuth 2.0 Client ID',
    oauthClientIdPlaceholder: '1234567890-abcdefg.apps.googleusercontent.com',
    oauthSend: 'Enviar Client ID al reproductor',
    oauthInvalidClientId:
      'Introduce un Google OAuth 2.0 Client ID válido (p. ej. 1234567890-abcdefg.apps.googleusercontent.com).',
    oauthSuccessTitle: '¡Client ID enviado! Mira la pantalla del reproductor.',
    oauthSuccessDesc:
      'Tesla Player recibió tu Google OAuth 2.0 Client ID (cifrado de extremo a extremo) y lo guardó automáticamente. Puedes cerrar esta página.',
  },
} as const;

type StringKey = keyof (typeof STRINGS)['en'];

function detectLang(): Lang {
  const raw = (navigator.language || 'en').toLowerCase();
  if (raw.startsWith('pt')) return 'pt';
  if (raw.startsWith('es')) return 'es';
  return 'en';
}

const lang = detectLang();
document.documentElement.lang = lang === 'pt' ? 'pt-BR' : lang;

function tr(key: StringKey, params?: Record<string, string>): string {
  let text: string = STRINGS[lang][key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.split(`{${k}}`).join(v);
    }
  }
  return text;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  children: Array<Node | string> = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const child of children) {
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function isAndroid(): boolean {
  return /android/i.test(navigator.userAgent);
}

function buildAndroidIntentUrl(session: PairingSession, rawFragment: string): string {
  const query = buildPairingFragment(session);
  const base = window.location.href.split('#')[0];
  const fallbackFragment = rawFragment.includes('noapp=1') ? rawFragment : `${rawFragment}&noapp=1`;
  const fallback = `${base}#${fallbackFragment}`;
  return (
    `intent://pair?${query}#Intent;scheme=teslaworker;package=${ANDROID_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(fallback)};end`
  );
}

/** Accepts a pasted magic link `...#worker=URL&token=TOKEN` and splits it. */
function extractMagicLink(raw: string): { worker: string; token: string } | null {
  const idx = raw.indexOf('worker=');
  if (idx < 0) return null;
  const params = new URLSearchParams(raw.slice(idx));
  const worker = (params.get('worker') || '').trim();
  if (!worker) return null;
  return { worker, token: (params.get('token') || '').trim() };
}

function buildXtreamGetUrl(serverRaw: string, username: string, password: string): string | null {
  let base = serverRaw.trim();
  if (!base || !username.trim() || !password.trim()) return null;
  if (!/^https?:\/\//i.test(base)) {
    base = `http://${base}`;
  }
  try {
    const parsed = new URL(base);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/get\.php$/i, '');
    const params = new URLSearchParams({
      username: username.trim(),
      password: password.trim(),
      type: 'm3u_plus',
      output: 'ts',
    });
    return `${parsed.origin}${cleanPath}/get.php?${params.toString()}`;
  } catch {
    return null;
  }
}

function formatSendError(err: unknown): string {
  if (err instanceof PairingTimeoutError) {
    return tr('sendTimeout');
  }
  return tr('sendFail', { error: err instanceof Error ? err.message : String(err) });
}

let alreadySent = false;

function renderSuccess(root: HTMLElement, titleKey: StringKey, descKey: StringKey) {
  alreadySent = true;
  root.replaceChildren(
    el('section', { class: 'pair-card pair-card--success' }, [
      el('div', { class: 'pair-success-icon', 'aria-hidden': 'true' }, ['✓']),
      el('h1', {}, [tr(titleKey)]),
      el('p', {}, [tr(descKey)]),
    ])
  );
}

function renderError(root: HTMLElement, message: string, showOpenApp = false) {
  const cardChildren: Array<Node | string> = [el('p', {}, [message])];
  if (showOpenApp) {
    cardChildren.push(
      el('a', { class: 'pair-btn pair-btn--primary', href: '../' }, [tr('openApp')])
    );
  }
  root.replaceChildren(
    el('header', { class: 'pair-header' }, [
      el('div', { class: 'pair-brand' }, ['Tesla Player']),
      el('h1', {}, [tr('invalidTitle')]),
    ]),
    el('section', { class: 'pair-card pair-card--error' }, cardChildren)
  );
}

function renderIptv(root: HTMLElement, session: PairingSession) {
  document.title = `Tesla Player — ${tr('iptvTitle')}`;

  // --- Card 1: Direct M3U / M3U8 / Xtream URL ---
  const urlInput = el('textarea', {
    id: 'pair-iptv-url',
    rows: '3',
    inputmode: 'url',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: tr('iptvUrlPlaceholder'),
  });

  const message = el('p', { class: 'pair-message', role: 'status' });
  const setMessage = (text: string, kind: 'ok' | 'warn' | 'error' | 'info') => {
    message.textContent = text;
    message.className = `pair-message pair-message--${kind}`;
  };

  const sendBtn = el('button', { type: 'button', class: 'pair-btn pair-btn--primary' }, [
    tr('iptvSend'),
  ]);

  const sendPlaylistUrl = async (rawUrl: string, button: HTMLButtonElement, idleLabel: string) => {
    const cleaned = rawUrl.trim();
    if (!isAcceptablePlaylistUrl(cleaned)) {
      setMessage(tr('iptvInvalidUrl'), 'error');
      return;
    }
    button.disabled = true;
    button.textContent = tr('sending');
    setMessage('', 'info');
    try {
      await publishIptvPairingPayload(session, {
        playlistUrl: cleaned,
        source: 'phone-web',
      });
      renderSuccess(root, 'iptvSuccessTitle', 'iptvSuccessDesc');
    } catch (err) {
      setMessage(formatSendError(err), 'error');
      button.disabled = false;
      button.textContent = idleLabel;
    }
  };

  sendBtn.addEventListener('click', () => {
    void sendPlaylistUrl(urlInput.value, sendBtn, tr('iptvSend'));
  });

  const urlCard = el('section', { class: 'pair-card' }, [
    el('h2', {}, ['📺 ', tr('iptvUrlCardTitle')]),
    el('label', { for: 'pair-iptv-url' }, [tr('iptvUrlLabel')]),
    urlInput,
    message,
    sendBtn,
  ]);

  // --- Card 2: Optional Xtream Server + Username + Password builder ---
  const xtreamServer = el('input', {
    type: 'url',
    id: 'pair-xtream-server',
    inputmode: 'url',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: tr('iptvXtreamServerPlaceholder'),
  });
  const xtreamUser = el('input', {
    type: 'text',
    id: 'pair-xtream-user',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
  });
  const xtreamPass = el('input', {
    type: 'password',
    id: 'pair-xtream-pass',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
  });
  const togglePass = el(
    'button',
    { type: 'button', class: 'pair-btn pair-btn--ghost pair-btn--small' },
    [tr('showToken')]
  );
  togglePass.addEventListener('click', () => {
    const show = xtreamPass.type === 'password';
    xtreamPass.type = show ? 'text' : 'password';
    togglePass.textContent = show ? tr('hideToken') : tr('showToken');
  });

  const xtreamMsg = el('p', { class: 'pair-message', role: 'status' });
  const xtreamSendBtn = el('button', { type: 'button', class: 'pair-btn pair-btn--primary' }, [
    tr('iptvXtreamSend'),
  ]);
  xtreamSendBtn.addEventListener('click', async () => {
    const built = buildXtreamGetUrl(xtreamServer.value, xtreamUser.value, xtreamPass.value);
    if (!built) {
      xtreamMsg.textContent = tr('iptvXtreamMissing');
      xtreamMsg.className = 'pair-message pair-message--error';
      return;
    }
    urlInput.value = built;
    xtreamMsg.textContent = '';
    xtreamSendBtn.disabled = true;
    xtreamSendBtn.textContent = tr('sending');
    try {
      await publishIptvPairingPayload(session, {
        playlistUrl: built,
        source: 'phone-web-xtream',
      });
      renderSuccess(root, 'iptvSuccessTitle', 'iptvSuccessDesc');
    } catch (err) {
      xtreamMsg.textContent = formatSendError(err);
      xtreamMsg.className = 'pair-message pair-message--error';
      xtreamSendBtn.disabled = false;
      xtreamSendBtn.textContent = tr('iptvXtreamSend');
    }
  });

  const xtreamDetails = el('details', { class: 'pair-card pair-details' }, [
    el('summary', { class: 'pair-details-summary' }, [tr('iptvXtreamToggle')]),
    el('div', { class: 'pair-details-body' }, [
      el('p', { class: 'pair-muted' }, [tr('iptvXtreamDesc')]),
      el('label', { for: 'pair-xtream-server' }, [tr('iptvXtreamServerLabel')]),
      xtreamServer,
      el('label', { for: 'pair-xtream-user' }, [tr('iptvXtreamUserLabel')]),
      xtreamUser,
      el('label', { for: 'pair-xtream-pass' }, [tr('iptvXtreamPassLabel')]),
      el('div', { class: 'pair-row' }, [xtreamPass, togglePass]),
      xtreamMsg,
      xtreamSendBtn,
    ]),
  ]);

  root.replaceChildren(
    el('header', { class: 'pair-header' }, [
      el('div', { class: 'pair-brand' }, ['Tesla Player · IPTV']),
      el('h1', {}, [tr('iptvTitle')]),
      el('p', { class: 'pair-muted' }, [tr('iptvSubtitle')]),
    ]),
    urlCard,
    xtreamDetails,
    el('p', { class: 'pair-privacy' }, ['🔒 ', tr('privacy')])
  );
}

/** Extracts a `*.apps.googleusercontent.com` Client ID if the user pastes JSON or quoted text. */
function extractGoogleClientId(raw: string): string {
  const match = raw.match(/[A-Za-z0-9._-]+\.apps\.googleusercontent\.com/i);
  if (match) return match[0];
  return raw.trim().replace(/^["']+|["']+$/g, '');
}

function renderOauth(root: HTMLElement, session: PairingSession) {
  document.title = `Tesla Player — ${tr('oauthTitle')}`;

  const clientIdInput = el('textarea', {
    id: 'pair-oauth-client-id',
    rows: '3',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: tr('oauthClientIdPlaceholder'),
  });

  const message = el('p', { class: 'pair-message', role: 'status' });
  const setMessage = (text: string, kind: 'ok' | 'warn' | 'error' | 'info') => {
    message.textContent = text;
    message.className = `pair-message pair-message--${kind}`;
  };

  const applyClientIdExtract = () => {
    const extracted = extractGoogleClientId(clientIdInput.value);
    if (extracted && extracted !== clientIdInput.value) {
      clientIdInput.value = extracted;
    }
  };
  clientIdInput.addEventListener('paste', () => window.setTimeout(applyClientIdExtract, 0));

  const sendBtn = el('button', { type: 'button', class: 'pair-btn pair-btn--primary' }, [
    tr('oauthSend'),
  ]);

  const submitClientId = async () => {
    const cleaned = extractGoogleClientId(clientIdInput.value);
    clientIdInput.value = cleaned;
    if (!isAcceptableOauthClientId(cleaned)) {
      setMessage(tr('oauthInvalidClientId'), 'error');
      return;
    }
    sendBtn.disabled = true;
    sendBtn.textContent = tr('sending');
    setMessage('', 'info');
    try {
      await publishOauthPairingPayload(session, {
        clientId: cleaned,
        source: 'phone-web',
      });
      renderSuccess(root, 'oauthSuccessTitle', 'oauthSuccessDesc');
    } catch (err) {
      setMessage(formatSendError(err), 'error');
      sendBtn.disabled = false;
      sendBtn.textContent = tr('oauthSend');
    }
  };

  sendBtn.addEventListener('click', () => {
    void submitClientId();
  });
  clientIdInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitClientId();
    }
  });

  const oauthCard = el('section', { class: 'pair-card' }, [
    el('h2', {}, ['🔑 ', tr('oauthCardTitle')]),
    el('p', { class: 'pair-muted' }, [tr('oauthCardDesc')]),
    el('label', { for: 'pair-oauth-client-id' }, [tr('oauthClientIdLabel')]),
    clientIdInput,
    message,
    sendBtn,
  ]);

  root.replaceChildren(
    el('header', { class: 'pair-header' }, [
      el('div', { class: 'pair-brand' }, ['Tesla Player · Google OAuth']),
      el('h1', {}, [tr('oauthTitle')]),
      el('p', { class: 'pair-muted' }, [tr('oauthSubtitle')]),
    ]),
    oauthCard,
    el('p', { class: 'pair-privacy' }, ['🔒 ', tr('privacy')])
  );
}

function renderWorker(root: HTMLElement, session: PairingSession, rawFragment: string) {
  document.title = `Tesla Player — ${tr('title')}`;
  const noApp = new URLSearchParams(rawFragment).get('noapp') === '1';

  // --- Card A: Android app ---
  const appCard = el('section', { class: 'pair-card' }, [
    el('h2', {}, ['📱 ', tr('appTitle')]),
    el('p', { class: 'pair-muted' }, [tr('appDesc')]),
  ]);
  if (noApp) {
    appCard.append(
      el('p', { class: 'pair-warn' }, [tr('appMissing')]),
      el('a', { class: 'pair-link', href: ANDROID_INSTALL_GUIDE, target: '_blank', rel: 'noopener' }, [
        tr('appInstall'),
        ' ↗',
      ])
    );
  }
  if (isAndroid()) {
    appCard.append(
      el('a', { class: 'pair-btn pair-btn--primary', href: buildAndroidIntentUrl(session, rawFragment) }, [
        tr('appButton'),
      ])
    );
  } else {
    appCard.append(el('p', { class: 'pair-muted' }, [tr('appNotAndroid')]));
  }

  // --- Card B: manual / other worker ---
  const urlInput = el('input', {
    type: 'url',
    id: 'pair-url',
    inputmode: 'url',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: tr('urlPlaceholder'),
  });
  const tokenInput = el('input', {
    type: 'password',
    id: 'pair-token',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    placeholder: tr('tokenPlaceholder'),
  });
  const toggleToken = el('button', { type: 'button', class: 'pair-btn pair-btn--ghost pair-btn--small' }, [
    tr('showToken'),
  ]);
  toggleToken.addEventListener('click', () => {
    const show = tokenInput.type === 'password';
    tokenInput.type = show ? 'text' : 'password';
    toggleToken.textContent = show ? tr('hideToken') : tr('showToken');
  });

  const message = el('p', { class: 'pair-message', role: 'status' });
  const setMessage = (text: string, kind: 'ok' | 'warn' | 'error' | 'info') => {
    message.textContent = text;
    message.className = `pair-message pair-message--${kind}`;
  };

  const applyMagicLink = () => {
    const parsed = extractMagicLink(urlInput.value);
    if (parsed) {
      urlInput.value = parsed.worker;
      if (parsed.token) tokenInput.value = parsed.token;
    }
  };
  urlInput.addEventListener('input', applyMagicLink);
  urlInput.addEventListener('paste', () => window.setTimeout(applyMagicLink, 0));

  const testBtn = el('button', { type: 'button', class: 'pair-btn pair-btn--ghost' }, [tr('test')]);
  const sendBtn = el('button', { type: 'button', class: 'pair-btn pair-btn--primary' }, [tr('send')]);

  testBtn.addEventListener('click', async () => {
    const url = normalizeWorkerUrl(urlInput.value);
    if (!isAcceptableWorkerUrl(url)) {
      setMessage(tr('invalidUrl'), 'error');
      return;
    }
    testBtn.disabled = true;
    testBtn.textContent = tr('testing');
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 8000);
      const res = await fetch(`${url}/health`, { cache: 'no-store', signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setMessage(tr('testOk'), 'ok');
    } catch (err) {
      setMessage(tr('testFail', { url, error: err instanceof Error ? err.message : String(err) }), 'warn');
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = tr('test');
    }
  });

  sendBtn.addEventListener('click', async () => {
    const url = normalizeWorkerUrl(urlInput.value);
    const token = tokenInput.value.trim();
    if (!isAcceptableWorkerUrl(url)) {
      setMessage(tr('invalidUrl'), 'error');
      return;
    }
    if (!token) {
      setMessage(tr('missingToken'), 'error');
      return;
    }
    sendBtn.disabled = true;
    sendBtn.textContent = tr('sending');
    try {
      await publishPairingPayload(session, { worker: url, token, source: 'phone-web' });
      renderSuccess(root, 'successTitle', 'successDesc');
    } catch (err) {
      setMessage(formatSendError(err), 'error');
      sendBtn.disabled = false;
      sendBtn.textContent = tr('send');
    }
  });

  const manualCard = el('section', { class: 'pair-card' }, [
    el('h2', {}, ['🛜 ', tr('manualTitle')]),
    el('p', { class: 'pair-muted' }, [tr('manualDesc')]),
    el('label', { for: 'pair-url' }, [tr('urlLabel')]),
    urlInput,
    el('label', { for: 'pair-token' }, [tr('tokenLabel')]),
    el('div', { class: 'pair-row' }, [tokenInput, toggleToken]),
    message,
    el('div', { class: 'pair-actions' }, [testBtn, sendBtn]),
    el('a', { class: 'pair-link', href: WORKER_GUIDE, target: '_blank', rel: 'noopener' }, [tr('guide'), ' ↗']),
  ]);

  root.replaceChildren(
    el('header', { class: 'pair-header' }, [
      el('div', { class: 'pair-brand' }, ['Tesla Player · Worker']),
      el('h1', {}, [tr('title')]),
      el('p', { class: 'pair-muted' }, [tr('subtitle')]),
    ]),
    appCard,
    manualCard,
    el('p', { class: 'pair-privacy' }, ['🔒 ', tr('privacy')])
  );
}

function main() {
  if (alreadySent) return;
  const root = document.getElementById('pair-root');
  if (!root) return;

  if (!isPairingSupported()) {
    renderError(root, tr('unsupported'));
    return;
  }
  const rawFragment = window.location.hash.replace(/^#/, '');
  const session = parsePairingParams(rawFragment);
  if (!session) {
    renderError(root, tr('invalid'), true);
    return;
  }
  if (session.mode === 'iptv') {
    renderIptv(root, session);
  } else if (session.mode === 'oauth') {
    renderOauth(root, session);
  } else {
    renderWorker(root, session, rawFragment);
  }
}

main();
// Chrome's intent:// browser_fallback_url appends `&noapp=1` to the hash on the same page.
window.addEventListener('hashchange', main);
