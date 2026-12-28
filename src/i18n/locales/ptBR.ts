import type { TranslationKey } from './en';

export const ptBR: Record<TranslationKey, string> = {
  // App / Common
  'app.documentTitle': 'Tesla Play Center — Central Multimídia Automotiva',
  'app.close': 'Fechar',
  'app.cancel': 'Cancelar',
  'app.save': 'Salvar',
  'app.remove': 'Remover',
  'app.clear': 'Limpar',
  'app.back': 'Voltar',
  'app.retry': 'Tentar novamente',
  'app.copy': 'Copiar',
  'app.copied': 'Copiado!',
  'app.optional': 'Opcional',
  'app.required': 'Obrigatório',
  'app.defaultBadge': 'Padrão',
  'app.lastPlayback': 'Última Reprodução',

  // Left Navigation Dock
  'dock.ariaLabel': 'Menu Lateral Fixo (Dock Automotivo)',
  'dock.youtube': 'YouTube',
  'dock.iptv': 'IPTV',
  'dock.settings': 'Config.',
  'dock.settingsTooltip': 'Abrir configurações do aplicativo e idioma',
  'dock.disclaimerText': 'NÃO ASSISTA DIRIGINDO',
  'dock.disclaimerTooltip':
    'Assistir enquanto dirige é proibido em vários países. Use apenas com o veículo estacionado ou como passageiro.',

  // Driving-while-watching Disclaimer Modal
  'disclaimer.title': 'Aviso Legal: Não assista enquanto dirige',
  'disclaimer.p1':
    'Assistir vídeos, TV ou qualquer conteúdo em tela enquanto o veículo está em movimento é proibido por lei em muitos países e regiões (por exemplo, no Brasil, nos Estados Unidos, na União Europeia e em outros), podendo resultar em multas, perda de pontos/habilitação e responsabilização civil e criminal em caso de acidente.',
  'disclaimer.p2':
    'Este aplicativo foi criado para uso com o veículo ESTACIONADO (freio de estacionamento acionado) ou por passageiros. O motorista nunca deve assistir ou interagir com a tela durante a condução.',
  'disclaimer.p3':
    'Você é o único responsável por conhecer e cumprir as leis de trânsito do local onde estiver. Os desenvolvedores deste aplicativo não se responsabilizam por qualquer uso indevido, infração, dano, lesão ou acidente decorrente do uso durante a condução.',
  'disclaimer.checkbox':
    'Li e concordo: não assistirei a conteúdo enquanto estiver dirigindo e assumo total responsabilidade pelo uso deste aplicativo.',
  'disclaimer.acceptBtn': 'Aceitar e continuar',
  'disclaimer.viewCloseBtn': 'Fechar aviso',

  // Configuration / Settings Page
  'settings.ariaLabel': 'Configurações do Aplicativo',
  'settings.eyebrow': 'CONFIGURAÇÃO',
  'settings.title': 'Configurações do Aplicativo',
  'settings.subtitle':
    'Configure o idioma da interface, o Stream Worker Gateway, sincronização com o idioma da Conta Google, credenciais na nuvem e registro do aviso legal.',
  'settings.backToPlayer': 'Voltar ao Player',

  'settings.language.title': 'Idioma',
  'settings.language.subtitle':
    'Inglês é o idioma padrão. Ao fazer login com o Google, o idioma da sua Conta Google é aplicado automaticamente quando suportado.',
  'settings.language.currentSourceLabel': 'Origem do idioma atual:',
  'settings.language.sourceDefault': 'Padrão (Inglês)',
  'settings.language.sourceGoogle': 'Sincronizado com a Conta Google ({locale})',
  'settings.language.sourceManual': 'Selecionado manualmente nas Configurações',
  'settings.language.googleSignedInWithLocale':
    'Conectado como **{name}** · Idioma da Conta Google detectado: `{locale}` ({mapped}).',
  'settings.language.googleSignedInUnsupportedLocale':
    'Conectado como **{name}** · O idioma da Conta Google `{locale}` ainda não é suportado — mantendo o padrão (Inglês).',
  'settings.language.googleSignedInNoLocale':
    'Conectado como **{name}** · A Conta Google não retornou preferência de idioma — mantendo o padrão (Inglês).',
  'settings.language.googleSignedOut':
    'Faça login com sua Conta Google no YouTube para aplicar automaticamente o idioma da sua conta (quando disponível).',
  'settings.language.useGoogleBtn': 'Usar idioma da Conta Google ({language})',
  'settings.language.resetDefaultBtn': 'Restaurar Padrão (Inglês)',

  'settings.worker.title': 'Stream Worker Gateway (YouTube & IPTV)',
  'settings.worker.subtitle':
    'Configure a URL e o token de acesso do Stream Worker compartilhado para transmitir YouTube e fazer proxy CORS / HTTP de canais IPTV.',
  'settings.worker.statusActive': 'URL do Worker ativo: `{url}`',
  'settings.worker.statusMissing':
    'Ainda não configurado (usando conexão direta / fallback público).',
  'settings.worker.tokenConfigured': 'Token de Acesso (Bearer Auth): **Configurado**',
  'settings.worker.tokenNotSet': 'Token de Acesso (Bearer Auth): **Não definido**',
  'settings.worker.modalDesc':
    'Configure a URL e o token de acesso do seu Stream Worker (`worker/server.py`, app Android ou Docker) para YouTube e IPTV (`/iptv/proxy`). Você também pode configurar tudo com 1 clique abrindo `#worker=URL&token=SEU_TOKEN` no navegador do Tesla.',

  'settings.cloud.title': 'Google Cloud & YouTube OAuth 2.0',
  'settings.cloud.subtitle':
    'Gerencie seu Client ID OAuth 2.0, chave opcional da YouTube Data API v3 e o guia passo a passo.',
  'settings.cloud.statusConnected': 'Conectado como **{name}**',
  'settings.cloud.statusConfigured': 'Client ID OAuth configurado (não conectado)',
  'settings.cloud.statusMissing': 'Client ID OAuth ainda não configurado',
  'settings.cloud.openBtn': 'Abrir Configuração Google Cloud',

  'settings.legal.title': 'Registro do Aviso de Segurança',
  'settings.legal.subtitle':
    'Registro local de aceite do aviso legal sobre não assistir enquanto dirige.',
  'settings.legal.acceptedAt':
    'Aceito em **{date}** (v{version}, idioma: `{language}`).',
  'settings.legal.notAccepted': 'Ainda não aceito.',
  'settings.legal.readBtn': 'Ler Aviso Legal',

  // MediaSeekBar
  'seekbar.defaultAriaLabel': 'Barra de progresso do vídeo',
  'seekbar.valueText': '{current} de {duration}',
  'seekbar.seeking': 'Buscando...',

  // YouTube Module Panel
  'yt.panel.ariaLabel': 'Navegador YouTube Data API v3',
  'yt.search.placeholder': 'Buscar vídeo ou colar link...',
  'yt.search.ariaLabel': 'Buscar vídeos ou colar URL do YouTube',
  'yt.search.button': 'Buscar',
  'yt.account.switchTooltip': 'Trocar ou adicionar conta do YouTube',
  'yt.account.renewing': 'Renovando...',
  'yt.account.count': '{count} contas',
  'yt.account.switchLabel': 'Trocar conta',
  'yt.account.syncTooltip': 'Atualizar feed, playlists e Biblioteca via YouTube Data API v3',
  'yt.account.selectTooltip': 'Selecionar uma conta salva do YouTube ou adicionar outra',
  'yt.account.accountsBtn': 'Contas ({count})',
  'yt.account.loginTooltip': 'Autenticar via Google Identity Services',
  'yt.account.loginBtn': 'Login',
  'yt.cloud.configTooltip': 'Configurar Client ID OAuth 2.0 e Chave da YouTube Data API v3',
  'yt.cloud.configAriaLabel': 'Configurações da Nuvem',
  'yt.tabs.ariaLabel': 'Abas do Módulo YouTube',
  'yt.tabs.home': 'Início',
  'yt.tabs.playlists': 'Playlists ({count})',
  'yt.tabs.library': 'Biblioteca',
  'yt.tabs.subscriptions': 'Inscrições',
  'yt.home.subscriptionFeed': 'Feed de Inscrições',
  'yt.home.trending': 'Em Alta',
  'yt.home.searchResults': 'Resultados da Busca',
  'yt.video.live': 'AO VIVO',
  'yt.video.playing': 'Reproduzindo',
  'yt.video.play': 'Reproduzir',
  'yt.video.saveToPlaylistTitle': 'Adicionar ou remover de playlist...',
  'yt.video.saveToPlaylistAria': 'Salvar "{title}" em playlist',
  'yt.playlists.videoCount': '{count} vídeos',
  'yt.playlists.playContinuous': 'Tocar Sequência Contínua',
  'yt.playlists.newPlaylistBtn': 'Nova Playlist',
  'yt.playlists.itemsEyebrow': 'ENDPOINT: playlistItems.list',
  'yt.playlists.itemsHeading': 'Itens de "{title}"',
  'yt.playlists.playAll': 'Reproduzir Tudo',
  'yt.playlistModal.title': 'Salvar em playlist',
  'yt.playlistModal.createOnlyTitle': 'Criar nova playlist',
  'yt.playlistModal.closeAria': 'Fechar janela de playlists',
  'yt.playlistModal.checking': 'Verificando playlists...',
  'yt.playlistModal.filterPlaceholder': 'Filtrar playlists...',
  'yt.playlistModal.empty':
    'Você ainda não possui playlists nesta conta do YouTube.',
  'yt.playlistModal.noFilterMatches': 'Nenhuma playlist encontrada para "{query}".',
  'yt.playlistModal.signInRequired':
    'Faça login com sua Conta Google para adicionar ou remover vídeos das suas playlists do YouTube.',
  'yt.playlistModal.signInBtn': 'Fazer login com Google',
  'yt.playlistModal.writeScopeRequired':
    'Editar playlists requer permissão de gerenciamento do YouTube (escopo `youtube`). Autorize uma vez para adicionar, remover ou criar playlists.',
  'yt.playlistModal.authorizeWriteBtn': 'Autorizar edição de playlists',
  'yt.playlistModal.addedToast': 'Adicionado a "{title}"',
  'yt.playlistModal.removedToast': 'Removido de "{title}"',
  'yt.playlistModal.createdAndSavedToast':
    'Playlist "{title}" criada e vídeo adicionado',
  'yt.playlistModal.createdToast': 'Playlist "{title}" criada',
  'yt.playlistModal.newBtn': '+ Nova playlist',
  'yt.playlistModal.newTitleLabel': 'Título da nova playlist',
  'yt.playlistModal.newTitlePlaceholder': 'Ex.: Favoritas da Estrada',
  'yt.playlistModal.privacyLabel': 'Privacidade',
  'yt.playlistModal.privacyPrivate': 'Privada',
  'yt.playlistModal.privacyUnlisted': 'Não listada',
  'yt.playlistModal.privacyPublic': 'Pública',
  'yt.playlistModal.createAndAddBtn': 'Criar e adicionar',
  'yt.playlistModal.createBtn': 'Criar playlist',
  'yt.playlistModal.creatingBtn': 'Criando...',
  'yt.library.likedBtn': 'Marcados com "Gostei" ({count})',
  'yt.library.historyBtn': 'Histórico no Veículo ({count})',
  'yt.library.clearHistory': 'Limpar Histórico',
  'yt.library.likedTitle': 'Vídeos com Gostei',
  'yt.library.historyTitle': 'Histórico Recente',
  'yt.subscriptions.viewChannelVideos': 'Ver vídeos do canal →',
  'yt.accountsModal.title': 'Contas do YouTube',
  'yt.accountsModal.closeAria': 'Fechar seletor de contas',
  'yt.accountsModal.desc':
    'Selecione uma conta salva para alternar instantaneamente (ou reautenticar com 1 toque se a sessão tiver expirado).',
  'yt.accountsModal.empty':
    'Nenhuma conta salva ainda. Adicione sua primeira conta Google abaixo.',
  'yt.accountsModal.activeAutoRenew': 'Ativa agora • renovação automática',
  'yt.accountsModal.selectedTapRenew': 'Selecionada • toque para renovar agora',
  'yt.accountsModal.validInstant': 'Sessão válida • troca instantânea',
  'yt.accountsModal.expiredTapAuth': 'Sessão expirada • toque para autenticar',
  'yt.accountsModal.removeTitle': 'Remover {name} deste veículo',
  'yt.accountsModal.removeAria': 'Remover {name}',
  'yt.accountsModal.signOut': 'Sair da Sessão',
  'yt.accountsModal.addAccount': 'Adicionar Conta',

  // YouTube Player Deck
  'yt.player.ariaLabel': 'Reprodutor Integrado YouTube',
  'yt.player.seekAria': 'Progresso do vídeo YouTube',
  'yt.player.minimizeAria': 'Reduzir vídeo',
  'yt.player.maximizeAria': 'Maximizar vídeo',
  'yt.player.minimizeTitle': 'Reduzir',
  'yt.player.maximizeTitle': 'Maximizar',
  'yt.player.repeatQueueAria': 'Repetição: Fila. Toque para alternar para 1 faixa',
  'yt.player.repeatQueueTitle': 'Repetição: Fila (lista inteira)',
  'yt.player.repeatQueueLabel': 'Fila',
  'yt.player.repeatTrackAria': 'Repetição: 1 faixa. Toque para desligar',
  'yt.player.repeatTrackTitle': 'Repetição: 1 Faixa',
  'yt.player.repeatTrackLabel': '1x',
  'yt.player.repeatOffAria': 'Repetição: Desligada. Toque para repetir a fila',
  'yt.player.repeatOffTitle': 'Repetição: Desligada',
  'yt.player.repeatQueueStatus': 'Repetição da fila ativada (reinicia ao chegar no fim)',
  'yt.player.repeatTrackStatus': 'Repetição de 1 faixa ativada (repete o vídeo atual)',
  'yt.player.repeatOffStatus': 'Repetição desligada (avança até o último item da fila)',
  'yt.player.prevAria': 'Vídeo anterior da playlist',
  'yt.player.prevTitle': 'Vídeo Anterior',
  'yt.player.pauseAria': 'Pausar vídeo',
  'yt.player.playAria': 'Reproduzir vídeo',
  'yt.player.pauseTitle': 'Pausar',
  'yt.player.playTitle': 'Reproduzir',
  'yt.player.nextAria': 'Próximo vídeo da playlist',
  'yt.player.nextTitle': 'Próximo Vídeo',
  'yt.player.queueAria': 'Exibir fila de reprodução',
  'yt.player.queueTitle': 'Fila da Playlist',
  'yt.player.openExternalTitle': 'Abrir vídeo no YouTube em nova aba',
  'yt.player.workerTitle': 'Configurar Stream Worker Gateway (URL e Token de Acesso)',
  'yt.player.workerActive': 'Worker Ativo',
  'yt.player.workerInactive': 'Stream Worker',
  'yt.player.queueHeading': 'Fila de Reprodução: {title}',
  'yt.player.currentSelection': 'Seleção Atual',
  'yt.player.closeQueue': 'Fechar Fila',
  'yt.workerModal.title': 'Stream Worker Gateway',
  'yt.workerModal.desc':
    'Configure a URL e o token de acesso do seu Worker Python (ex.: Asuswrt-Merlin / Tailscale). Você também pode configurar tudo com 1 clique abrindo `#worker=URL&token=SEU_TOKEN` no navegador do Tesla.',
  'yt.workerModal.urlLabel': 'URL do Worker:',
  'yt.workerModal.urlPlaceholder': 'https://seu-roteador.ts.net',
  'yt.workerModal.tokenLabel': 'Token de Acesso (Bearer Auth):',
  'yt.workerModal.tokenPlaceholder': 'Conteúdo de /opt/etc/tesla-worker/.token',
  'yt.workerModal.hint':
    'Consulte `worker/README.md` para gerar o token no Asuswrt-Merlin e usar o link mágico `#worker=...&token=...`.',
  'yt.workerModal.copyMagicLinkTitle':
    'Copia um link com #worker=...&token=... que configura o Tesla automaticamente sem digitar',
  'yt.workerModal.linkCopied': 'Link Copiado!',
  'yt.workerModal.copyLink': 'Copiar Link (#)',
  'yt.workerModal.saveAndConnect': 'Salvar & Conectar',

  // Worker pairing via QR code
  'pairing.start':
    'Configurar pelo celular (QR Code)',
  'pairing.startHint':
    'Sem digitar na tela do carro: leia um QR Code com o celular e envie a URL + token do Worker por lá.',
  'pairing.scanTitle':
    'Aponte a câmera do celular',
  'pairing.step1':
    'Abra a câmera do celular, aponte para o QR Code e abra o link.',
  'pairing.step2':
    'Android com o app Tesla Worker: toque em "Abrir no app" e envie. Worker no roteador/Docker/Cloudflare: preencha URL + token na página do celular.',
  'pairing.step3':
    'Pronto! Esta tela recebe a configuração automaticamente.',
  'pairing.statusConnecting':
    'Conectando ao relay de pareamento...',
  'pairing.statusListening':
    'Aguardando o celular...',
  'pairing.statusReconnecting':
    'Reconectando ao relay (ainda aguardando)...',
  'pairing.statusError':
    'Relay indisponível. Gere um novo QR Code.',
  'pairing.privacy':
    'Criptografia ponta a ponta: a chave existe só dentro do QR Code; o relay (ppng.io) só repassa dados cifrados sem armazenar nada. Válido por 30 minutos.',
  'pairing.newQr':
    'Novo QR Code',
  'pairing.expired':
    'Este QR Code expirou. Gere um novo para continuar.',
  'pairing.successTitle':
    'Worker recebido do celular e salvo!',
  'pairing.successHint':
    'Configuração aplicada. Você já pode fechar esta janela.',

  // App-level YouTube status banners & API strings
  'yt.status.syncing':
    'Sincronizando feed de inscrições, playlists e vídeos com Gostei via YouTube Data API v3...',
  'yt.status.tokenExpiredRenewing':
    'Token expirado. Renovando autenticação automaticamente...',
  'yt.status.syncedWithFeed':
    'Conta sincronizada: {count} vídeos recentes das suas inscrições no Início.',
  'yt.status.syncedGeneric':
    'Conta Google sincronizada com sucesso via YouTube Data API v3.',
  'yt.status.apiQueryFailed': 'Falha ao consultar YouTube Data API v3',
  'yt.status.missingClientId':
    'Informe seu Google OAuth 2.0 Client ID no painel abaixo para iniciar o fluxo Google Identity Services.',
  'yt.status.waitingGsi':
    'Aguardando script Google Identity Services (accounts.google.com/gsi/client). Verifique a conexão HTTPS.',
  'yt.status.sessionExpiredTapTop':
    'Sessão Google expirou. Toque na sua conta no topo para reconectar.',
  'yt.status.oauthError': 'Erro OAuth 2.0: {detail}',
  'yt.status.accessDenied': 'Acesso negado',
  'yt.status.oauthPopupInterrupted': 'Popup OAuth interrompido: {detail}',
  'yt.status.checkAuthorizedOrigin': 'Verifique a origem autorizada',
  'yt.status.renewingForAccount': 'Renovando sessão Google para {name}...',
  'yt.status.loggedOut':
    'Sessão encerrada. Suas contas continuam salvas no seletor.',
  'yt.status.accountRemoved': 'Conta "{name}" removida do veículo.',
  'yt.status.loadingPlaylist': 'Carregando playlistItems.list para "{title}"...',
  'yt.status.playlistQueryError': 'Erro ao consultar playlistItems.list',
  'yt.status.trendingRequiresAuth':
    'Faça login com o Google OAuth ou configure uma YouTube API Key para carregar os vídeos Em Alta.',
  'yt.status.loadingTrending': 'Carregando vídeos Em Alta no YouTube...',
  'yt.status.trendingEmpty': 'Nenhum vídeo Em Alta retornado no momento.',
  'yt.status.trendingError': 'Erro ao carregar vídeos Em Alta.',
  'yt.status.directVideoTitle': 'Vídeo Direto YouTube ({id})',
  'yt.status.directVideoChannel': 'Carregamento Direto YouTube',
  'yt.status.directVideoQueue': 'Link Direto',
  'yt.status.playingDirectVideo': 'Reproduzindo vídeo direto ({id}).',
  'yt.status.searchingApi': 'Buscando "{query}" na YouTube Data API v3...',
  'yt.status.searchApiFallback':
    'Erro na busca da API. Exibindo catálogo local filtrado.',
  'yt.status.searchLocalCount':
    'Exibindo {count} resultado(s) do catálogo embarcado. Conecte o Google OAuth ou API Key para buscar em todo o YouTube.',
  'yt.status.searchTip':
    'Dica: Cole qualquer link ou ID de vídeo do YouTube na busca para tocá-lo imediatamente, ou configure sua API Key nas configurações.',
  'yt.status.loadingChannelUploads': 'Carregando envios de {title}...',

  // YouTube API service strings
  'yt.api.now': 'agora',
  'yt.api.minutesAgo': 'há {count} min',
  'yt.api.hoursAgo': 'há {count}h',
  'yt.api.daysAgo': 'há {count}d',
  'yt.api.views': '{count} visualizações',
  'yt.api.fallbackDriverName': 'Motorista Tesla (Conta Google)',
  'yt.api.fallbackUserName': 'Usuário YouTube',
  'yt.api.untitledPlaylist': 'Playlist sem título',
  'yt.api.syncedPlaylistDesc': 'Playlist sincronizada via YouTube Data API v3',
  'yt.api.myLibrary': 'Minha Biblioteca',
  'yt.api.untitledVideo': 'Vídeo sem título',
  'yt.api.subscribedChannel': 'Canal Inscrito',
  'yt.api.trendingVideo': 'Vídeo em Alta',
  'yt.api.youtubeVideo': 'Vídeo do YouTube',
  'yt.api.errPlaylists': 'Erro em playlists.list ({status}): {body}',
  'yt.api.errPlaylistItems': 'Erro em playlistItems.list ({status}): {body}',
  'yt.api.errPlaylistInsert': 'Não foi possível adicionar à playlist ({status}): {body}',
  'yt.api.errPlaylistDelete': 'Não foi possível remover da playlist ({status}): {body}',
  'yt.api.errPlaylistCreate': 'Não foi possível criar a playlist ({status}): {body}',
  'yt.api.errLiked': 'Erro ao carregar vídeos com Gostei ({status}): {body}',
  'yt.api.errSubscriptions': 'Erro em subscriptions.list ({status}): {body}',
  'yt.api.errTrending': 'Erro ao carregar vídeos Em Alta ({status}): {body}',
  'yt.api.errSearch': 'Erro na busca YouTube Data API v3 ({status}): {body}',

  // LocalModeCanvasPlayer & CORS Stream Resolver
  'localPlayer.init': 'Inicializando MP4Box.js + TinyH264 WASM Web Worker...',
  'localPlayer.streaming':
    'Streaming YouTube ({videoId}) • MP4Box.js + WASM Worker -> {renderer} <canvas> @ 30fps + <audio>',
  'localPlayer.resumingAt': 'Retomando reprodução em {time}...',
  'localPlayer.attemptPrefix': 'Tentativa {attempt}/{max}: ',
  'localPlayer.retryingIn1s':
    '{message} Tentando novamente em 1s... (tentativa {attempt}/{max})',
  'localPlayer.connectingWorker':
    '{prefix}Conectando stream YouTube ({videoId}) via Stream Worker Gateway...',
  'localPlayer.workerNoH264':
    'Não foi possível extrair átomos H.264 do stream ({videoId}) via Stream Worker.',
  'localPlayer.workerResolveFailed':
    'O Stream Worker não conseguiu resolver "{title}" ({videoId}).',
  'localPlayer.streamUnavailableRetry':
    'Stream indisponível para ({videoId}). Tentando novamente em 1s...',
  'localPlayer.connectingDirect':
    '{prefix}Conectando stream YouTube "{title}" ({videoId})...',
  'localPlayer.loadFailed': 'Não foi possível carregar o stream de "{title}" ({videoId}).',
  'localPlayer.resolvingPublic':
    '{prefix}Resolvendo stream YouTube "{title}" ({videoId}) via Piped / Invidious CORS...',
  'localPlayer.connectingInstance':
    '{prefix}Conectando MP4Box.js + WASM ao stream YouTube ({videoId}) via {instance}...',
  'localPlayer.noCompatibleH264':
    'O stream retornado para "{title}" ({videoId}) não contém átomos MP4 H.264 compatíveis.',
  'localPlayer.demuxFailedRetry':
    'Falha ao demuxar MP4 ({videoId}). Tentando novamente em 1s...',
  'localPlayer.publicBlocked':
    'As instâncias públicas CORS (Piped / Invidious) bloquearam ou limitaram temporariamente a extração direta de "{title}" ({videoId}). Configure o Stream Worker para tentar novamente.',
  'localPlayer.publicUnavailableRetry':
    'Stream direto indisponível nas instâncias públicas para ({videoId}). Tentando novamente em 1s...',
  'localPlayer.demuxError': 'Erro ao demuxar stream MP4',
  'localPlayer.videoLoadError': 'Erro ao carregar o vídeo "{title}" ({videoId}): {msg}',
  'localPlayer.streamError': 'Erro no stream ({videoId}): {msg}',
  'localPlayer.retryingLabel':
    'Tentando novamente em 1s... (tentativa {attempt}/{max})',
  'localPlayer.skippingNext':
    'Falha após {max} tentativas. Passando para a próxima música...',
  'localPlayer.exhausted': 'Não foi possível carregar após {max} tentativas.',
  'localPlayer.retryBtn': 'Tentar Novamente ({videoId})',

  // Player IFrame direto do YouTube (quando o Stream Worker não está configurado)
  'iframePlayer.loading': 'Carregando "{title}" ({videoId}) no player do YouTube...',
  'iframePlayer.embedDisabled':
    'A reprodução incorporada está indisponível ou restrita pelo YouTube para "{title}" ({videoId}). Configure o Stream Worker em Configurações ou abra o vídeo no YouTube.',
  'iframePlayer.videoUnavailable':
    '"{title}" ({videoId}) está indisponível, privado ou foi removido no YouTube.',
  'iframePlayer.configError':
    'O YouTube recusou a reprodução incorporada de "{title}" ({videoId}) por configuração do player/referrer (Erro 153). Configure o Stream Worker em Configurações para reproduzir diretamente.',
  'iframePlayer.invalidVideo':
    'ID de vídeo do YouTube inválido para "{title}" ({videoId}).',
  'iframePlayer.html5Error':
    'O player HTML5 do YouTube não conseguiu reproduzir "{title}" ({videoId}) neste navegador.',
  'iframePlayer.playbackError':
    'O player do YouTube não conseguiu carregar "{title}" ({videoId}) (Erro {code}).',
  'iframePlayer.apiLoadFailed':
    'Não foi possível carregar o player do YouTube para "{title}" ({videoId}). Verifique sua conexão com a internet ou configure o Stream Worker.',
  'iframePlayer.skippingNext': 'Passando para a próxima faixa...',

  'cors.workerUnauthorized':
    'Token de acesso do Worker inválido ou ausente (HTTP 401). Configure o token nas configurações do Worker ou abra seu link de configuração (#worker=...&token=...).',
  'cors.youtubeBotCheck':
    'O YouTube bloqueou o IP do Worker com a verificação anti-bot ("Sign in to confirm you\'re not a bot"). Tente outro vídeo ou verifique a configuração do Worker.',
  'cors.youtubeUnplayable':
    'O YouTube informou que este vídeo está indisponível ou restrito para esta região/conta ({detail}).',
  'cors.streamForbidden':
    'O YouTube recusou temporariamente a entrega de mídia deste stream (HTTP 403). Tentando novamente automaticamente ou tente outro vídeo.',
  'cors.workerUnreachable':
    'Não foi possível contatar o Worker ({detail}). Verifique a URL configurada.',
  'cors.workerFailed': 'O Worker não conseguiu resolver o vídeo: {detail}.',
  'cors.workerHttpStatus': 'Stream Worker respondeu HTTP {status}',
  'cors.blockedWorker': 'Bloqueado no Stream Worker',
  'cors.unavailablePublic': 'Indisponível nas instâncias públicas',
  'cors.noStreamAvailable': 'Sem stream CORS disponível ({id})',

  // IPTV Module & Channel Panel
  'iptv.fallbackPlaylistUrl': 'Lista IPTV (URL)',
  'iptv.fallbackLocalFile': 'Arquivo M3U Local',
  'iptv.fallbackDirectHls': 'Stream Direto HLS',
  'iptv.defaultGroupUncategorized': 'Sem Categoria',
  'iptv.defaultGroupGeneral': 'Geral',
  'iptv.defaultGroupDirect': 'Stream Direto',
  'iptv.defaultGroupLive': 'TV ao Vivo',
  'iptv.defaultGroupMovies': 'Filmes',
  'iptv.defaultGroupSeries': 'Séries',
  'iptv.fallbackChannelName': 'Canal {id}',
  'iptv.fallbackMovieName': 'Filme {id}',
  'iptv.fallbackSeriesName': 'Série {id}',
  'iptv.seasonName': 'Temporada {num}',

  'iptv.tab.live.headerTitle': 'IPTV · Canais',
  'iptv.tab.live.label': 'Canais',
  'iptv.tab.live.all': 'Todos os Canais',
  'iptv.tab.live.singular': 'canal',
  'iptv.tab.live.plural': 'canais',
  'iptv.tab.live.emptyTitle': 'Nenhum canal ao vivo nesta lista',
  'iptv.tab.live.emptyDesc':
    'Esta lista não contém canais ao vivo. Alterne para Filmes ou Séries acima.',
  'iptv.tab.live.searchEmptyTitle': 'Nenhum canal encontrado',

  'iptv.tab.movie.headerTitle': 'IPTV · Filmes',
  'iptv.tab.movie.label': 'Filmes',
  'iptv.tab.movie.all': 'Todos os Filmes',
  'iptv.tab.movie.singular': 'filme',
  'iptv.tab.movie.plural': 'filmes',
  'iptv.tab.movie.emptyTitle': 'Nenhum filme nesta lista',
  'iptv.tab.movie.emptyDesc':
    'Esta lista não contém filmes VOD. Alterne para Canais ou Séries acima.',
  'iptv.tab.movie.searchEmptyTitle': 'Nenhum filme encontrado',

  'iptv.tab.series.headerTitle': 'IPTV · Séries',
  'iptv.tab.series.label': 'Séries',
  'iptv.tab.series.all': 'Todas as Séries',
  'iptv.tab.series.singular': 'série',
  'iptv.tab.series.plural': 'séries',
  'iptv.tab.series.emptyTitle': 'Nenhuma série nesta lista',
  'iptv.tab.series.emptyDesc':
    'Esta lista ainda não contém séries carregadas. Se for um servidor Xtream, toque no botão de atualizar no topo para baixar o catálogo de Séries.',
  'iptv.tab.series.searchEmptyTitle': 'Nenhuma série encontrada',

  'iptv.tab.favorites.headerTitle': 'IPTV · Favoritos',
  'iptv.tab.favorites.label': 'Favoritos',
  'iptv.tab.favorites.all': 'Favoritos',
  'iptv.tab.favorites.singular': 'favorito',
  'iptv.tab.favorites.plural': 'favoritos',
  'iptv.tab.favorites.emptyTitle': 'Nenhum favorito salvo ainda',
  'iptv.tab.favorites.emptyDesc':
    'Toque no botão de coração em qualquer canal, filme ou série para adicioná-lo a esta lista.',
  'iptv.tab.favorites.searchEmptyTitle': 'Nenhum favorito encontrado',
  'iptv.tab.favorites.typeLive': 'Canal',
  'iptv.tab.favorites.typeMovie': 'Filme',
  'iptv.tab.favorites.typeSeries': 'Série',

  'iptv.favorite.addAria': 'Adicionar "{name}" aos Favoritos',
  'iptv.favorite.removeAria': 'Remover "{name}" dos Favoritos',
  'iptv.favorite.addTitle': 'Adicionar aos Favoritos',
  'iptv.favorite.removeTitle': 'Remover dos Favoritos',
  'iptv.favorite.addSeriesTitle': 'Adicionar série "{name}" aos Favoritos',
  'iptv.favorite.removeSeriesTitle': 'Remover série "{name}" dos Favoritos',

  'iptv.panel.ariaLabel': 'Agrupamentos IPTV',
  'iptv.panel.favoritesListAria': 'Lista de favoritos',
  'iptv.panel.resultSingular': 'resultado',
  'iptv.panel.resultPlural': 'resultados',
  'iptv.panel.groupsAndItems': '{groups} grupos · {items} {unit}',
  'iptv.panel.loadListBtn': 'Carregar Lista',
  'iptv.panel.refreshTooltip': 'Recarregar lista da URL',
  'iptv.panel.clearTooltip': 'Remover lista salva',
  'iptv.panel.urlPlaceholder': 'Cole a URL M3U/M3U8 ou link Xtream get.php',
  'iptv.panel.clearUrlAria': 'Limpar URL',
  'iptv.panel.loadUrlBtn': 'Carregar URL',
  'iptv.panel.uploadFileBtn': 'Enviar arquivo .m3u / .m3u8',
  'iptv.panel.loadQrBtn': 'Enviar URL via QR Code',
  'iptv.qr.title': 'Enviar URL da lista pelo celular',
  'iptv.qr.step1': 'Aponte a câmera do celular para o QR Code e abra o link.',
  'iptv.qr.step2':
    'Cole o link M3U/M3U8 ou Xtream (ou informe Servidor + Usuário + Senha) e toque em Enviar.',
  'iptv.qr.step3': 'Pronto! A lista começa a carregar aqui automaticamente.',
  'iptv.panel.configureWorkerBtn': 'Configurar Worker',
  'iptv.panel.globalSearchPlaceholder':
    'Buscar globalmente em Canais, Filmes e Séries...',
  'iptv.panel.globalSearchAria': 'Busca global em Canais, Filmes e Séries',
  'iptv.panel.clearSearchAria': 'Limpar pesquisa',
  'iptv.panel.tabsAria': 'Separar Canais, Filmes, Séries e Favoritos',
  'iptv.panel.tabMatchesTitle': '{count} resultados em {label}',
  'iptv.panel.tabTotalTitle': '{count} em {label}',
  'iptv.panel.searchResultsAria': 'Resultados da busca em {label}',
  'iptv.panel.categoriesAria': 'Categorias de {label}',
  'iptv.panel.restoringTitle': 'Restaurando última lista IPTV...',
  'iptv.panel.restoringDesc': 'Carregando agrupamentos e canais salvos localmente.',
  'iptv.panel.emptyTitle': 'Carregue sua lista IPTV',
  'iptv.panel.emptyDesc':
    'Cole a URL da sua lista `.m3u` / `get.php` ou envie um arquivo acima. O conteúdo aparece separado em **Canais**, **Filmes** e **Séries** aqui, e os itens do grupo selecionado aparecem abaixo do player à esquerda.',
  'iptv.panel.noSearchResults': 'Nenhum resultado em **{tab}** para `{query}`.',
  'iptv.panel.seeOtherMatches': 'Ver {count} em {label}',
  'iptv.panel.clearSearchBtn': 'Limpar pesquisa',
  'iptv.panel.seriesMetaFallback': ' · Série',
  'iptv.panel.episodesBadge': 'Episódios',
  'iptv.panel.playingBadge': 'Tocando',
  'iptv.panel.showMoreResults': 'Mostrar mais resultados ({visible} de {total})',
  'iptv.panel.refreshListBtn': 'Atualizar lista',
  'iptv.panel.showMoreGroups': 'Mostrar mais agrupamentos ({visible} de {total})',

  'iptv.status.searchGroupLabel': 'Busca: "{query}"',
  'iptv.status.xtreamNoCreds':
    'Credenciais Xtream indisponíveis para carregar episódios desta série.',
  'iptv.status.seriesNoEpisodes':
    'Nenhum episódio disponível para esta série no servidor.',
  'iptv.status.seriesLoadFailed':
    'Falha ao carregar temporadas e episódios desta série.',
  'iptv.status.noValidChannels':
    'Nenhum canal válido (#EXTINF + URL http/https) foi encontrado nesta lista.',
  'iptv.status.savingLocal': 'Salvando canais localmente (IndexedDB)...',
  'iptv.status.invalidUrl':
    'Informe uma URL válida começando com http:// ou https://.',
  'iptv.status.connectingServer': 'Conectando ao servidor IPTV...',
  'iptv.status.xtreamMetaName': '{host} (Canais · Filmes · Séries)',
  'iptv.status.xtreamFastNotice':
    'Modo rápido Xtream: {parts} carregados via player_api.php.',
  'iptv.status.xtreamFallbackM3u':
    'API Xtream indisponível — baixando lista M3U em modo streaming...',
  'iptv.status.downloadingM3u':
    'Baixando lista M3U completa (modo streaming)...',
  'iptv.status.receivedProgress': 'Recebido {mb} MB · {count} itens...',
  'iptv.status.memoryCapNotice':
    'limitado a {count} itens para proteger a memória do navegador',
  'iptv.status.loadUrlFailed':
    'Não foi possível carregar a lista M3U da URL informada.',
  'iptv.status.readingFile': 'Lendo {name} ({mb} MB)...',
  'iptv.status.processedFile':
    'Processado {readMb} / {totalMb} MB · {count} itens...',
  'iptv.status.readFileFailed': 'Falha ao ler o arquivo M3U selecionado.',

  'iptv.xtream.loadingLiveCats':
    'Servidor Xtream detectado ({host}) — carregando categorias de TV ao Vivo...',
  'iptv.xtream.downloadingLive':
    'Baixando canais ao Vivo via API Xtream ({count} categorias)...',
  'iptv.xtream.loadingVodCats':
    '{live} canais prontos — carregando categorias de Filmes...',
  'iptv.xtream.downloadingVod':
    'Baixando catálogo de Filmes via API Xtream ({count} categorias)...',
  'iptv.xtream.loadingSeriesCats':
    '{live} canais + {vod} filmes prontos — carregando categorias de Séries...',
  'iptv.xtream.downloadingSeries':
    'Baixando catálogo de Séries via API Xtream ({count} categorias)...',

  'iptv.workerModal.title': 'Stream Worker Gateway (IPTV & YouTube)',
  'iptv.workerModal.desc':
    'Use o mesmo Worker Python (`worker/server.py`) para contornar bloqueios de CORS e canais `http://` no navegador HTTPS da Tesla via `/iptv/proxy`.',
  'iptv.workerModal.saveAndReconnect': 'Salvar & Reconectar',

  // IPTV Player Deck
  'iptv.deck.ariaLabel': 'Reprodutor IPTV em Drive Mode',
  'iptv.deck.seekAria': 'Progresso do VOD IPTV',
  'iptv.deck.defaultTitle': 'IPTV Drive Player',
  'iptv.deck.noActiveList': 'Nenhuma lista ativa',
  'iptv.deck.liveBadge': 'AO VIVO',
  'iptv.deck.viaWorker': 'Worker',
  'iptv.deck.direct': 'Direto',
  'iptv.deck.prevAria': 'Canal anterior',
  'iptv.deck.prevTitle': 'Canal Anterior',
  'iptv.deck.pauseAria': 'Pausar canal',
  'iptv.deck.playAria': 'Reproduzir canal',
  'iptv.deck.nextAria': 'Próximo canal',
  'iptv.deck.nextTitle': 'Próximo Canal',
  'iptv.deck.reconnectAria': 'Reconectar canal',
  'iptv.deck.reconnectTitle': 'Reconectar stream',
  'iptv.deck.toggleChannelsAria': 'Exibir canais do agrupamento',
  'iptv.deck.toggleChannelsTitle': 'Canais do Agrupamento',
  'iptv.deck.workerTitle':
    'Configurar Stream Worker Gateway (proxy CORS / HTTP para IPTV)',
  'iptv.deck.backToSeriesTitle': 'Voltar para a lista de séries',
  'iptv.deck.loadingEpisodes': 'Carregando episódios...',
  'iptv.deck.episodeSingular': 'episódio',
  'iptv.deck.episodePlural': 'episódios',
  'iptv.deck.filterEpisode': 'Filtrar episódio...',
  'iptv.deck.filterSeries': 'Filtrar série...',
  'iptv.deck.filterMovie': 'Filtrar filme...',
  'iptv.deck.filterChannel': 'Filtrar canal...',
  'iptv.deck.filterFavorite': 'Filtrar favorito...',
  'iptv.deck.clearFilterAria': 'Limpar filtro',
  'iptv.deck.seasonsAria': 'Temporadas da série',
  'iptv.deck.loadingSeriesInfo': 'Carregando temporadas e episódios de {name}...',
  'iptv.deck.emptyFilteredEpisodes': 'Nenhum episódio encontrado nesta temporada.',
  'iptv.deck.emptyFilteredSeries': 'Nenhuma série encontrada nesta categoria.',
  'iptv.deck.emptyFilteredMovies': 'Nenhum filme encontrado nesta categoria.',
  'iptv.deck.emptyFilteredChannels': 'Nenhum canal encontrado neste agrupamento.',
  'iptv.deck.emptyFilteredFavorites': 'Nenhum favorito encontrado para este filtro.',
  'iptv.deck.emptySeriesSelection': 'Nenhuma série disponível nesta seleção.',
  'iptv.deck.emptyMoviesSelection': 'Nenhum filme disponível nesta seleção.',
  'iptv.deck.emptyLiveSelection': 'Carregue uma lista e selecione um agrupamento à direita.',
  'iptv.deck.emptyFavoritesSelection':
    'Toque no botão de coração em um canal, filme ou série para salvá-lo aqui.',
  'iptv.deck.showMoreEpisodes': 'Mostrar mais episódios',
  'iptv.deck.showMoreSeries': 'Mostrar mais séries',
  'iptv.deck.showMoreMovies': 'Mostrar mais filmes',
  'iptv.deck.showMoreChannels': 'Mostrar mais canais',
  'iptv.deck.showMoreFavorites': 'Mostrar mais favoritos',
  'iptv.deck.countOf': '({visible} de {total})',
  'iptv.deck.mediaArtistFallback': 'IPTV Ao Vivo',
  'iptv.deck.mediaAlbumFallback': 'Tesla Play Center · IPTV',
  'iptv.deck.documentTitle': 'IPTV | Tesla Play Center',

  // IPTV Canvas Player, HLS & Transport errors
  'iptv.canvas.selectToPlay': 'Selecione um canal para iniciar a reprodução.',
  'iptv.canvas.selectFromList': 'Selecione um canal na lista ao lado para reproduzir.',
  'iptv.canvas.unsupportedVideoCodec':
    'Codec de vídeo {codec} ({codecString}) não suportado por este navegador.',
  'iptv.canvas.decoderInitFailed': 'Falha ao inicializar decodificador de vídeo.',
  'iptv.canvas.reconnecting':
    'Reconectando "{name}" (tentativa {attempt}/{max})...',
  'iptv.canvas.connecting': 'Conectando "{name}"...',
  'iptv.canvas.loadingHlsWorker': 'Carregando segmentos HLS via Stream Worker...',
  'iptv.canvas.loadingHlsDirect': 'Carregando segmentos HLS (direto)...',
  'iptv.canvas.emptyResponse':
    'O servidor IPTV encerrou a conexão sem enviar dados.',
  'iptv.canvas.receivingMp4Worker': 'Recebendo stream MP4 via Stream Worker...',
  'iptv.canvas.receivingMp4Direct': 'Recebendo stream MP4 (direto)...',
  'iptv.canvas.mkvUnsupported':
    'Contêiner MKV não é suportado no player Canvas sem transcodificação. Escolha um filme em MP4 ou canal ao vivo TS/HLS.',
  'iptv.canvas.htmlReturned':
    'O servidor retornou HTML em vez de um stream de vídeo (link expirado ou bloqueado).',
  'iptv.canvas.receivingTsLiveWorker':
    'Recebendo MPEG-TS ao vivo via Stream Worker...',
  'iptv.canvas.receivingTsLiveDirect': 'Recebendo MPEG-TS ao vivo (direto)...',
  'iptv.canvas.receivingTsWorker': 'Recebendo MPEG-TS via Stream Worker...',
  'iptv.canvas.receivingTsDirect': 'Recebendo MPEG-TS (direto)...',
  'iptv.canvas.streamEndedReconnecting':
    'Stream encerrado pelo servidor. Reconectando em {seconds}s...',
  'iptv.canvas.connectFailed': 'Falha ao conectar ao canal IPTV.',
  'iptv.canvas.retryingError':
    '{msg} Tentando reconectar ({attempt}/{max})...',
  'iptv.canvas.noChannelTitle': 'Nenhum canal selecionado',
  'iptv.canvas.noChannelDesc':
    'Carregue uma lista M3U/M3U8 ao lado (por URL ou arquivo) e toque em um canal para assistir em Drive Mode.',
  'iptv.canvas.reconnectBtn': 'Reconectar',
  'iptv.canvas.configureWorkerBtn': 'Configurar Stream Worker',
  'iptv.audio.ac3Unsupported':
    'Áudio Dolby AC-3/E-AC-3 não é decodificado nativamente pelo navegador.',
  'iptv.audio.dtsUnsupported':
    'Áudio DTS não é decodificado nativamente pelo navegador.',

  'iptv.hls.noVariants': 'Playlist HLS master não contém variantes reproduzíveis.',
  'iptv.hls.selectingVariant': 'Selecionando variante HLS ({res})...',
  'iptv.hls.invalidMediaManifest': 'Manifest HLS secundário inválido.',
  'iptv.hls.encryptedUnsupported':
    'Stream HLS criptografado ({method}) não é suportado neste player sem DRM.',
  'iptv.hls.liveStalled': 'Playlist HLS ao vivo parou de receber novos segmentos.',

  'iptv.transport.timeout': 'Tempo esgotado após {seconds}s',
  'iptv.transport.mixedContent':
    'Este link usa HTTP (não seguro) e é bloqueado pelo navegador HTTPS da Tesla. Configure o Stream Worker em Config. para fazer proxy seguro.',
  'iptv.transport.corsBlocked':
    'O servidor IPTV bloqueou o acesso direto (CORS). Configure o Stream Worker para reproduzir este canal.',
  'iptv.transport.workerUnreachable':
    'Falha ao contatar o Stream Worker ({msg}). Verifique se o Worker está atualizado e acessível.',
  'iptv.transport.workerUnauthorized':
    'Token do Stream Worker inválido ou ausente (HTTP 401). Verifique a configuração do Worker.',
  'iptv.transport.workerNotFound':
    'O Stream Worker respondeu HTTP 404 em /iptv/proxy. Atualize o worker/server.py no seu roteador para ativar o suporte a IPTV.',
  'iptv.transport.proxyError': 'Erro no proxy IPTV ({details}).',
  'iptv.transport.upstreamHttp':
    'O servidor IPTV retornou HTTP {status} (o painel pode ter falhado ao gerar uma lista muito grande).',
  'iptv.transport.directHttp': 'Servidor IPTV retornou HTTP {status}.',
  'iptv.transport.directBlocked':
    'Acesso direto bloqueado por CORS ou rede indisponível. Configure o Stream Worker (com /iptv/proxy) para carregar esta origem.',

  // Cloud / OAuth Configuration View (RoadmapAndCloudView)
  'cloud.ariaLabel': 'Configuração Google Cloud OAuth 2.0',
  'cloud.eyebrow': 'CONFIGURAÇÃO & CREDENCIAIS',
  'cloud.title': 'Configuração Google Cloud OAuth 2.0',
  'cloud.subtitle':
    'Configure suas credenciais da YouTube Data API v3 seguindo o passo a passo ilustrado ao lado para sincronizar suas playlists, inscrições e vídeos com Gostei.',
  'cloud.goToYoutube': 'Ir para o Player YouTube',
  'cloud.cardTitle': 'Credenciais Google Cloud Console',
  'cloud.cardSubtitle':
    'Armazenadas localmente no navegador do veículo (`localStorage`) ou via `.env`',
  'cloud.clientIdLabel': 'Google OAuth 2.0 Client ID (Web Application)',
  'cloud.clientIdPlaceholder': 'Ex: 1234567890-abcdefg.apps.googleusercontent.com',
  'cloud.clientIdHint':
    'Necessário para login Google Identity Services com escopo `{scope}`',
  'cloud.qr.openBtn': 'Colar via QR Code',
  'cloud.qr.title': 'Enviar Google OAuth 2.0 Client ID de outro dispositivo',
  'cloud.qr.step1': 'Escaneie o QR Code com a câmera do celular e abra o link.',
  'cloud.qr.step2':
    'Cole o Google OAuth 2.0 Client ID (ou o JSON baixado) e toque em Enviar.',
  'cloud.qr.step3': 'Pronto! O Client ID é preenchido e salvo aqui automaticamente.',
  'cloud.qr.receivedBanner':
    'Google OAuth 2.0 Client ID recebido via QR Code e salvo! Agora você já pode autenticar com o Google.',
  'cloud.apiKeyLabel': 'YouTube Data API v3 Key (Opcional para busca pública sem login)',
  'cloud.apiKeyPlaceholder': 'Ex: AIzaSyD...',
  'cloud.apiKeyHint':
    'Permite buscas diretas em `search.list` e `playlistItems.list` mesmo antes do login OAuth.',
  'cloud.originLabel': 'Origem JavaScript Autorizada (OAuth 2.0):',
  'cloud.copyOrigin': 'Copiar Origem',
  'cloud.saveCredentials': 'Salvar Credenciais no Veículo',
  'cloud.disconnect': 'Desconectar ({name})',
  'cloud.authenticate': 'Autenticar com Google OAuth 2.0',
  'cloud.savedBanner':
    'Credenciais salvas com sucesso! O módulo YouTube já está pronto para utilizá-las.',
  'cloud.statusHeading': 'Status da Configuração',
  'cloud.statusOrigin': 'Origem compatível com OAuth (`{origin}`)',
  'cloud.statusClientIdSet': 'Google OAuth 2.0 Client ID preenchido',
  'cloud.statusClientIdMissing': 'Aguardando Google OAuth 2.0 Client ID (Passo 05)',
  'cloud.statusConnectedAs': 'Conectado como {name}',
  'cloud.statusWaitingAuth': 'Aguardando autenticação da conta Google',
  'cloud.guideAria': 'Passo a passo detalhado no Google Cloud Console',
  'cloud.guideTitle': 'Passo a Passo Detalhado no Google Cloud Console',
  'cloud.guideSubtitle':
    'Siga as 6 etapas abaixo na ordem. Toque em qualquer imagem para ampliar a tela de referência.',
  'cloud.guideShortcutsAria': 'Atalhos das etapas do guia Google Cloud',
  'cloud.zoomAria': 'Ampliar imagem da etapa {number}: {title}',
  'cloud.zoomPill': 'Ampliar tela',
  'cloud.lightboxAria': 'Tela ampliada — Passo {number}: {title}',
  'cloud.lightboxTitle': 'Passo {number}: {title}',
  'cloud.lightboxCloseAria': 'Fechar visualização ampliada',

  // Guide Step 01
  'cloud.step01.short': 'Projeto',
  'cloud.step01.title': 'Criar (ou selecionar) um projeto no Google Cloud',
  'cloud.step01.menuPath': 'Topo do Console → Selecionar um projeto → Novo projeto',
  'cloud.step01.consoleLabel': 'Abrir Novo Projeto',
  'cloud.step01.imgAlt':
    'Tela do Google Cloud Console mostrando o seletor de projeto no topo e o formulário Novo projeto',
  'cloud.step01.imgCaption':
    'Tela "Novo projeto" no Google Cloud Console (não exige cartão de crédito)',
  'cloud.step01.i1':
    'Acesse o Google Cloud Console com sua conta Google e clique em **Selecionar um projeto** na barra superior (ou abra direto pelo botão *Abrir Novo Projeto*).',
  'cloud.step01.i2':
    'Em **Nome do projeto**, digite um nome fácil de identificar — por exemplo, `Tesla Play Center`. Em *Local*, deixe **Sem organização**.',
  'cloud.step01.i3':
    'Clique no botão azul **CRIAR**. Assim que concluir, confira se o projeto `Tesla Play Center` ficou selecionado no topo da tela.',

  // Guide Step 02
  'cloud.step02.short': 'Ativar API',
  'cloud.step02.title': 'Ativar a YouTube Data API v3',
  'cloud.step02.menuPath': 'Menu ☰ → APIs e serviços → Biblioteca → YouTube Data API v3',
  'cloud.step02.consoleLabel': 'Abrir YouTube Data API v3',
  'cloud.step02.imgAlt':
    'Tela da Biblioteca de APIs do Google Cloud mostrando a página da YouTube Data API v3 e o botão Ativar',
  'cloud.step02.imgCaption': 'Tela "APIs e serviços → Biblioteca → YouTube Data API v3"',
  'cloud.step02.i1': 'No menu lateral esquerdo, acesse **APIs e serviços → Biblioteca**.',
  'cloud.step02.i2':
    'Na caixa de pesquisa, digite `YouTube Data API v3` e clique no resultado oficial do Google (ícone vermelho do YouTube).',
  'cloud.step02.i3':
    'Clique no botão azul **ATIVAR** e aguarde alguns segundos até a página mudar para *Gerenciar*.',
  'cloud.step02.calloutTitle': 'Uso gratuito',
  'cloud.step02.calloutBody':
    'A YouTube Data API v3 possui cota gratuita de **10.000 unidades/dia**, mais do que suficiente para uso diário no veículo sem nenhum custo.',

  // Guide Step 03
  'cloud.step03.short': 'Tela OAuth',
  'cloud.step03.title': 'Configurar a Plataforma de Autenticação (Tela de Permissão OAuth)',
  'cloud.step03.menuPath': 'Menu ☰ → Plataforma de autenticação do Google → Visão geral → Começar',
  'cloud.step03.consoleLabel': 'Abrir Plataforma de Auth',
  'cloud.step03.imgAlt':
    'Tela Plataforma de autenticação do Google mostrando as 4 etapas iniciais com Público-alvo Externo selecionado',
  'cloud.step03.imgCaption':
    'Assistente inicial em "Plataforma de autenticação do Google" (antiga Tela de permissão OAuth)',
  'cloud.step03.i1':
    'No menu lateral, abra **Plataforma de autenticação do Google** (ou *APIs e serviços → Tela de permissão OAuth*, que redireciona para o mesmo lugar) e clique em **Começar**.',
  'cloud.step03.i2':
    'Em **Informações do app**, preencha o nome (ex.: `Tesla Play Center`) e escolha seu e-mail de suporte. Na etapa **Público-alvo**, selecione **Externo (External)** — obrigatório para contas pessoais `@gmail.com`.',
  'cloud.step03.i3':
    'Informe seu e-mail em **Informações de contato**, marque a caixa de concordância com a política do Google e clique em **CRIAR**.',

  // Guide Step 04
  'cloud.step04.short': 'Escopos e Testes',
  'cloud.step04.title': 'Adicionar Escopo do YouTube e Usuários de Teste',
  'cloud.step04.menuPath': 'Plataforma de autenticação → Acesso a dados  &  Público-alvo',
  'cloud.step04.consoleLabel': 'Abrir Acesso a Dados',
  'cloud.step04.secondaryLabel': 'Abrir Público-alvo',
  'cloud.step04.imgAlt':
    'Telas Acesso a dados (escopo youtube) e Público-alvo (Usuários de teste) na Plataforma de autenticação do Google',
  'cloud.step04.imgCaption':
    'Esquerda: escopo youtube em "Acesso a dados" • Direita: e-mails liberados em "Público-alvo"',
  'cloud.step04.i1':
    'Em **Acesso a dados (Data Access)**, clique em **Adicionar ou remover escopos**. Pesquise ou cole manualmente o escopo `{scope}` e marque também `userinfo.profile` e `userinfo.email`.',
  'cloud.step04.i2':
    'Clique em **Atualizar** no painel lateral e depois no botão azul **SALVAR** no rodapé da tela.',
  'cloud.step04.i3':
    'Agora abra **Público-alvo (Audience)** no menu esquerdo, role até **Usuários de teste (Test users)**, clique em **+ ADICIONAR USUÁRIOS**, informe o(s) e-mail(s) Gmail que você usará no carro e salve.',
  'cloud.step04.copyLabel': 'Escopo necessário da YouTube Data API v3:',
  'cloud.step04.calloutTitle': 'Importante — evita o erro "403: access_denied"',
  'cloud.step04.calloutBody':
    'Enquanto o aplicativo permanecer com status **Em teste (Testing)** — o ideal para uso pessoal, pois dispensa verificação formal do Google — **apenas** as contas cadastradas em *Usuários de teste* conseguem fazer login. Adicione todas as contas Google que desejar alternar no Tesla.',

  // Guide Step 05
  'cloud.step05.short': 'Cliente Web',
  'cloud.step05.title': 'Criar o ID do Cliente OAuth 2.0 (Aplicativo da Web)',
  'cloud.step05.menuPath': 'Plataforma de autenticação → Clientes → + Criar cliente',
  'cloud.step05.consoleLabel': 'Abrir Criar Cliente OAuth',
  'cloud.step05.imgAlt':
    'Tela Criar ID do cliente OAuth mostrando Aplicativo da Web, Origens JavaScript autorizadas e modal com o Client ID gerado',
  'cloud.step05.imgCaption':
    'Tela "Clientes → Criar ID do cliente OAuth" e janela com o Client ID gerado',
  'cloud.step05.i1':
    'Acesse **Clientes → + Criar cliente** (ou *APIs e serviços → Credenciais → + Criar credenciais → ID do cliente OAuth*) e em **Tipo de aplicativo** escolha **Aplicativo da Web**.',
  'cloud.step05.i2':
    'Dê um nome (ex.: `Tesla Play Center Web`). Em **Origens JavaScript autorizadas**, clique em **+ ADICIONAR URI** e cole exatamente a origem abaixo (**sem barra** `/` no final). Deixe *URIs de redirecionamento autorizados* em branco.',
  'cloud.step05.i3': 'Clique no botão azul **CRIAR**.',
  'cloud.step05.i4':
    'Na janela **Cliente OAuth criado**, copie o valor de **Seu ID do cliente** (termina em `.apps.googleusercontent.com`), cole no campo **Google OAuth 2.0 Client ID** à esquerda e clique em **Salvar Credenciais no Veículo**. (Não precisa copiar a *Chave secreta do cliente*.)',
  'cloud.step05.copyLabel': 'Valor exato para "Origens JavaScript autorizadas":',
  'cloud.step05.calloutTitle': 'Atenção à URL exata',
  'cloud.step05.calloutBody':
    'Coloque apenas protocolo + domínio (ex.: `{origin}`), sem caminho `/tesla-player` e sem barra final. Caso acesse o app por outro endereço HTTPS no futuro, basta adicionar outra URI nessa mesma lista.',

  // Guide Step 06
  'cloud.step06.short': 'Chave API',
  'cloud.step06.title': 'Criar Chave de API (Opcional) e Testar Login',
  'cloud.step06.menuPath': 'Menu ☰ → APIs e serviços → Credenciais → + Criar credenciais',
  'cloud.step06.consoleLabel': 'Abrir Credenciais',
  'cloud.step06.imgAlt':
    'Tela Credenciais do Google Cloud mostrando o menu + Criar credenciais, Chave de API e o modal com a chave gerada',
  'cloud.step06.imgCaption':
    'Tela "APIs e serviços → Credenciais → + Criar credenciais → Chave de API"',
  'cloud.step06.i1':
    'Esta etapa é **opcional**: serve apenas para buscar vídeos públicos ou importar playlists por ID antes de estar logado com sua conta Google. Se quiser ativá-la, abra **APIs e serviços → Credenciais** e clique em **+ CRIAR CREDENCIAIS** no topo.',
  'cloud.step06.i2': 'No menu suspenso, selecione **Chave de API**.',
  'cloud.step06.i3':
    'Copie a chave gerada (começa com `AIzaSy...`) e cole no campo **YouTube Data API v3 Key** à esquerda. Por segurança, clique em *Editar chave de API* no Google Cloud e restrinja-a apenas à **YouTube Data API v3** e ao site `{origin}/*`.',
  'cloud.step06.calloutTitle': 'Finalização no Tesla Play Center',
  'cloud.step06.calloutBody':
    'Com o **Client ID** salvo no painel à esquerda, clique em **Autenticar com Google OAuth 2.0**. Na tela do Google, se aparecer aviso de "app não verificado" (normal em modo teste), toque em *Avançado → Acessar (não seguro)* e confirme a permissão de leitura do YouTube.',

  // Reserved Module View
  'reserved.ariaLabel': 'Módulos Futuros: More Soon',
  'reserved.tab.plex': 'Plex Server',
  'reserved.tab.games': 'Jogos Web',
  'reserved.tab.radio': 'Rádios FM',
  'reserved.plannedFeatures': 'Recursos Planejados na Arquitetura',
  'reserved.protocols': 'Protocolos & Otimização Tesla',
  'reserved.hardwareReq': 'Requisitos de Hardware (MCU2 / MCU3):',
  'reserved.backToYoutube': 'Voltar ao Módulo YouTube Ativo',
  'reserved.cloudConfig': 'Configurações Google Cloud OAuth 2.0',

  // Built-in default catalog strings (mockYoutubeData)
  'mock.video.lofi.published': 'Mix Contínuo',
  'mock.video.lofi.views': '68K assistindo',
  'mock.video.lofi.desc':
    'Trilha sonora contínua de baixo consumo de CPU ideal para viagens noturnas e cruzeiro em Autopilot.',
  'mock.video.cybercab.published': 'Tesla Oficial',
  'mock.video.cybercab.views': '4.9M visualizações',
  'mock.video.cybercab.desc':
    'Apresentação oficial do ecossistema autônomo Tesla Cybercab e condução autônoma.',
  'mock.video.iss.published': 'ISS 4K',
  'mock.video.iss.views': '19K assistindo',
  'mock.video.iss.desc':
    'Vista oficial da Terra em 4K diretamente da cúpula da Estação Espacial Internacional (ISS) em órbita.',
  'mock.video.bbb.published': 'Benchmark 60fps',
  'mock.video.bbb.views': '22M visualizações',
  'mock.video.bbb.desc':
    'Filme aberto da Blender Foundation perfeito para testar decodificação de hardware 720p/1080p no MCU2 (Atom) e MCU3 (Ryzen).',
  'mock.video.sintel.published': 'Curta HD',
  'mock.video.sintel.views': '41M visualizações',
  'mock.video.sintel.desc':
    'Animação cinematográfica em alta definição com áudio espacial estéreo para teste do sistema de som automotivo.',
  'mock.video.tos.published': 'Curta Sci-Fi',
  'mock.video.tos.views': '11M visualizações',
  'mock.video.tos.desc':
    'Curta-metragem de ficção científica em live-action e CGI para reprodução contínua na tela central de 15" e 17".',
  'mock.video.synth.published': 'Synthwave Mix',
  'mock.video.synth.views': '12K assistindo',
  'mock.video.synth.desc':
    'Synthwave instrumental contínuo projetado para condução noturna com alto contraste.',
  'mock.video.spring.published': 'Cinema HD',
  'mock.video.spring.views': '8.4M visualizações',
  'mock.video.spring.desc':
    'Curta-metragem de alto contraste da Blender Studio ideal para telas OLED/LCD automotivas.',
  'mock.pl.night.title': 'Night Drive & Supercharger Lounge',
  'mock.pl.night.desc':
    'Sessões contínuas de Synthwave, Lofi e Ambient selecionadas para recarga no Supercharger e viagens em rodovia.',
  'mock.pl.night.channel': 'Tesla Play Curadoria',
  'mock.pl.cinema.title': 'Cinema Open Movies (Fila Contínua HD)',
  'mock.pl.cinema.desc':
    'Curtas de cinema digital com reprodução sequencial automática sem bloqueio de incorporação X-Frame-Options.',
  'mock.pl.cinema.channel': 'Blender Cinema HD',
  'mock.pl.space.title': 'Engenharia, Espaço & Autonomia',
  'mock.pl.space.desc':
    'Transmissões espaciais da NASA e eventos de engenharia automotiva.',
  'mock.pl.space.channel': 'Space & EV Tech',
  'mock.sub.tesla.desc':
    'Canal oficial da Tesla — Veículos elétricos, FSD, Energia e Robótica.',
  'mock.sub.lofi.desc':
    'Rádios e mixes Lofi Hip Hop e Synthwave para dirigir e relaxar.',
  'mock.sub.nasa.desc':
    'Transmissões da ISS, Terra em 4K, lançamentos orbitais e astronomia.',
  'mock.sub.blender.desc':
    'Filmes abertos em 60fps para testes de vídeo e áudio automotivo.',
};
