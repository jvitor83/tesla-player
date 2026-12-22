/**
 * Phone-side pairing page (opened by scanning the QR code shown on the Tesla).
 *
 * Two ways to deliver the Worker settings to the waiting Tesla screen:
 *  A) Android "Tesla Worker" app installed: hand the session over to the app via an
 *     `intent://` link; the app encrypts and sends its own URL + token.
 *  B) Any other worker (router / Docker / Cloudflare): type (or paste the magic link)
 *     on the phone and send from this page.
 *
 * The pairing key lives only in the URL fragment and in memory; the relay sees ciphertext.
 */
import './pair.css';
import {
  buildPairingFragment,
  isAcceptableWorkerUrl,
  isPairingSupported,
  normalizeWorkerUrl,
  parsePairingParams,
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
    title: 'Send Worker settings to the Tesla',
    subtitle: 'Your Tesla screen is waiting. Choose how to send the Worker URL + token:',
    invalid:
      'Invalid or incomplete pairing link. On the Tesla, open the Worker settings and generate a new QR code.',
    unsupported:
      'This browser does not support the required encryption (WebCrypto). Open the link in Chrome or Safari.',
    appTitle: 'I use the Tesla Worker app (Android Hotspot)',
    appDesc:
      'The app sends its own HTTPS address and token to the Tesla automatically. Finish the app wizard first ("all green").',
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
    testFail: 'Could not reach {url}/health from this phone. It may still work from the Tesla network (e.g. Hotspot/LAN only). Error: {error}',
    send: 'Send to the Tesla',
    sending: 'Sending (encrypted)...',
    invalidUrl: 'Enter a valid HTTPS URL (the Tesla page is HTTPS, so http:// would be blocked).',
    missingToken: 'Enter the access token.',
    sendFail: 'Failed to send through the relay: {error}. Check the phone internet connection and try again.',
    successTitle: 'Sent! Look at the Tesla screen.',
    successDesc:
      'The Tesla received the Worker settings (end-to-end encrypted) and is already configured. You can close this page.',
    privacy:
      'Privacy: the encryption key exists only in this QR link. The relay (ntfy.sh) only carries ciphertext and the token never appears in any server URL.',
    guide: 'Worker documentation',
  },
  pt: {
    title: 'Enviar configuração do Worker para o Tesla',
    subtitle: 'A tela do Tesla está aguardando. Escolha como enviar a URL + token do Worker:',
    invalid:
      'Link de pareamento inválido ou incompleto. No Tesla, abra as configurações do Worker e gere um novo QR Code.',
    unsupported:
      'Este navegador não suporta a criptografia necessária (WebCrypto). Abra o link no Chrome ou Safari.',
    appTitle: 'Uso o app Tesla Worker (Hotspot Android)',
    appDesc:
      'O app envia o próprio endereço HTTPS e o token para o Tesla automaticamente. Conclua antes o assistente do app ("tudo verde").',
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
    testFail: 'Não foi possível acessar {url}/health a partir deste celular. Pode funcionar mesmo assim na rede do Tesla (ex.: só no Hotspot/LAN). Erro: {error}',
    send: 'Enviar para o Tesla',
    sending: 'Enviando (criptografado)...',
    invalidUrl: 'Informe uma URL HTTPS válida (a página do Tesla é HTTPS, então http:// seria bloqueado).',
    missingToken: 'Informe o token de acesso.',
    sendFail: 'Falha ao enviar pelo relay: {error}. Verifique a internet do celular e tente de novo.',
    successTitle: 'Enviado! Olhe a tela do Tesla.',
    successDesc:
      'O Tesla recebeu a configuração do Worker (criptografada ponta a ponta) e já está configurado. Pode fechar esta página.',
    privacy:
      'Privacidade: a chave de criptografia existe só neste link do QR. O relay (ntfy.sh) só transporta dados cifrados e o token nunca aparece em URL de servidor.',
    guide: 'Documentação do Worker',
  },
  es: {
    title: 'Enviar la configuración del Worker al Tesla',
    subtitle: 'La pantalla del Tesla está esperando. Elige cómo enviar la URL + token del Worker:',
    invalid:
      'Enlace de emparejamiento inválido o incompleto. En el Tesla, abre la configuración del Worker y genera un nuevo código QR.',
    unsupported:
      'Este navegador no soporta el cifrado necesario (WebCrypto). Abre el enlace en Chrome o Safari.',
    appTitle: 'Uso la app Tesla Worker (Hotspot Android)',
    appDesc:
      'La app envía su propia dirección HTTPS y el token al Tesla automáticamente. Completa antes el asistente de la app ("todo verde").',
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
    testFail: 'No se pudo acceder a {url}/health desde este móvil. Puede funcionar igualmente en la red del Tesla (p. ej. solo Hotspot/LAN). Error: {error}',
    send: 'Enviar al Tesla',
    sending: 'Enviando (cifrado)...',
    invalidUrl: 'Introduce una URL HTTPS válida (la página del Tesla es HTTPS, así que http:// sería bloqueado).',
    missingToken: 'Introduce el token de acceso.',
    sendFail: 'Error al enviar por el relay: {error}. Revisa la conexión del móvil e inténtalo de nuevo.',
    successTitle: '¡Enviado! Mira la pantalla del Tesla.',
    successDesc:
      'El Tesla recibió la configuración del Worker (cifrada de extremo a extremo) y ya está configurado. Puedes cerrar esta página.',
    privacy:
      'Privacidad: la clave de cifrado existe solo en este enlace del QR. El relay (ntfy.sh) solo transporta datos cifrados y el token nunca aparece en una URL de servidor.',
    guide: 'Documentación del Worker',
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

let alreadySent = false;

function renderSuccess(root: HTMLElement) {
  alreadySent = true;
  root.replaceChildren(
    el('section', { class: 'pair-card pair-card--success' }, [
      el('div', { class: 'pair-success-icon', 'aria-hidden': 'true' }, ['✓']),
      el('h1', {}, [tr('successTitle')]),
      el('p', {}, [tr('successDesc')]),
    ])
  );
}

function renderError(root: HTMLElement, message: string) {
  root.replaceChildren(
    el('header', { class: 'pair-header' }, [el('h1', {}, [tr('title')])]),
    el('section', { class: 'pair-card pair-card--error' }, [el('p', {}, [message])])
  );
}

function render(root: HTMLElement, session: PairingSession, rawFragment: string) {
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
      renderSuccess(root);
    } catch (err) {
      setMessage(tr('sendFail', { error: err instanceof Error ? err.message : String(err) }), 'error');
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
  document.title = `Tesla Player — ${tr('title')}`;

  if (!isPairingSupported()) {
    renderError(root, tr('unsupported'));
    return;
  }
  const rawFragment = window.location.hash.replace(/^#/, '');
  const session = parsePairingParams(rawFragment);
  if (!session) {
    renderError(root, tr('invalid'));
    return;
  }
  render(root, session, rawFragment);
}

main();
// Chrome's intent:// browser_fallback_url appends `&noapp=1` to the hash on the same page.
window.addEventListener('hashchange', main);
