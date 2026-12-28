import type { TranslationKey } from './en';

export const es: Record<TranslationKey, string> = {
  // App / Common
  'app.documentTitle': 'Tesla Play Center — Centro Multimedia Automotriz',
  'app.close': 'Cerrar',
  'app.cancel': 'Cancelar',
  'app.save': 'Guardar',
  'app.remove': 'Eliminar',
  'app.clear': 'Limpiar',
  'app.back': 'Volver',
  'app.retry': 'Reintentar',
  'app.copy': 'Copiar',
  'app.copied': '¡Copiado!',
  'app.optional': 'Opcional',
  'app.required': 'Obligatorio',
  'app.defaultBadge': 'Predeterminado',
  'app.lastPlayback': 'Última Reproducción',

  // Left Navigation Dock
  'dock.ariaLabel': 'Menú Lateral Fijo (Dock Automotriz)',
  'dock.youtube': 'YouTube',
  'dock.iptv': 'IPTV',
  'dock.settings': 'Ajustes',
  'dock.settingsTooltip': 'Abrir configuración de la aplicación e idioma',
  'dock.disclaimerText': 'NO VEAS AL CONDUCIR',
  'dock.disclaimerTooltip':
    'Ver videos mientras conduces está prohibido en muchos países. Úsalo solo estacionado o como pasajero.',

  // Driving-while-watching Disclaimer Modal
  'disclaimer.title': 'Aviso Legal: No veas contenido mientras conduces',
  'disclaimer.p1':
    'Ver videos, televisión o cualquier contenido en pantalla mientras el vehículo está en movimiento está prohibido por la ley en muchos países y regiones (como Estados Unidos, la Unión Europea, Brasil y otros), y puede resultar en multas, pérdida de puntos o licencia y responsabilidad civil y penal en caso de accidente.',
  'disclaimer.p2':
    'Esta aplicación está diseñada para usarse únicamente con el vehículo ESTACIONADO (freno de estacionamiento activado) o por los pasajeros. El conductor nunca debe mirar ni interactuar con la pantalla durante la conducción.',
  'disclaimer.p3':
    'Eres el único responsable de conocer y cumplir las leyes de tránsito del lugar donde conduzcas. Los desarrolladores de esta aplicación no asumen ninguna responsabilidad por el uso indebido, infracciones, daños, lesiones o accidentes derivados del uso durante la conducción.',
  'disclaimer.checkbox':
    'He leído y acepto: no veré contenido mientras conduzco y asumo toda la responsabilidad por el uso de esta aplicación.',
  'disclaimer.acceptBtn': 'Aceptar y continuar',
  'disclaimer.viewCloseBtn': 'Cerrar aviso',

  // Configuration / Settings Page
  'settings.ariaLabel': 'Configuración de la Aplicación',
  'settings.eyebrow': 'CONFIGURACIÓN',
  'settings.title': 'Configuración de la Aplicación',
  'settings.subtitle':
    'Configura el idioma de la interfaz, el Stream Worker Gateway, la sincronización con tu cuenta de Google, las credenciales en la nube y el aviso legal.',
  'settings.backToPlayer': 'Volver al Reproductor',

  'settings.language.title': 'Idioma',
  'settings.language.subtitle':
    'Inglés es el idioma predeterminado. Al iniciar sesión con Google, el idioma de tu cuenta de Google se aplica automáticamente si es compatible.',
  'settings.language.currentSourceLabel': 'Origen del idioma actual:',
  'settings.language.sourceDefault': 'Predeterminado (Inglés)',
  'settings.language.sourceGoogle': 'Sincronizado desde la Cuenta de Google ({locale})',
  'settings.language.sourceManual': 'Seleccionado manualmente en Ajustes',
  'settings.language.googleSignedInWithLocale':
    'Conectado como **{name}** · Idioma detectado en la Cuenta de Google: `{locale}` ({mapped}).',
  'settings.language.googleSignedInUnsupportedLocale':
    'Conectado como **{name}** · El idioma `{locale}` de la Cuenta de Google aún no es compatible — se mantiene el predeterminado (Inglés).',
  'settings.language.googleSignedInNoLocale':
    'Conectado como **{name}** · Tu Cuenta de Google no informó una preferencia de idioma — se mantiene el predeterminado (Inglés).',
  'settings.language.googleSignedOut':
    'Inicia sesión con tu Cuenta de Google en YouTube para aplicar automáticamente el idioma de tu cuenta (cuando esté disponible).',
  'settings.language.useGoogleBtn': 'Usar idioma de la Cuenta de Google ({language})',
  'settings.language.resetDefaultBtn': 'Restablecer predeterminado (Inglés)',

  'settings.worker.title': 'Stream Worker Gateway (YouTube e IPTV)',
  'settings.worker.subtitle':
    'Configura la URL y el token de acceso del Stream Worker compartido para YouTube y proxy CORS / HTTP de canales IPTV.',
  'settings.worker.statusActive': 'URL del Worker activo: `{url}`',
  'settings.worker.statusMissing':
    'Aún no configurado (usando conexión directa / respaldo público).',
  'settings.worker.tokenConfigured': 'Token de Acceso (Bearer Auth): **Configurado**',
  'settings.worker.tokenNotSet': 'Token de Acceso (Bearer Auth): **No definido**',
  'settings.worker.modalDesc':
    'Configura la URL y el token de acceso de tu Stream Worker (`worker/server.py`, app Android o Docker) para YouTube e IPTV (`/iptv/proxy`). También puedes configurarlo en 1 clic abriendo `#worker=URL&token=TU_TOKEN` en el navegador de Tesla.',

  'settings.cloud.title': 'Google Cloud y YouTube OAuth 2.0',
  'settings.cloud.subtitle':
    'Administra tu Client ID OAuth 2.0, clave opcional de YouTube Data API v3 y la guía paso a paso.',
  'settings.cloud.statusConnected': 'Conectado como **{name}**',
  'settings.cloud.statusConfigured': 'Client ID OAuth configurado (sin sesión activa)',
  'settings.cloud.statusMissing': 'Client ID OAuth aún no configurado',
  'settings.cloud.openBtn': 'Abrir Configuración de Google Cloud',

  'settings.legal.title': 'Registro del Aviso de Seguridad',
  'settings.legal.subtitle':
    'Registro local de aceptación del aviso legal sobre no ver videos al conducir.',
  'settings.legal.acceptedAt':
    'Aceptado el **{date}** (v{version}, idioma: `{language}`).',
  'settings.legal.notAccepted': 'Aún no aceptado.',
  'settings.legal.readBtn': 'Leer Aviso Legal',

  // MediaSeekBar
  'seekbar.defaultAriaLabel': 'Barra de progreso del video',
  'seekbar.valueText': '{current} de {duration}',
  'seekbar.seeking': 'Buscando...',

  // YouTube Module Panel
  'yt.panel.ariaLabel': 'Navegador YouTube Data API v3',
  'yt.search.placeholder': 'Buscar video o pegar enlace...',
  'yt.search.ariaLabel': 'Buscar videos o pegar URL de YouTube',
  'yt.search.button': 'Buscar',
  'yt.account.switchTooltip': 'Cambiar o agregar cuenta de YouTube',
  'yt.account.renewing': 'Renovando...',
  'yt.account.count': '{count} cuentas',
  'yt.account.switchLabel': 'Cambiar cuenta',
  'yt.account.syncTooltip': 'Actualizar feed, playlists y Biblioteca vía YouTube Data API v3',
  'yt.account.selectTooltip': 'Seleccionar una cuenta guardada de YouTube o agregar otra',
  'yt.account.accountsBtn': 'Cuentas ({count})',
  'yt.account.loginTooltip': 'Iniciar sesión con Google Identity Services',
  'yt.account.loginBtn': 'Iniciar sesión',
  'yt.cloud.configTooltip': 'Configurar Client ID OAuth 2.0 y Clave de YouTube Data API v3',
  'yt.cloud.configAriaLabel': 'Configuración en la Nube',
  'yt.tabs.ariaLabel': 'Pestañas del Módulo YouTube',
  'yt.tabs.home': 'Inicio',
  'yt.tabs.playlists': 'Playlists ({count})',
  'yt.tabs.library': 'Biblioteca',
  'yt.tabs.subscriptions': 'Suscripciones',
  'yt.home.subscriptionFeed': 'Feed de Suscripciones',
  'yt.home.trending': 'Tendencias',
  'yt.home.searchResults': 'Resultados de Búsqueda',
  'yt.video.live': 'EN VIVO',
  'yt.video.playing': 'Reproduciendo',
  'yt.video.play': 'Reproducir',
  'yt.video.saveToPlaylistTitle': 'Agregar o quitar de playlist...',
  'yt.video.saveToPlaylistAria': 'Guardar "{title}" en playlist',
  'yt.playlists.videoCount': '{count} videos',
  'yt.playlists.playContinuous': 'Reproducir Cola Continua',
  'yt.playlists.newPlaylistBtn': 'Nueva Playlist',
  'yt.playlists.itemsEyebrow': 'ENDPOINT: playlistItems.list',
  'yt.playlists.itemsHeading': 'Elementos de "{title}"',
  'yt.playlists.playAll': 'Reproducir Todo',
  'yt.playlistModal.title': 'Guardar en playlist',
  'yt.playlistModal.createOnlyTitle': 'Crear nueva playlist',
  'yt.playlistModal.closeAria': 'Cerrar ventana de playlists',
  'yt.playlistModal.checking': 'Verificando playlists...',
  'yt.playlistModal.filterPlaceholder': 'Filtrar playlists...',
  'yt.playlistModal.empty':
    'Aún no tienes playlists en esta cuenta de YouTube.',
  'yt.playlistModal.noFilterMatches': 'Ninguna playlist coincide con "{query}".',
  'yt.playlistModal.signInRequired':
    'Inicia sesión con tu Cuenta de Google para agregar o quitar videos de tus playlists de YouTube.',
  'yt.playlistModal.signInBtn': 'Iniciar sesión con Google',
  'yt.playlistModal.writeScopeRequired':
    'Editar playlists requiere permiso de administración de YouTube (alcance `youtube`). Autoriza una vez para agregar, quitar o crear playlists.',
  'yt.playlistModal.authorizeWriteBtn': 'Autorizar edición de playlists',
  'yt.playlistModal.addedToast': 'Agregado a "{title}"',
  'yt.playlistModal.removedToast': 'Eliminado de "{title}"',
  'yt.playlistModal.createdAndSavedToast':
    'Playlist "{title}" creada y video agregado',
  'yt.playlistModal.createdToast': 'Playlist "{title}" creada',
  'yt.playlistModal.newBtn': '+ Nueva playlist',
  'yt.playlistModal.newTitleLabel': 'Título de la nueva playlist',
  'yt.playlistModal.newTitlePlaceholder': 'Ej.: Favoritas de Viaje',
  'yt.playlistModal.privacyLabel': 'Privacidad',
  'yt.playlistModal.privacyPrivate': 'Privada',
  'yt.playlistModal.privacyUnlisted': 'No listada',
  'yt.playlistModal.privacyPublic': 'Pública',
  'yt.playlistModal.createAndAddBtn': 'Crear y agregar',
  'yt.playlistModal.createBtn': 'Crear playlist',
  'yt.playlistModal.creatingBtn': 'Creando...',
  'yt.library.likedBtn': 'Videos que me gustan ({count})',
  'yt.library.historyBtn': 'Historial del Vehículo ({count})',
  'yt.library.clearHistory': 'Borrar Historial',
  'yt.library.likedTitle': 'Videos que me gustan',
  'yt.library.historyTitle': 'Historial Reciente',
  'yt.subscriptions.viewChannelVideos': 'Ver videos del canal →',
  'yt.accountsModal.title': 'Cuentas de YouTube',
  'yt.accountsModal.closeAria': 'Cerrar selector de cuentas',
  'yt.accountsModal.desc':
    'Selecciona una cuenta guardada para cambiar al instante (o reautenticar con 1 toque si la sesión expiró).',
  'yt.accountsModal.empty':
    'Aún no hay cuentas guardadas. Agrega tu primera Cuenta de Google abajo.',
  'yt.accountsModal.activeAutoRenew': 'Activa ahora • renovación automática',
  'yt.accountsModal.selectedTapRenew': 'Seleccionada • toca para renovar ahora',
  'yt.accountsModal.validInstant': 'Sesión válida • cambio instantáneo',
  'yt.accountsModal.expiredTapAuth': 'Sesión expirada • toca para autenticar',
  'yt.accountsModal.removeTitle': 'Eliminar a {name} de este vehículo',
  'yt.accountsModal.removeAria': 'Eliminar a {name}',
  'yt.accountsModal.signOut': 'Cerrar Sesión',
  'yt.accountsModal.addAccount': 'Agregar Cuenta',

  // YouTube Player Deck
  'yt.player.ariaLabel': 'Reproductor Integrado de YouTube',
  'yt.player.seekAria': 'Progreso del video de YouTube',
  'yt.player.minimizeAria': 'Minimizar video',
  'yt.player.maximizeAria': 'Maximizar video',
  'yt.player.minimizeTitle': 'Minimizar',
  'yt.player.maximizeTitle': 'Maximizar',
  'yt.player.repeatQueueAria': 'Repetición: Cola. Toca para cambiar a 1 pista',
  'yt.player.repeatQueueTitle': 'Repetición: Cola (lista completa)',
  'yt.player.repeatQueueLabel': 'Cola',
  'yt.player.repeatTrackAria': 'Repetición: 1 pista. Toca para desactivar',
  'yt.player.repeatTrackTitle': 'Repetición: 1 Pista',
  'yt.player.repeatTrackLabel': '1x',
  'yt.player.repeatOffAria': 'Repetición: Desactivada. Toca para repetir la cola',
  'yt.player.repeatOffTitle': 'Repetición: Desactivada',
  'yt.player.repeatQueueStatus': 'Repetición de cola activada (reinicia al final)',
  'yt.player.repeatTrackStatus': 'Repetición de 1 pista activada (repite el video actual)',
  'yt.player.repeatOffStatus': 'Repetición desactivada (avanza hasta el final de la cola)',
  'yt.player.prevAria': 'Video anterior de la playlist',
  'yt.player.prevTitle': 'Video Anterior',
  'yt.player.pauseAria': 'Pausar video',
  'yt.player.playAria': 'Reproducir video',
  'yt.player.pauseTitle': 'Pausar',
  'yt.player.playTitle': 'Reproducir',
  'yt.player.nextAria': 'Siguiente video de la playlist',
  'yt.player.nextTitle': 'Siguiente Video',
  'yt.player.queueAria': 'Mostrar cola de reproducción',
  'yt.player.queueTitle': 'Cola de la Playlist',
  'yt.player.openExternalTitle': 'Abrir video en YouTube en una nueva pestaña',
  'yt.player.workerTitle': 'Configurar Stream Worker Gateway (URL y Token de Acceso)',
  'yt.player.workerActive': 'Worker Activo',
  'yt.player.workerInactive': 'Stream Worker',
  'yt.player.queueHeading': 'Cola de Reproducción: {title}',
  'yt.player.currentSelection': 'Selección Actual',
  'yt.player.closeQueue': 'Cerrar Cola',
  'yt.workerModal.title': 'Stream Worker Gateway',
  'yt.workerModal.desc':
    'Configura la URL y el token de acceso de tu Worker Python (ej.: Asuswrt-Merlin / Tailscale). También puedes configurarlo todo en 1 clic abriendo `#worker=URL&token=TU_TOKEN` en el navegador del Tesla.',
  'yt.workerModal.urlLabel': 'URL del Worker:',
  'yt.workerModal.urlPlaceholder': 'https://tu-router.ts.net',
  'yt.workerModal.tokenLabel': 'Token de Acceso (Bearer Auth):',
  'yt.workerModal.tokenPlaceholder': 'Contenido de /opt/etc/tesla-worker/.token',
  'yt.workerModal.hint':
    'Consulta `worker/README.md` para generar el token en Asuswrt-Merlin y usar el enlace mágico `#worker=...&token=...`.',
  'yt.workerModal.copyMagicLinkTitle':
    'Copia un enlace con #worker=...&token=... que configura el Tesla automáticamente sin escribir',
  'yt.workerModal.linkCopied': '¡Enlace Copiado!',
  'yt.workerModal.copyLink': 'Copiar Enlace (#)',
  'yt.workerModal.saveAndConnect': 'Guardar y Conectar',

  // Worker pairing via QR code
  'pairing.start':
    'Configurar desde el móvil (código QR)',
  'pairing.startHint':
    'Sin escribir en la pantalla del coche: escanea un código QR con el móvil y envía la URL + token del Worker desde allí.',
  'pairing.scanTitle':
    'Escanea con la cámara del móvil',
  'pairing.step1':
    'Apunta la cámara del móvil al código QR y abre el enlace.',
  'pairing.step2':
    'Android con la app Tesla Worker: toca "Abrir en la app" y envía. Worker en router/Docker/Cloudflare: completa URL + token en la página del móvil.',
  'pairing.step3':
    '¡Listo! Esta pantalla recibe la configuración automáticamente.',
  'pairing.statusConnecting':
    'Conectando al relay de emparejamiento...',
  'pairing.statusListening':
    'Esperando el móvil...',
  'pairing.statusReconnecting':
    'Reconectando al relay (sigue esperando)...',
  'pairing.statusError':
    'Relay no disponible. Genera un nuevo código QR.',
  'pairing.privacy':
    'Cifrado de extremo a extremo: la clave existe solo dentro del QR; el relay (ppng.io) solo retransmite datos cifrados sin guardar nada. Válido por 30 minutos.',
  'pairing.newQr':
    'Nuevo código QR',
  'pairing.expired':
    'Este código QR expiró. Genera uno nuevo para continuar.',
  'pairing.successTitle':
    '¡Worker recibido del móvil y guardado!',
  'pairing.successHint':
    'Configuración aplicada. Ya puedes cerrar esta ventana.',

  // App-level YouTube status banners & API strings
  'yt.status.syncing':
    'Sincronizando feed de suscripciones, playlists y Videos que me gustan vía YouTube Data API v3...',
  'yt.status.tokenExpiredRenewing':
    'Token expirado. Renovando autenticación automáticamente...',
  'yt.status.syncedWithFeed':
    'Cuenta sincronizada: {count} videos recientes de tus suscripciones en Inicio.',
  'yt.status.syncedGeneric':
    'Cuenta de Google sincronizada con éxito vía YouTube Data API v3.',
  'yt.status.apiQueryFailed': 'Error al consultar YouTube Data API v3',
  'yt.status.missingClientId':
    'Ingresa tu Google OAuth 2.0 Client ID abajo para iniciar el flujo Google Identity Services.',
  'yt.status.waitingGsi':
    'Esperando el script Google Identity Services (accounts.google.com/gsi/client). Verifica la conexión HTTPS.',
  'yt.status.sessionExpiredTapTop':
    'La sesión de Google expiró. Toca tu cuenta arriba para reconectar.',
  'yt.status.oauthError': 'Error OAuth 2.0: {detail}',
  'yt.status.accessDenied': 'Acceso denegado',
  'yt.status.oauthPopupInterrupted': 'Ventana OAuth interrumpida: {detail}',
  'yt.status.checkAuthorizedOrigin': 'Verifica el origen autorizado',
  'yt.status.renewingForAccount': 'Renovando sesión de Google para {name}...',
  'yt.status.loggedOut':
    'Sesión cerrada. Tus cuentas siguen guardadas en el selector.',
  'yt.status.accountRemoved': 'Cuenta "{name}" eliminada de este vehículo.',
  'yt.status.loadingPlaylist': 'Cargando playlistItems.list para "{title}"...',
  'yt.status.playlistQueryError': 'Error al consultar playlistItems.list',
  'yt.status.trendingRequiresAuth':
    'Inicia sesión con Google OAuth o configura una YouTube API Key para cargar videos en Tendencias.',
  'yt.status.loadingTrending': 'Cargando videos en Tendencias de YouTube...',
  'yt.status.trendingEmpty': 'No se devolvieron videos en Tendencias por ahora.',
  'yt.status.trendingError': 'Error al cargar videos en Tendencias.',
  'yt.status.directVideoTitle': 'Video Directo de YouTube ({id})',
  'yt.status.directVideoChannel': 'Carga Directa de YouTube',
  'yt.status.directVideoQueue': 'Enlace Directo',
  'yt.status.playingDirectVideo': 'Reproduciendo video directo ({id}).',
  'yt.status.searchingApi': 'Buscando "{query}" en YouTube Data API v3...',
  'yt.status.searchApiFallback':
    'Error en la búsqueda de la API. Mostrando catálogo local filtrado.',
  'yt.status.searchLocalCount':
    'Mostrando {count} resultado(s) del catálogo integrado. Conecta Google OAuth o una API Key para buscar en todo YouTube.',
  'yt.status.searchTip':
    'Consejo: Pega cualquier enlace o ID de video de YouTube en la búsqueda para reproducirlo al instante, o configura tu API Key en Ajustes.',
  'yt.status.loadingChannelUploads': 'Cargando videos de {title}...',

  // YouTube API service strings
  'yt.api.now': 'ahora',
  'yt.api.minutesAgo': 'hace {count} min',
  'yt.api.hoursAgo': 'hace {count}h',
  'yt.api.daysAgo': 'hace {count}d',
  'yt.api.views': '{count} vistas',
  'yt.api.fallbackDriverName': 'Conductor Tesla (Cuenta Google)',
  'yt.api.fallbackUserName': 'Usuario de YouTube',
  'yt.api.untitledPlaylist': 'Playlist sin título',
  'yt.api.syncedPlaylistDesc': 'Playlist sincronizada vía YouTube Data API v3',
  'yt.api.myLibrary': 'Mi Biblioteca',
  'yt.api.untitledVideo': 'Video sin título',
  'yt.api.subscribedChannel': 'Canal Suscrito',
  'yt.api.trendingVideo': 'Video en Tendencias',
  'yt.api.youtubeVideo': 'Video de YouTube',
  'yt.api.errPlaylists': 'Error en playlists.list ({status}): {body}',
  'yt.api.errPlaylistItems': 'Error en playlistItems.list ({status}): {body}',
  'yt.api.errPlaylistInsert': 'No se pudo agregar a la playlist ({status}): {body}',
  'yt.api.errPlaylistDelete': 'No se pudo quitar de la playlist ({status}): {body}',
  'yt.api.errPlaylistCreate': 'No se pudo crear la playlist ({status}): {body}',
  'yt.api.errLiked': 'Error al cargar Videos que me gustan ({status}): {body}',
  'yt.api.errSubscriptions': 'Error en subscriptions.list ({status}): {body}',
  'yt.api.errTrending': 'Error al cargar videos en Tendencias ({status}): {body}',
  'yt.api.errSearch': 'Error en la búsqueda de YouTube Data API v3 ({status}): {body}',

  // LocalModeCanvasPlayer & CORS Stream Resolver
  'localPlayer.init': 'Inicializando MP4Box.js + TinyH264 WASM Web Worker...',
  'localPlayer.streaming':
    'Streaming YouTube ({videoId}) • MP4Box.js + WASM Worker -> {renderer} <canvas> @ 30fps + <audio>',
  'localPlayer.resumingAt': 'Reanudando reproducción en {time}...',
  'localPlayer.attemptPrefix': 'Intento {attempt}/{max}: ',
  'localPlayer.retryingIn1s':
    '{message} Reintentando en 1s... (intento {attempt}/{max})',
  'localPlayer.connectingWorker':
    '{prefix}Conectando stream de YouTube ({videoId}) vía Stream Worker Gateway...',
  'localPlayer.workerNoH264':
    'No se pudieron extraer átomos H.264 del stream ({videoId}) vía Stream Worker.',
  'localPlayer.workerResolveFailed':
    'El Stream Worker no pudo resolver "{title}" ({videoId}).',
  'localPlayer.streamUnavailableRetry':
    'Stream no disponible para ({videoId}). Reintentando en 1s...',
  'localPlayer.connectingDirect':
    '{prefix}Conectando stream de YouTube "{title}" ({videoId})...',
  'localPlayer.loadFailed': 'No se pudo cargar el stream de "{title}" ({videoId}).',
  'localPlayer.resolvingPublic':
    '{prefix}Resolviendo stream de YouTube "{title}" ({videoId}) vía Piped / Invidious CORS...',
  'localPlayer.connectingInstance':
    '{prefix}Conectando MP4Box.js + WASM al stream de YouTube ({videoId}) vía {instance}...',
  'localPlayer.noCompatibleH264':
    'El stream devuelto para "{title}" ({videoId}) no contiene átomos MP4 H.264 compatibles.',
  'localPlayer.demuxFailedRetry':
    'Error al demuxar MP4 ({videoId}). Reintentando en 1s...',
  'localPlayer.publicBlocked':
    'Las instancias públicas CORS (Piped / Invidious) bloquearon o limitaron temporalmente la extracción directa de "{title}" ({videoId}). Configura Stream Worker para reintentar.',
  'localPlayer.publicUnavailableRetry':
    'Stream directo no disponible en instancias públicas para ({videoId}). Reintentando en 1s...',
  'localPlayer.demuxError': 'Error al demuxar stream MP4',
  'localPlayer.videoLoadError': 'Error al cargar el video "{title}" ({videoId}): {msg}',
  'localPlayer.streamError': 'Error de stream ({videoId}): {msg}',
  'localPlayer.retryingLabel':
    'Reintentando en 1s... (intento {attempt}/{max})',
  'localPlayer.skippingNext':
    'Error tras {max} intentos. Pasando a la siguiente pista...',
  'localPlayer.exhausted': 'No se pudo cargar tras {max} intentos.',
  'localPlayer.retryBtn': 'Reintentar ({videoId})',

  // Reproductor IFrame directo de YouTube (cuando Stream Worker no está configurado)
  'iframePlayer.loading': 'Cargando "{title}" ({videoId}) en el reproductor de YouTube...',
  'iframePlayer.embedDisabled':
    'La reproducción integrada no está disponible o está restringida por YouTube para "{title}" ({videoId}). Configura Stream Worker en Ajustes o abre el video en YouTube.',
  'iframePlayer.videoUnavailable':
    '"{title}" ({videoId}) no está disponible, es privado o fue eliminado en YouTube.',
  'iframePlayer.configError':
    'YouTube rechazó la reproducción integrada de "{title}" ({videoId}) por configuración del reproductor/referrer (Error 153). Configura Stream Worker en Ajustes para reproducir directamente.',
  'iframePlayer.invalidVideo':
    'ID de video de YouTube no válido para "{title}" ({videoId}).',
  'iframePlayer.html5Error':
    'El reproductor HTML5 de YouTube no pudo reproducir "{title}" ({videoId}) en este navegador.',
  'iframePlayer.playbackError':
    'El reproductor de YouTube no pudo cargar "{title}" ({videoId}) (Error {code}).',
  'iframePlayer.apiLoadFailed':
    'No se pudo cargar el reproductor de YouTube para "{title}" ({videoId}). Verifica tu conexión a internet o configura Stream Worker.',
  'iframePlayer.skippingNext': 'Pasando a la siguiente pista...',

  'cors.workerUnauthorized':
    'Token de acceso del Worker inválido o ausente (HTTP 401). Configura el token en ajustes del Worker o abre tu enlace de configuración (#worker=...&token=...).',
  'cors.youtubeBotCheck':
    'YouTube bloqueó la IP del Worker con verificación anti-bot ("Sign in to confirm you\'re not a bot"). Prueba otro video o revisa tu Worker.',
  'cors.youtubeUnplayable':
    'YouTube indicó que este video no está disponible o está restringido para esta región/cuenta ({detail}).',
  'cors.streamForbidden':
    'YouTube rechazó temporalmente la descarga multimedia de este stream (HTTP 403). Reintentando automáticamente o prueba otro video.',
  'cors.workerUnreachable':
    'No se pudo contactar al Worker ({detail}). Verifica la URL configurada.',
  'cors.workerFailed': 'El Worker no pudo resolver el video: {detail}.',
  'cors.workerHttpStatus': 'Stream Worker respondió HTTP {status}',
  'cors.blockedWorker': 'Bloqueado en Stream Worker',
  'cors.unavailablePublic': 'No disponible en instancias públicas',
  'cors.noStreamAvailable': 'Sin stream CORS disponible ({id})',

  // IPTV Module & Channel Panel
  'iptv.fallbackPlaylistUrl': 'Lista IPTV (URL)',
  'iptv.fallbackLocalFile': 'Archivo M3U Local',
  'iptv.fallbackDirectHls': 'Stream Directo HLS',
  'iptv.defaultGroupUncategorized': 'Sin Categoría',
  'iptv.defaultGroupGeneral': 'General',
  'iptv.defaultGroupDirect': 'Stream Directo',
  'iptv.defaultGroupLive': 'TV en Vivo',
  'iptv.defaultGroupMovies': 'Películas',
  'iptv.defaultGroupSeries': 'Series',
  'iptv.fallbackChannelName': 'Canal {id}',
  'iptv.fallbackMovieName': 'Película {id}',
  'iptv.fallbackSeriesName': 'Serie {id}',
  'iptv.seasonName': 'Temporada {num}',

  'iptv.tab.live.headerTitle': 'IPTV · Canales',
  'iptv.tab.live.label': 'Canales',
  'iptv.tab.live.all': 'Todos los Canales',
  'iptv.tab.live.singular': 'canal',
  'iptv.tab.live.plural': 'canales',
  'iptv.tab.live.emptyTitle': 'No hay canales en vivo en esta lista',
  'iptv.tab.live.emptyDesc':
    'Esta lista no contiene canales en vivo. Cambia a Películas o Series arriba.',
  'iptv.tab.live.searchEmptyTitle': 'No se encontraron canales',

  'iptv.tab.movie.headerTitle': 'IPTV · Películas',
  'iptv.tab.movie.label': 'Películas',
  'iptv.tab.movie.all': 'Todas las Películas',
  'iptv.tab.movie.singular': 'película',
  'iptv.tab.movie.plural': 'películas',
  'iptv.tab.movie.emptyTitle': 'No hay películas en esta lista',
  'iptv.tab.movie.emptyDesc':
    'Esta lista no contiene películas VOD. Cambia a Canales o Series arriba.',
  'iptv.tab.movie.searchEmptyTitle': 'No se encontraron películas',

  'iptv.tab.series.headerTitle': 'IPTV · Series',
  'iptv.tab.series.label': 'Series',
  'iptv.tab.series.all': 'Todas las Series',
  'iptv.tab.series.singular': 'serie',
  'iptv.tab.series.plural': 'series',
  'iptv.tab.series.emptyTitle': 'No hay series en esta lista',
  'iptv.tab.series.emptyDesc':
    'Esta lista aún no contiene series cargadas. Si es un servidor Xtream, toca el botón de actualizar arriba para descargar el catálogo de Series.',
  'iptv.tab.series.searchEmptyTitle': 'No se encontraron series',

  'iptv.tab.favorites.headerTitle': 'IPTV · Favoritos',
  'iptv.tab.favorites.label': 'Favoritos',
  'iptv.tab.favorites.all': 'Favoritos',
  'iptv.tab.favorites.singular': 'favorito',
  'iptv.tab.favorites.plural': 'favoritos',
  'iptv.tab.favorites.emptyTitle': 'Aún no hay favoritos guardados',
  'iptv.tab.favorites.emptyDesc':
    'Toca el botón de corazón en cualquier canal, película o serie para agregarlo a esta lista.',
  'iptv.tab.favorites.searchEmptyTitle': 'No se encontraron favoritos',
  'iptv.tab.favorites.typeLive': 'Canal',
  'iptv.tab.favorites.typeMovie': 'Película',
  'iptv.tab.favorites.typeSeries': 'Serie',

  'iptv.favorite.addAria': 'Agregar "{name}" a Favoritos',
  'iptv.favorite.removeAria': 'Quitar "{name}" de Favoritos',
  'iptv.favorite.addTitle': 'Agregar a Favoritos',
  'iptv.favorite.removeTitle': 'Quitar de Favoritos',
  'iptv.favorite.addSeriesTitle': 'Agregar serie "{name}" a Favoritos',
  'iptv.favorite.removeSeriesTitle': 'Quitar serie "{name}" de Favoritos',

  'iptv.panel.ariaLabel': 'Grupos IPTV',
  'iptv.panel.favoritesListAria': 'Lista de favoritos',
  'iptv.panel.resultSingular': 'resultado',
  'iptv.panel.resultPlural': 'resultados',
  'iptv.panel.groupsAndItems': '{groups} grupos · {items} {unit}',
  'iptv.panel.loadListBtn': 'Cargar Lista',
  'iptv.panel.refreshTooltip': 'Recargar lista desde URL',
  'iptv.panel.clearTooltip': 'Eliminar lista guardada',
  'iptv.panel.urlPlaceholder': 'Pega la URL M3U/M3U8 o enlace Xtream get.php',
  'iptv.panel.clearUrlAria': 'Limpiar URL',
  'iptv.panel.loadUrlBtn': 'Cargar URL',
  'iptv.panel.uploadFileBtn': 'Subir archivo .m3u / .m3u8',
  'iptv.panel.loadQrBtn': 'Enviar URL por código QR',
  'iptv.qr.title': 'Enviar URL de la lista desde el móvil',
  'iptv.qr.step1': 'Apunta la cámara del móvil al código QR y abre el enlace.',
  'iptv.qr.step2':
    'Pega tu enlace M3U/M3U8 o Xtream (o introduce Servidor + Usuario + Contraseña) y toca Enviar.',
  'iptv.qr.step3': '¡Listo! La lista se carga aquí automáticamente.',
  'iptv.panel.configureWorkerBtn': 'Configurar Worker',
  'iptv.panel.globalSearchPlaceholder':
    'Buscar en Canales, Películas y Series...',
  'iptv.panel.globalSearchAria': 'Búsqueda global en Canales, Películas y Series',
  'iptv.panel.clearSearchAria': 'Limpiar búsqueda',
  'iptv.panel.tabsAria': 'Alternar entre Canales, Películas, Series y Favoritos',
  'iptv.panel.tabMatchesTitle': '{count} resultados en {label}',
  'iptv.panel.tabTotalTitle': '{count} en {label}',
  'iptv.panel.searchResultsAria': 'Resultados de búsqueda en {label}',
  'iptv.panel.categoriesAria': 'Categorías de {label}',
  'iptv.panel.restoringTitle': 'Restaurando última lista IPTV...',
  'iptv.panel.restoringDesc': 'Cargando grupos y canales guardados localmente.',
  'iptv.panel.emptyTitle': 'Carga tu lista IPTV',
  'iptv.panel.emptyDesc':
    'Pega la URL de tu lista `.m3u` / `get.php` o sube un archivo arriba. El contenido se organiza en **Canales**, **Películas** y **Series** aquí, y los elementos del grupo seleccionado aparecen debajo del reproductor a la izquierda.',
  'iptv.panel.noSearchResults': 'Sin resultados en **{tab}** para `{query}`.',
  'iptv.panel.seeOtherMatches': 'Ver {count} en {label}',
  'iptv.panel.clearSearchBtn': 'Limpiar búsqueda',
  'iptv.panel.seriesMetaFallback': ' · Serie',
  'iptv.panel.episodesBadge': 'Episodios',
  'iptv.panel.playingBadge': 'Reproduciendo',
  'iptv.panel.showMoreResults': 'Mostrar más resultados ({visible} de {total})',
  'iptv.panel.refreshListBtn': 'Actualizar lista',
  'iptv.panel.showMoreGroups': 'Mostrar más grupos ({visible} de {total})',

  'iptv.status.searchGroupLabel': 'Búsqueda: "{query}"',
  'iptv.status.xtreamNoCreds':
    'Credenciales Xtream no disponibles para cargar los episodios de esta serie.',
  'iptv.status.seriesNoEpisodes':
    'No hay episodios disponibles para esta serie en el servidor.',
  'iptv.status.seriesLoadFailed':
    'Error al cargar temporadas y episodios de esta serie.',
  'iptv.status.noValidChannels':
    'No se encontraron canales válidos (#EXTINF + URL http/https) en esta lista.',
  'iptv.status.savingLocal': 'Guardando canales localmente (IndexedDB)...',
  'iptv.status.invalidUrl':
    'Ingresa una URL válida que comience con http:// o https://.',
  'iptv.status.connectingServer': 'Conectando al servidor IPTV...',
  'iptv.status.xtreamMetaName': '{host} (Canales · Películas · Series)',
  'iptv.status.xtreamFastNotice':
    'Modo rápido Xtream: {parts} cargados vía player_api.php.',
  'iptv.status.xtreamFallbackM3u':
    'API Xtream no disponible — descargando lista M3U en modo streaming...',
  'iptv.status.downloadingM3u':
    'Descargando lista M3U completa (modo streaming)...',
  'iptv.status.receivedProgress': 'Recibido {mb} MB · {count} elementos...',
  'iptv.status.memoryCapNotice':
    'limitado a {count} elementos para proteger la memoria del navegador',
  'iptv.status.loadUrlFailed':
    'No se pudo cargar la lista M3U desde la URL ingresada.',
  'iptv.status.readingFile': 'Leyendo {name} ({mb} MB)...',
  'iptv.status.processedFile':
    'Procesado {readMb} / {totalMb} MB · {count} elementos...',
  'iptv.status.readFileFailed': 'Error al leer el archivo M3U seleccionado.',

  'iptv.xtream.loadingLiveCats':
    'Servidor Xtream detectado ({host}) — cargando categorías de TV en Vivo...',
  'iptv.xtream.downloadingLive':
    'Descargando canales en Vivo vía API Xtream ({count} categorías)...',
  'iptv.xtream.loadingVodCats':
    '{live} canales listos — cargando categorías de Películas...',
  'iptv.xtream.downloadingVod':
    'Descargando catálogo de Películas vía API Xtream ({count} categorías)...',
  'iptv.xtream.loadingSeriesCats':
    '{live} canales + {vod} películas listos — cargando categorías de Series...',
  'iptv.xtream.downloadingSeries':
    'Descargando catálogo de Series vía API Xtream ({count} categorías)...',

  'iptv.workerModal.title': 'Stream Worker Gateway (IPTV y YouTube)',
  'iptv.workerModal.desc':
    'Usa el mismo Worker Python (`worker/server.py`) para evitar bloqueos CORS y canales `http://` en el navegador HTTPS de Tesla vía `/iptv/proxy`.',
  'iptv.workerModal.saveAndReconnect': 'Guardar y Reconectar',

  // IPTV Player Deck
  'iptv.deck.ariaLabel': 'Reproductor IPTV en Drive Mode',
  'iptv.deck.seekAria': 'Progreso de VOD IPTV',
  'iptv.deck.defaultTitle': 'IPTV Drive Player',
  'iptv.deck.noActiveList': 'Sin lista activa',
  'iptv.deck.liveBadge': 'EN VIVO',
  'iptv.deck.viaWorker': 'Worker',
  'iptv.deck.direct': 'Directo',
  'iptv.deck.prevAria': 'Canal anterior',
  'iptv.deck.prevTitle': 'Canal Anterior',
  'iptv.deck.pauseAria': 'Pausar canal',
  'iptv.deck.playAria': 'Reproducir canal',
  'iptv.deck.nextAria': 'Siguiente canal',
  'iptv.deck.nextTitle': 'Siguiente Canal',
  'iptv.deck.reconnectAria': 'Reconectar canal',
  'iptv.deck.reconnectTitle': 'Reconectar stream',
  'iptv.deck.toggleChannelsAria': 'Mostrar canales del grupo',
  'iptv.deck.toggleChannelsTitle': 'Canales del Grupo',
  'iptv.deck.workerTitle':
    'Configurar Stream Worker Gateway (proxy CORS / HTTP para IPTV)',
  'iptv.deck.backToSeriesTitle': 'Volver a la lista de series',
  'iptv.deck.loadingEpisodes': 'Cargando episodios...',
  'iptv.deck.episodeSingular': 'episodio',
  'iptv.deck.episodePlural': 'episodios',
  'iptv.deck.filterEpisode': 'Filtrar episodio...',
  'iptv.deck.filterSeries': 'Filtrar serie...',
  'iptv.deck.filterMovie': 'Filtrar película...',
  'iptv.deck.filterChannel': 'Filtrar canal...',
  'iptv.deck.filterFavorite': 'Filtrar favorito...',
  'iptv.deck.clearFilterAria': 'Limpiar filtro',
  'iptv.deck.seasonsAria': 'Temporadas de la serie',
  'iptv.deck.loadingSeriesInfo': 'Cargando temporadas y episodios de {name}...',
  'iptv.deck.emptyFilteredEpisodes': 'No se encontraron episodios en esta temporada.',
  'iptv.deck.emptyFilteredSeries': 'No se encontraron series en esta categoría.',
  'iptv.deck.emptyFilteredMovies': 'No se encontraron películas en esta categoría.',
  'iptv.deck.emptyFilteredChannels': 'No se encontraron canales en este grupo.',
  'iptv.deck.emptyFilteredFavorites': 'No se encontraron favoritos con este filtro.',
  'iptv.deck.emptySeriesSelection': 'No hay series disponibles en esta selección.',
  'iptv.deck.emptyMoviesSelection': 'No hay películas disponibles en esta selección.',
  'iptv.deck.emptyLiveSelection': 'Carga una lista y selecciona un grupo a la derecha.',
  'iptv.deck.emptyFavoritesSelection':
    'Toca el botón de corazón en un canal, película o serie para guardarlo aquí.',
  'iptv.deck.showMoreEpisodes': 'Mostrar más episodios',
  'iptv.deck.showMoreSeries': 'Mostrar más series',
  'iptv.deck.showMoreMovies': 'Mostrar más películas',
  'iptv.deck.showMoreChannels': 'Mostrar más canales',
  'iptv.deck.showMoreFavorites': 'Mostrar más favoritos',
  'iptv.deck.countOf': '({visible} de {total})',
  'iptv.deck.mediaArtistFallback': 'IPTV en Vivo',
  'iptv.deck.mediaAlbumFallback': 'Tesla Play Center · IPTV',
  'iptv.deck.documentTitle': 'IPTV | Tesla Play Center',

  // IPTV Canvas Player, HLS & Transport errors
  'iptv.canvas.selectToPlay': 'Selecciona un canal para iniciar la reproducción.',
  'iptv.canvas.selectFromList': 'Selecciona un canal de la lista lateral para reproducir.',
  'iptv.canvas.unsupportedVideoCodec':
    'El códec de video {codec} ({codecString}) no es compatible con este navegador.',
  'iptv.canvas.decoderInitFailed': 'Error al inicializar el decodificador de video.',
  'iptv.canvas.reconnecting':
    'Reconectando "{name}" (intento {attempt}/{max})...',
  'iptv.canvas.connecting': 'Conectando "{name}"...',
  'iptv.canvas.loadingHlsWorker': 'Cargando segmentos HLS vía Stream Worker...',
  'iptv.canvas.loadingHlsDirect': 'Cargando segmentos HLS (directo)...',
  'iptv.canvas.emptyResponse':
    'El servidor IPTV cerró la conexión sin enviar datos.',
  'iptv.canvas.receivingMp4Worker': 'Recibiendo stream MP4 vía Stream Worker...',
  'iptv.canvas.receivingMp4Direct': 'Recibiendo stream MP4 (directo)...',
  'iptv.canvas.mkvUnsupported':
    'El contenedor MKV no es compatible con el reproductor Canvas sin transcodificación. Elige una película MP4 o un canal en vivo TS/HLS.',
  'iptv.canvas.htmlReturned':
    'El servidor devolvió HTML en lugar de un stream de video (enlace expirado o bloqueado).',
  'iptv.canvas.receivingTsLiveWorker':
    'Recibiendo MPEG-TS en vivo vía Stream Worker...',
  'iptv.canvas.receivingTsLiveDirect': 'Recibiendo MPEG-TS en vivo (directo)...',
  'iptv.canvas.receivingTsWorker': 'Recibiendo MPEG-TS vía Stream Worker...',
  'iptv.canvas.receivingTsDirect': 'Recibiendo MPEG-TS (directo)...',
  'iptv.canvas.streamEndedReconnecting':
    'Stream finalizado por el servidor. Reconectando en {seconds}s...',
  'iptv.canvas.connectFailed': 'Error al conectar con el canal IPTV.',
  'iptv.canvas.retryingError':
    '{msg} Intentando reconectar ({attempt}/{max})...',
  'iptv.canvas.noChannelTitle': 'Ningún canal seleccionado',
  'iptv.canvas.noChannelDesc':
    'Carga una lista M3U/M3U8 a la derecha (por URL o archivo) y toca un canal para verlo en Drive Mode.',
  'iptv.canvas.reconnectBtn': 'Reconectar',
  'iptv.canvas.configureWorkerBtn': 'Configurar Stream Worker',
  'iptv.audio.ac3Unsupported':
    'El audio Dolby AC-3/E-AC-3 no se decodifica de forma nativa en este navegador.',
  'iptv.audio.dtsUnsupported':
    'El audio DTS no se decodifica de forma nativa en este navegador.',

  'iptv.hls.noVariants': 'La playlist HLS maestra no contiene variantes reproducibles.',
  'iptv.hls.selectingVariant': 'Seleccionando variante HLS ({res})...',
  'iptv.hls.invalidMediaManifest': 'Manifiesto HLS secundario inválido.',
  'iptv.hls.encryptedUnsupported':
    'El stream HLS cifrado ({method}) no es compatible con este reproductor sin DRM.',
  'iptv.hls.liveStalled': 'La playlist HLS en vivo dejó de recibir nuevos segmentos.',

  'iptv.transport.timeout': 'Tiempo agotado tras {seconds}s',
  'iptv.transport.mixedContent':
    'Este enlace usa HTTP (no seguro) y es bloqueado por el navegador HTTPS de Tesla. Configura Stream Worker en Ajustes para usar proxy seguro.',
  'iptv.transport.corsBlocked':
    'El servidor IPTV bloqueó el acceso directo (CORS). Configura Stream Worker para reproducir este canal.',
  'iptv.transport.workerUnreachable':
    'No se pudo contactar con Stream Worker ({msg}). Verifica que tu Worker esté actualizado y accesible.',
  'iptv.transport.workerUnauthorized':
    'Token de Stream Worker inválido o ausente (HTTP 401). Verifica la configuración del Worker.',
  'iptv.transport.workerNotFound':
    'Stream Worker devolvió HTTP 404 en /iptv/proxy. Actualiza worker/server.py en tu router para habilitar IPTV.',
  'iptv.transport.proxyError': 'Error en el proxy IPTV ({details}).',
  'iptv.transport.upstreamHttp':
    'El servidor IPTV devolvió HTTP {status} (el proveedor pudo fallar al generar una lista muy grande).',
  'iptv.transport.directHttp': 'El servidor IPTV devolvió HTTP {status}.',
  'iptv.transport.directBlocked':
    'Acceso directo bloqueado por CORS o red no disponible. Configura Stream Worker (con /iptv/proxy) para cargar este origen.',

  // Cloud / OAuth Configuration View (RoadmapAndCloudView)
  'cloud.ariaLabel': 'Configuración Google Cloud OAuth 2.0',
  'cloud.eyebrow': 'CONFIGURACIÓN Y CREDENCIALES',
  'cloud.title': 'Configuración Google Cloud OAuth 2.0',
  'cloud.subtitle':
    'Configura tus credenciales de YouTube Data API v3 siguiendo la guía ilustrada paso a paso para sincronizar tus playlists, suscripciones y Videos que me gustan.',
  'cloud.goToYoutube': 'Ir al Reproductor de YouTube',
  'cloud.cardTitle': 'Credenciales de Google Cloud Console',
  'cloud.cardSubtitle':
    'Guardadas localmente en el navegador del vehículo (`localStorage`) o vía `.env`',
  'cloud.clientIdLabel': 'Google OAuth 2.0 Client ID (Web Application)',
  'cloud.clientIdPlaceholder': 'Ej: 1234567890-abcdefg.apps.googleusercontent.com',
  'cloud.clientIdHint':
    'Necesario para iniciar sesión con Google Identity Services con el alcance `{scope}`',
  'cloud.qr.openBtn': 'Pegar vía código QR',
  'cloud.qr.title': 'Enviar Google OAuth 2.0 Client ID desde otro dispositivo',
  'cloud.qr.step1': 'Escanea el código QR con la cámara del móvil y abre el enlace.',
  'cloud.qr.step2':
    'Pega tu Google OAuth 2.0 Client ID (o el JSON descargado) y pulsa Enviar.',
  'cloud.qr.step3': '¡Listo! El Client ID se rellena y guarda aquí automáticamente.',
  'cloud.qr.receivedBanner':
    '¡Google OAuth 2.0 Client ID recibido por código QR y guardado! Ahora puedes iniciar sesión con Google.',
  'cloud.apiKeyLabel': 'YouTube Data API v3 Key (Opcional para búsqueda pública sin sesión)',
  'cloud.apiKeyPlaceholder': 'Ej: AIzaSyD...',
  'cloud.apiKeyHint':
    'Permite consultas directas a `search.list` y `playlistItems.list` incluso antes de iniciar sesión con OAuth.',
  'cloud.originLabel': 'Origen JavaScript Autorizado (OAuth 2.0):',
  'cloud.copyOrigin': 'Copiar Origen',
  'cloud.saveCredentials': 'Guardar Credenciales en el Vehículo',
  'cloud.disconnect': 'Desconectar ({name})',
  'cloud.authenticate': 'Autenticar con Google OAuth 2.0',
  'cloud.savedBanner':
    '¡Credenciales guardadas con éxito! El módulo de YouTube ya está listo para usarlas.',
  'cloud.statusHeading': 'Estado de la Configuración',
  'cloud.statusOrigin': 'Origen compatible con OAuth (`{origin}`)',
  'cloud.statusClientIdSet': 'Google OAuth 2.0 Client ID configurado',
  'cloud.statusClientIdMissing': 'Esperando Google OAuth 2.0 Client ID (Paso 05)',
  'cloud.statusConnectedAs': 'Conectado como {name}',
  'cloud.statusWaitingAuth': 'Esperando autenticación de la Cuenta de Google',
  'cloud.guideAria': 'Guía detallada paso a paso en Google Cloud Console',
  'cloud.guideTitle': 'Guía Paso a Paso en Google Cloud Console',
  'cloud.guideSubtitle':
    'Sigue los 6 pasos siguientes en orden. Toca cualquier imagen para ampliar la pantalla de referencia.',
  'cloud.guideShortcutsAria': 'Accesos rápidos a los pasos de la guía de Google Cloud',
  'cloud.zoomAria': 'Ampliar imagen del paso {number}: {title}',
  'cloud.zoomPill': 'Ampliar pantalla',
  'cloud.lightboxAria': 'Pantalla ampliada — Paso {number}: {title}',
  'cloud.lightboxTitle': 'Paso {number}: {title}',
  'cloud.lightboxCloseAria': 'Cerrar vista ampliada',

  // Guide Step 01
  'cloud.step01.short': 'Proyecto',
  'cloud.step01.title': 'Crear (o seleccionar) un proyecto en Google Cloud',
  'cloud.step01.menuPath': 'Barra superior → Seleccionar proyecto → Nuevo proyecto',
  'cloud.step01.consoleLabel': 'Abrir Nuevo Proyecto',
  'cloud.step01.imgAlt':
    'Pantalla de Google Cloud Console mostrando el selector de proyecto arriba y el formulario Nuevo proyecto',
  'cloud.step01.imgCaption':
    'Pantalla "Nuevo proyecto" en Google Cloud Console (no requiere tarjeta de crédito)',
  'cloud.step01.i1':
    'Abre Google Cloud Console con tu Cuenta de Google y haz clic en **Seleccionar un proyecto** en la barra superior (o abre directamente con *Abrir Nuevo Proyecto*).',
  'cloud.step01.i2':
    'En **Nombre del proyecto**, escribe un nombre fácil de reconocer — por ejemplo, `Tesla Play Center`. En *Ubicación*, deja **Sin organización**.',
  'cloud.step01.i3':
    'Haz clic en el botón azul **CREAR**. Al terminar, verifica que `Tesla Play Center` esté seleccionado en la parte superior.',

  // Guide Step 02
  'cloud.step02.short': 'Activar API',
  'cloud.step02.title': 'Activar YouTube Data API v3',
  'cloud.step02.menuPath': 'Menú ☰ → APIs y servicios → Biblioteca → YouTube Data API v3',
  'cloud.step02.consoleLabel': 'Abrir YouTube Data API v3',
  'cloud.step02.imgAlt':
    'Pantalla de la Biblioteca de APIs de Google Cloud mostrando YouTube Data API v3 y el botón Habilitar',
  'cloud.step02.imgCaption': 'Pantalla "APIs y servicios → Biblioteca → YouTube Data API v3"',
  'cloud.step02.i1': 'En el menú lateral izquierdo, entra a **APIs y servicios → Biblioteca**.',
  'cloud.step02.i2':
    'En el buscador, escribe `YouTube Data API v3` y haz clic en el resultado oficial de Google (icono rojo de YouTube).',
  'cloud.step02.i3':
    'Haz clic en el botón azul **HABILITAR** y espera unos segundos hasta que la página cambie a *Administrar*.',
  'cloud.step02.calloutTitle': 'Uso gratuito',
  'cloud.step02.calloutBody':
    'YouTube Data API v3 ofrece una cuota gratuita de **10.000 unidades/día**, más que suficiente para uso diario en el vehículo sin costo alguno.',

  // Guide Step 03
  'cloud.step03.short': 'Pantalla OAuth',
  'cloud.step03.title': 'Configurar Google Auth Platform (Pantalla de consentimiento OAuth)',
  'cloud.step03.menuPath': 'Menú ☰ → Google Auth Platform → Descripción general → Comenzar',
  'cloud.step03.consoleLabel': 'Abrir Auth Platform',
  'cloud.step03.imgAlt':
    'Pantalla Google Auth Platform mostrando los 4 pasos iniciales con audiencia Externa seleccionada',
  'cloud.step03.imgCaption':
    'Asistente inicial en "Google Auth Platform" (antes Pantalla de consentimiento OAuth)',
  'cloud.step03.i1':
    'En el menú lateral, abre **Google Auth Platform** (o *APIs y servicios → Pantalla de consentimiento OAuth*, que redirige al mismo lugar) y haz clic en **Comenzar**.',
  'cloud.step03.i2':
    'En **Información de la app**, ingresa el nombre (ej.: `Tesla Play Center`) y elige tu correo de soporte. En **Público**, selecciona **Externo (External)** — obligatorio para cuentas personales `@gmail.com`.',
  'cloud.step03.i3':
    'Ingresa tu correo en **Información de contacto**, marca la casilla de aceptación de políticas de Google y haz clic en **CREAR**.',

  // Guide Step 04
  'cloud.step04.short': 'Alcances y Pruebas',
  'cloud.step04.title': 'Agregar Alcance de YouTube y Usuarios de Prueba',
  'cloud.step04.menuPath': 'Google Auth Platform → Acceso a datos  &  Público',
  'cloud.step04.consoleLabel': 'Abrir Acceso a Datos',
  'cloud.step04.secondaryLabel': 'Abrir Público',
  'cloud.step04.imgAlt':
    'Pantallas Acceso a datos (alcance youtube) y Público (Usuarios de prueba) en Google Auth Platform',
  'cloud.step04.imgCaption':
    'Izquierda: alcance youtube en "Acceso a datos" • Derecha: correos autorizados en "Público"',
  'cloud.step04.i1':
    'En **Acceso a datos (Data Access)**, haz clic en **Agregar o quitar alcances**. Busca o pega manualmente `{scope}` y marca también `userinfo.profile` y `userinfo.email`.',
  'cloud.step04.i2':
    'Haz clic en **Actualizar** en el panel lateral y luego en el botón azul **GUARDAR** al final de la página.',
  'cloud.step04.i3':
    'Ahora abre **Público (Audience)** en el menú izquierdo, baja hasta **Usuarios de prueba (Test users)**, haz clic en **+ AGREGAR USUARIOS**, escribe el/los correo(s) Gmail que usarás en el auto y guarda.',
  'cloud.step04.copyLabel': 'Alcance requerido de YouTube Data API v3:',
  'cloud.step04.calloutTitle': 'Importante — evita el error "403: access_denied"',
  'cloud.step04.calloutBody':
    'Mientras la app permanezca en estado **En pruebas (Testing)** — ideal para uso personal, ya que evita la verificación formal de Google — **solo** las cuentas agregadas en *Usuarios de prueba* pueden iniciar sesión. Agrega todas las cuentas Google que quieras alternar en tu Tesla.',

  // Guide Step 05
  'cloud.step05.short': 'Cliente Web',
  'cloud.step05.title': 'Crear el ID de Cliente OAuth 2.0 (Aplicación Web)',
  'cloud.step05.menuPath': 'Google Auth Platform → Clientes → + Crear cliente',
  'cloud.step05.consoleLabel': 'Abrir Crear Cliente OAuth',
  'cloud.step05.imgAlt':
    'Pantalla Crear ID de cliente OAuth mostrando Aplicación web, Orígenes JavaScript autorizados y ventana con el Client ID generado',
  'cloud.step05.imgCaption':
    'Pantalla "Clientes → Crear ID de cliente OAuth" y diálogo con el Client ID generado',
  'cloud.step05.i1':
    'Ve a **Clientes → + Crear cliente** (o *APIs y servicios → Credenciales → + Crear credenciales → ID de cliente OAuth*) y elige **Aplicación web** en **Tipo de aplicación**.',
  'cloud.step05.i2':
    'Escribe un nombre (ej.: `Tesla Play Center Web`). En **Orígenes JavaScript autorizados**, haz clic en **+ AGREGAR URI** y pega exactamente el origen de abajo (**sin barra** `/` al final). Deja *URIs de redireccionamiento autorizados* vacío.',
  'cloud.step05.i3': 'Haz clic en el botón azul **CREAR**.',
  'cloud.step05.i4':
    'En el diálogo **Cliente OAuth creado**, copia **Tu ID de cliente** (termina en `.apps.googleusercontent.com`), pégalo en **Google OAuth 2.0 Client ID** a la izquierda y haz clic en **Guardar Credenciales en el Vehículo**. (No necesitas el *Secreto de cliente*.)',
  'cloud.step05.copyLabel': 'Valor exacto para "Orígenes JavaScript autorizados":',
  'cloud.step05.calloutTitle': 'Atención a la URL exacta',
  'cloud.step05.calloutBody':
    'Incluye solo protocolo + dominio (ej.: `{origin}`), sin ruta `/tesla-player` y sin barra final. Si accedes desde otra dirección HTTPS en el futuro, solo agrega otra URI a esta misma lista.',

  // Guide Step 06
  'cloud.step06.short': 'Clave API',
  'cloud.step06.title': 'Crear Clave de API (Opcional) y Probar Inicio de Sesión',
  'cloud.step06.menuPath': 'Menú ☰ → APIs y servicios → Credenciales → + Crear credenciales',
  'cloud.step06.consoleLabel': 'Abrir Credenciales',
  'cloud.step06.imgAlt':
    'Pantalla Credenciales de Google Cloud mostrando + Crear credenciales, Clave de API y diálogo con la clave generada',
  'cloud.step06.imgCaption':
    'Pantalla "APIs y servicios → Credenciales → + Crear credenciales → Clave de API"',
  'cloud.step06.i1':
    'Este paso es **opcional**: sirve solo para buscar videos públicos o importar playlists por ID antes de iniciar sesión con Google. Para habilitarlo, abre **APIs y servicios → Credenciales** y haz clic en **+ CREAR CREDENCIALES** arriba.',
  'cloud.step06.i2': 'En el menú desplegable, selecciona **Clave de API**.',
  'cloud.step06.i3':
    'Copia la clave generada (comienza con `AIzaSy...`) y pégala en **YouTube Data API v3 Key** a la izquierda. Por seguridad, haz clic en *Editar clave de API* en Google Cloud y restríngela solo a **YouTube Data API v3** y al sitio `{origin}/*`.',
  'cloud.step06.calloutTitle': 'Finalización en Tesla Play Center',
  'cloud.step06.calloutBody':
    'Con tu **Client ID** guardado a la izquierda, haz clic en **Autenticar con Google OAuth 2.0**. Si Google muestra un aviso de "app no verificada" (normal en modo pruebas), toca *Configuración avanzada → Ir a la app (no seguro)* y confirma el permiso de lectura de YouTube.',

  // Reserved Module View
  'reserved.ariaLabel': 'Módulos Futuros: Próximamente',
  'reserved.tab.plex': 'Plex Server',
  'reserved.tab.games': 'Juegos Web',
  'reserved.tab.radio': 'Radios FM',
  'reserved.plannedFeatures': 'Funciones Planificadas en la Arquitectura',
  'reserved.protocols': 'Protocolos y Optimización Tesla',
  'reserved.hardwareReq': 'Requisitos de Hardware (MCU2 / MCU3):',
  'reserved.backToYoutube': 'Volver al Módulo YouTube Activo',
  'reserved.cloudConfig': 'Configuración Google Cloud OAuth 2.0',

  // Built-in default catalog strings (mockYoutubeData)
  'mock.video.lofi.published': 'Mix Continuo',
  'mock.video.lofi.views': '68K viendo',
  'mock.video.lofi.desc':
    'Banda sonora continua de bajo consumo de CPU ideal para viajes nocturnos y carretera.',
  'mock.video.cybercab.published': 'Tesla Oficial',
  'mock.video.cybercab.views': '4.9M vistas',
  'mock.video.cybercab.desc':
    'Presentación oficial del ecosistema autónomo Tesla Cybercab.',
  'mock.video.iss.published': 'ISS 4K',
  'mock.video.iss.views': '19K viendo',
  'mock.video.iss.desc':
    'Vista oficial de la Tierra en 4K directamente desde la cúpula de la Estación Espacial Internacional (ISS).',
  'mock.video.bbb.published': 'Benchmark 60fps',
  'mock.video.bbb.views': '22M vistas',
  'mock.video.bbb.desc':
    'Película abierta de Blender Foundation ideal para probar decodificación por hardware 720p/1080p en MCU2 (Atom) y MCU3 (Ryzen).',
  'mock.video.sintel.published': 'Corto HD',
  'mock.video.sintel.views': '41M vistas',
  'mock.video.sintel.desc':
    'Animación en alta definición con sonido estéreo para probar el sistema de audio del vehículo.',
  'mock.video.tos.published': 'Corto Sci-Fi',
  'mock.video.tos.views': '11M vistas',
  'mock.video.tos.desc':
    'Cortometraje de ciencia ficción en acción real y CGI para reproducción continua en pantallas centrales de 15" y 17".',
  'mock.video.synth.published': 'Synthwave Mix',
  'mock.video.synth.views': '12K viendo',
  'mock.video.synth.desc':
    'Synthwave instrumental continuo diseñado para ambiente nocturno de alto contraste.',
  'mock.video.spring.published': 'Cine HD',
  'mock.video.spring.views': '8.4M vistas',
  'mock.video.spring.desc':
    'Cortometraje de alto contraste de Blender Studio ideal para pantallas automotrices OLED/LCD.',
  'mock.pl.night.title': 'Night Drive & Supercharger Lounge',
  'mock.pl.night.desc':
    'Sesiones continuas de Synthwave, Lofi y Ambient seleccionadas para paradas en Supercharger y viajes en carretera.',
  'mock.pl.night.channel': 'Curaduría Tesla Play',
  'mock.pl.cinema.title': 'Cinema Open Movies (Cola Continua HD)',
  'mock.pl.cinema.desc':
    'Cortometrajes de cine digital con reproducción secuencial automática sin bloqueos de inserción.',
  'mock.pl.cinema.channel': 'Blender Cinema HD',
  'mock.pl.space.title': 'Ingeniería, Espacio y Autonomía',
  'mock.pl.space.desc':
    'Transmisiones espaciales de la NASA y presentaciones de ingeniería automotriz.',
  'mock.pl.space.channel': 'Space & EV Tech',
  'mock.sub.tesla.desc':
    'Canal oficial de Tesla — Vehículos eléctricos, FSD, Energía y Robótica.',
  'mock.sub.lofi.desc':
    'Mezclas de Lofi Hip Hop y Synthwave para relajarse y disfrutar.',
  'mock.sub.nasa.desc':
    'Transmisiones de la ISS, Tierra en 4K, lanzamientos orbitales y astronomía.',
  'mock.sub.blender.desc':
    'Películas abiertas a 60fps para pruebas de video y audio automotriz.',
};
