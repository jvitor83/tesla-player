export const en = {
  // App / Common
  'app.documentTitle': 'Tesla Play Center — Automotive Multimedia Center',
  'app.close': 'Close',
  'app.cancel': 'Cancel',
  'app.save': 'Save',
  'app.remove': 'Remove',
  'app.clear': 'Clear',
  'app.back': 'Back',
  'app.retry': 'Try again',
  'app.copy': 'Copy',
  'app.copied': 'Copied!',
  'app.optional': 'Optional',
  'app.required': 'Required',
  'app.defaultBadge': 'Default',
  'app.lastPlayback': 'Last Playback',

  // Left Navigation Dock
  'dock.ariaLabel': 'Fixed Side Menu (Automotive Dock)',
  'dock.youtube': 'YouTube',
  'dock.iptv': 'IPTV',
  'dock.settings': 'Settings',
  'dock.settingsTooltip': 'Open application configuration & language settings',
  'dock.disclaimerText': "DON'T WATCH & DRIVE",
  'dock.disclaimerTooltip':
    'Watching video while driving is prohibited in many countries. Use only when parked or as a passenger.',

  // Driving-while-watching Disclaimer Modal
  'disclaimer.title': 'Legal Notice: Do Not Watch While Driving',
  'disclaimer.p1':
    'Watching videos, TV, or any on-screen content while a vehicle is in motion is prohibited by law in many countries and regions (including the United States, European Union, Brazil, and others), and may result in fines, license points/suspension, and civil or criminal liability in the event of an accident.',
  'disclaimer.p2':
    'This application is intended for use only while the vehicle is PARKED (parking brake engaged) or by passengers. The driver must never watch or interact with the screen while driving.',
  'disclaimer.p3':
    'You are solely responsible for knowing and complying with traffic laws wherever you operate the vehicle. The developers of this application assume no liability for any misuse, traffic violation, damage, injury, or accident resulting from use while driving.',
  'disclaimer.checkbox':
    'I have read and agree: I will not watch content while driving and I assume full responsibility for my use of this application.',
  'disclaimer.acceptBtn': 'Accept and continue',
  'disclaimer.viewCloseBtn': 'Close notice',

  // Configuration / Settings Page
  'settings.ariaLabel': 'Application Configuration',
  'settings.eyebrow': 'CONFIGURATION',
  'settings.title': 'Application Settings',
  'settings.subtitle':
    'Configure display language, Stream Worker Gateway, Google Account language sync, cloud credentials, and legal notice details.',
  'settings.backToPlayer': 'Back to Player',

  'settings.language.title': 'Language',
  'settings.language.subtitle':
    'English is the default language. When you sign in with Google, your Google Account language is applied automatically if supported.',
  'settings.language.currentSourceLabel': 'Current language source:',
  'settings.language.sourceDefault': 'Default (English)',
  'settings.language.sourceGoogle': 'Synced from Google Account ({locale})',
  'settings.language.sourceManual': 'Manually selected in Settings',
  'settings.language.googleSignedInWithLocale':
    'Signed in as **{name}** · Google Account language detected: `{locale}` ({mapped}).',
  'settings.language.googleSignedInUnsupportedLocale':
    'Signed in as **{name}** · Google Account language `{locale}` is not supported yet — keeping default (English).',
  'settings.language.googleSignedInNoLocale':
    'Signed in as **{name}** · No language preference was returned by your Google Account — keeping default (English).',
  'settings.language.googleSignedOut':
    'Sign in with your Google Account in YouTube to automatically match your Google Account language (when available).',
  'settings.language.useGoogleBtn': 'Use Google Account language ({language})',
  'settings.language.resetDefaultBtn': 'Reset to Default (English)',

  'settings.worker.title': 'Stream Worker Gateway (YouTube & IPTV)',
  'settings.worker.subtitle':
    'Configure the shared Stream Worker URL and Access Token used to stream YouTube and proxy CORS / HTTP IPTV channels.',
  'settings.worker.statusActive': 'Active Worker URL: `{url}`',
  'settings.worker.statusMissing':
    'Not configured yet (using direct connection / public fallback).',
  'settings.worker.tokenConfigured': 'Access Token (Bearer Auth): **Configured**',
  'settings.worker.tokenNotSet': 'Access Token (Bearer Auth): **Not set**',
  'settings.worker.modalDesc':
    'Configure the URL and access token of your Stream Worker (`worker/server.py`, Android app, or Docker) for both YouTube and IPTV (`/iptv/proxy`). You can also configure everything in 1 click by opening `#worker=URL&token=YOUR_TOKEN` in the Tesla browser.',

  'settings.cloud.title': 'Google Cloud & YouTube OAuth 2.0',
  'settings.cloud.subtitle':
    'Manage your OAuth 2.0 Client ID, optional YouTube Data API v3 Key, and step-by-step setup guide.',
  'settings.cloud.statusConnected': 'Connected as **{name}**',
  'settings.cloud.statusConfigured': 'OAuth Client ID configured (not signed in)',
  'settings.cloud.statusMissing': 'OAuth Client ID not configured yet',
  'settings.cloud.openBtn': 'Open Google Cloud Setup',

  'settings.legal.title': 'Safety Disclaimer Record',
  'settings.legal.subtitle':
    'Local acceptance record for the driving-while-watching legal notice.',
  'settings.legal.acceptedAt':
    'Accepted on **{date}** (v{version}, language: `{language}`).',
  'settings.legal.notAccepted': 'Not accepted yet.',
  'settings.legal.readBtn': 'Read Legal Notice',

  // MediaSeekBar
  'seekbar.defaultAriaLabel': 'Video progress bar',
  'seekbar.valueText': '{current} of {duration}',
  'seekbar.seeking': 'Seeking...',

  // YouTube Module Panel
  'yt.panel.ariaLabel': 'YouTube Data API v3 Browser',
  'yt.search.placeholder': 'Search video or paste link...',
  'yt.search.ariaLabel': 'Search videos or paste YouTube URL',
  'yt.search.button': 'Search',
  'yt.account.switchTooltip': 'Switch or add YouTube account',
  'yt.account.renewing': 'Renewing...',
  'yt.account.count': '{count} accounts',
  'yt.account.switchLabel': 'Switch account',
  'yt.account.syncTooltip': 'Refresh feed, playlists, and Library via YouTube Data API v3',
  'yt.account.selectTooltip': 'Select a saved YouTube account or add another',
  'yt.account.accountsBtn': 'Accounts ({count})',
  'yt.account.loginTooltip': 'Sign in with Google Identity Services',
  'yt.account.loginBtn': 'Sign in',
  'yt.cloud.configTooltip': 'Configure OAuth 2.0 Client ID and YouTube Data API v3 Key',
  'yt.cloud.configAriaLabel': 'Cloud Settings',
  'yt.tabs.ariaLabel': 'YouTube Module Tabs',
  'yt.tabs.home': 'Home',
  'yt.tabs.playlists': 'Playlists ({count})',
  'yt.tabs.library': 'Library',
  'yt.tabs.subscriptions': 'Subscriptions',
  'yt.home.subscriptionFeed': 'Subscriptions Feed',
  'yt.home.trending': 'Trending',
  'yt.home.searchResults': 'Search Results',
  'yt.video.live': 'LIVE',
  'yt.video.playing': 'Playing',
  'yt.video.play': 'Play',
  'yt.video.saveToPlaylistTitle': 'Add or remove from playlist...',
  'yt.video.saveToPlaylistAria': 'Save "{title}" to playlist',
  'yt.playlists.videoCount': '{count} videos',
  'yt.playlists.playContinuous': 'Play Continuous Queue',
  'yt.playlists.newPlaylistBtn': 'New Playlist',
  'yt.playlists.itemsEyebrow': 'ENDPOINT: playlistItems.list',
  'yt.playlists.itemsHeading': 'Items in "{title}"',
  'yt.playlists.playAll': 'Play All',
  'yt.playlistModal.title': 'Save to playlist',
  'yt.playlistModal.createOnlyTitle': 'Create new playlist',
  'yt.playlistModal.closeAria': 'Close playlist modal',
  'yt.playlistModal.checking': 'Checking playlists...',
  'yt.playlistModal.filterPlaceholder': 'Filter playlists...',
  'yt.playlistModal.empty':
    'You do not have any playlists on this YouTube account yet.',
  'yt.playlistModal.noFilterMatches': 'No playlists match "{query}".',
  'yt.playlistModal.signInRequired':
    'Sign in with your Google Account to add or remove videos in your YouTube playlists.',
  'yt.playlistModal.signInBtn': 'Sign in with Google',
  'yt.playlistModal.writeScopeRequired':
    'Playlist editing requires YouTube manage permission (`youtube` scope). Authorize once to add, remove, or create playlists.',
  'yt.playlistModal.authorizeWriteBtn': 'Authorize playlist editing',
  'yt.playlistModal.addedToast': 'Added to "{title}"',
  'yt.playlistModal.removedToast': 'Removed from "{title}"',
  'yt.playlistModal.createdAndSavedToast':
    'Playlist "{title}" created and video added',
  'yt.playlistModal.createdToast': 'Playlist "{title}" created',
  'yt.playlistModal.newBtn': '+ New playlist',
  'yt.playlistModal.newTitleLabel': 'Playlist title',
  'yt.playlistModal.newTitlePlaceholder': 'e.g. Road Trip Favorites',
  'yt.playlistModal.privacyLabel': 'Privacy',
  'yt.playlistModal.privacyPrivate': 'Private',
  'yt.playlistModal.privacyUnlisted': 'Unlisted',
  'yt.playlistModal.privacyPublic': 'Public',
  'yt.playlistModal.createAndAddBtn': 'Create & add',
  'yt.playlistModal.createBtn': 'Create playlist',
  'yt.playlistModal.creatingBtn': 'Creating...',
  'yt.library.likedBtn': 'Liked Videos ({count})',
  'yt.library.historyBtn': 'Vehicle History ({count})',
  'yt.library.clearHistory': 'Clear History',
  'yt.library.likedTitle': 'Liked Videos',
  'yt.library.historyTitle': 'Recent History',
  'yt.subscriptions.viewChannelVideos': 'View channel videos →',
  'yt.accountsModal.title': 'YouTube Accounts',
  'yt.accountsModal.closeAria': 'Close account switcher',
  'yt.accountsModal.desc':
    'Select a saved account to switch instantly (or re-authenticate with 1 tap if the session expired).',
  'yt.accountsModal.empty':
    'No saved accounts yet. Add your first Google Account below.',
  'yt.accountsModal.activeAutoRenew': 'Active now • auto-renewal',
  'yt.accountsModal.selectedTapRenew': 'Selected • tap to renew now',
  'yt.accountsModal.validInstant': 'Valid session • instant switch',
  'yt.accountsModal.expiredTapAuth': 'Session expired • tap to sign in',
  'yt.accountsModal.removeTitle': 'Remove {name} from this vehicle',
  'yt.accountsModal.removeAria': 'Remove {name}',
  'yt.accountsModal.signOut': 'Sign Out',
  'yt.accountsModal.addAccount': 'Add Account',

  // YouTube Player Deck
  'yt.player.ariaLabel': 'Integrated YouTube Player',
  'yt.player.seekAria': 'YouTube video progress',
  'yt.player.minimizeAria': 'Minimize video',
  'yt.player.maximizeAria': 'Maximize video',
  'yt.player.minimizeTitle': 'Minimize',
  'yt.player.maximizeTitle': 'Maximize',
  'yt.player.repeatQueueAria': 'Repeat: Queue. Tap to switch to single track',
  'yt.player.repeatQueueTitle': 'Repeat: Queue (entire playlist)',
  'yt.player.repeatQueueLabel': 'Queue',
  'yt.player.repeatTrackAria': 'Repeat: 1 track. Tap to turn off',
  'yt.player.repeatTrackTitle': 'Repeat: 1 Track',
  'yt.player.repeatTrackLabel': '1x',
  'yt.player.repeatOffAria': 'Repeat: Off. Tap to repeat queue',
  'yt.player.repeatOffTitle': 'Repeat: Off',
  'yt.player.repeatQueueStatus': 'Queue repeat enabled (restarts after last item)',
  'yt.player.repeatTrackStatus': 'Single-track repeat enabled (loops current video)',
  'yt.player.repeatOffStatus': 'Repeat off (plays through end of queue)',
  'yt.player.prevAria': 'Previous playlist video',
  'yt.player.prevTitle': 'Previous Video',
  'yt.player.pauseAria': 'Pause video',
  'yt.player.playAria': 'Play video',
  'yt.player.pauseTitle': 'Pause',
  'yt.player.playTitle': 'Play',
  'yt.player.nextAria': 'Next playlist video',
  'yt.player.nextTitle': 'Next Video',
  'yt.player.queueAria': 'Show playback queue',
  'yt.player.queueTitle': 'Playlist Queue',
  'yt.player.openExternalTitle': 'Open video on YouTube in a new tab',
  'yt.player.workerTitle': 'Configure Stream Worker Gateway (URL and Access Token)',
  'yt.player.workerActive': 'Worker Active',
  'yt.player.workerInactive': 'Stream Worker',
  'yt.player.queueHeading': 'Playback Queue: {title}',
  'yt.player.currentSelection': 'Current Selection',
  'yt.player.closeQueue': 'Close Queue',
  'yt.workerModal.title': 'Stream Worker Gateway',
  'yt.workerModal.desc':
    'Configure the URL and access token of your Python Worker (e.g. Asuswrt-Merlin / Tailscale). You can also configure everything in 1 click by opening `#worker=URL&token=YOUR_TOKEN` in the Tesla browser.',
  'yt.workerModal.urlLabel': 'Worker URL:',
  'yt.workerModal.urlPlaceholder': 'https://your-router.ts.net',
  'yt.workerModal.tokenLabel': 'Access Token (Bearer Auth):',
  'yt.workerModal.tokenPlaceholder': 'Contents of /opt/etc/tesla-worker/.token',
  'yt.workerModal.hint':
    'See `worker/README.md` to generate the token on Asuswrt-Merlin and use the magic link `#worker=...&token=...`.',
  'yt.workerModal.copyMagicLinkTitle':
    'Copies a link with #worker=...&token=... that configures Tesla automatically without typing',
  'yt.workerModal.linkCopied': 'Link Copied!',
  'yt.workerModal.copyLink': 'Copy Link (#)',
  'yt.workerModal.saveAndConnect': 'Save & Connect',

  // Worker pairing via QR code
  'pairing.start':
    'Set up from my phone (QR code)',
  'pairing.startHint':
    'No typing on the car screen: scan a QR code with your phone and send the Worker URL + token from there.',
  'pairing.scanTitle':
    'Scan with your phone camera',
  'pairing.step1':
    'Point the phone camera at the QR code and open the link.',
  'pairing.step2':
    'Android with the Tesla Worker app: tap "Open in app" and send. Router/Docker/Cloudflare worker: fill in URL + token on the phone page.',
  'pairing.step3':
    'Done! This screen receives the settings automatically.',
  'pairing.statusConnecting':
    'Connecting to the pairing relay...',
  'pairing.statusListening':
    'Waiting for your phone...',
  'pairing.statusReconnecting':
    'Reconnecting to the relay (still waiting)...',
  'pairing.statusError':
    'Relay unavailable. Generate a new QR code.',
  'pairing.privacy':
    'End-to-end encrypted: the key exists only inside the QR code; the relay (ppng.io) only streams ciphertext and stores nothing. Valid for 30 minutes.',
  'pairing.newQr':
    'New QR code',
  'pairing.expired':
    'This QR code expired. Generate a new one to continue.',
  'pairing.successTitle':
    'Worker received from the phone and saved!',
  'pairing.successHint':
    'Connection settings applied. You can close this window.',

  // App-level YouTube status banners & API strings
  'yt.status.syncing':
    'Syncing subscriptions feed, playlists, and Liked Videos via YouTube Data API v3...',
  'yt.status.tokenExpiredRenewing':
    'Token expired. Renewing authentication automatically...',
  'yt.status.syncedWithFeed':
    'Account synced: {count} recent videos from your subscriptions in Home.',
  'yt.status.syncedGeneric':
    'Google Account synced successfully via YouTube Data API v3.',
  'yt.status.apiQueryFailed': 'Failed to query YouTube Data API v3',
  'yt.status.missingClientId':
    'Enter your Google OAuth 2.0 Client ID below to start the Google Identity Services flow.',
  'yt.status.waitingGsi':
    'Waiting for Google Identity Services script (accounts.google.com/gsi/client). Check HTTPS connection.',
  'yt.status.sessionExpiredTapTop':
    'Google session expired. Tap your account at the top to reconnect.',
  'yt.status.oauthError': 'OAuth 2.0 Error: {detail}',
  'yt.status.accessDenied': 'Access denied',
  'yt.status.oauthPopupInterrupted': 'OAuth popup interrupted: {detail}',
  'yt.status.checkAuthorizedOrigin': 'Check the authorized origin',
  'yt.status.renewingForAccount': 'Renewing Google session for {name}...',
  'yt.status.loggedOut':
    'Signed out. Your accounts remain saved in the account switcher.',
  'yt.status.accountRemoved': 'Account "{name}" removed from this vehicle.',
  'yt.status.loadingPlaylist': 'Loading playlistItems.list for "{title}"...',
  'yt.status.playlistQueryError': 'Error querying playlistItems.list',
  'yt.status.trendingRequiresAuth':
    'Sign in with Google OAuth or configure a YouTube API Key to load Trending videos.',
  'yt.status.loadingTrending': 'Loading Trending videos on YouTube...',
  'yt.status.trendingEmpty': 'No Trending videos returned right now.',
  'yt.status.trendingError': 'Error loading Trending videos.',
  'yt.status.directVideoTitle': 'Direct YouTube Video ({id})',
  'yt.status.directVideoChannel': 'Direct YouTube Load',
  'yt.status.directVideoQueue': 'Direct Link',
  'yt.status.playingDirectVideo': 'Playing direct video ({id}).',
  'yt.status.searchingApi': 'Searching "{query}" on YouTube Data API v3...',
  'yt.status.searchApiFallback':
    'API search error. Showing filtered built-in catalog.',
  'yt.status.searchLocalCount':
    'Showing {count} result(s) from the built-in catalog. Connect Google OAuth or an API Key to search all of YouTube.',
  'yt.status.searchTip':
    'Tip: Paste any YouTube video URL or ID in search to play it immediately, or configure your API Key in Cloud settings.',
  'yt.status.loadingChannelUploads': 'Loading uploads from {title}...',

  // YouTube API service strings
  'yt.api.now': 'just now',
  'yt.api.minutesAgo': '{count}m ago',
  'yt.api.hoursAgo': '{count}h ago',
  'yt.api.daysAgo': '{count}d ago',
  'yt.api.views': '{count} views',
  'yt.api.fallbackDriverName': 'Tesla Driver (Google Account)',
  'yt.api.fallbackUserName': 'YouTube User',
  'yt.api.untitledPlaylist': 'Untitled Playlist',
  'yt.api.syncedPlaylistDesc': 'Playlist synced via YouTube Data API v3',
  'yt.api.myLibrary': 'My Library',
  'yt.api.untitledVideo': 'Untitled Video',
  'yt.api.subscribedChannel': 'Subscribed Channel',
  'yt.api.trendingVideo': 'Trending Video',
  'yt.api.youtubeVideo': 'YouTube Video',
  'yt.api.errPlaylists': 'Error in playlists.list ({status}): {body}',
  'yt.api.errPlaylistItems': 'Error in playlistItems.list ({status}): {body}',
  'yt.api.errPlaylistInsert': 'Could not add to playlist ({status}): {body}',
  'yt.api.errPlaylistDelete': 'Could not remove from playlist ({status}): {body}',
  'yt.api.errPlaylistCreate': 'Could not create playlist ({status}): {body}',
  'yt.api.errLiked': 'Error loading Liked Videos ({status}): {body}',
  'yt.api.errSubscriptions': 'Error in subscriptions.list ({status}): {body}',
  'yt.api.errTrending': 'Error loading Trending videos ({status}): {body}',
  'yt.api.errSearch': 'Error in YouTube Data API v3 search ({status}): {body}',

  // LocalModeCanvasPlayer & CORS Stream Resolver
  'localPlayer.init': 'Initializing MP4Box.js + TinyH264 WASM Web Worker...',
  'localPlayer.streaming':
    'Streaming YouTube ({videoId}) • MP4Box.js + WASM Worker -> {renderer} <canvas> @ 30fps + <audio>',
  'localPlayer.resumingAt': 'Resuming playback at {time}...',
  'localPlayer.attemptPrefix': 'Attempt {attempt}/{max}: ',
  'localPlayer.retryingIn1s':
    '{message} Retrying in 1s... (attempt {attempt}/{max})',
  'localPlayer.connectingWorker':
    '{prefix}Connecting YouTube stream ({videoId}) via Stream Worker Gateway...',
  'localPlayer.workerNoH264':
    'Could not extract H.264 atoms from stream ({videoId}) via Stream Worker.',
  'localPlayer.workerResolveFailed':
    'Stream Worker could not resolve "{title}" ({videoId}).',
  'localPlayer.streamUnavailableRetry':
    'Stream unavailable for ({videoId}). Retrying in 1s...',
  'localPlayer.connectingDirect': '{prefix}Connecting YouTube stream "{title}" ({videoId})...',
  'localPlayer.loadFailed': 'Could not load stream for "{title}" ({videoId}).',
  'localPlayer.resolvingPublic':
    '{prefix}Resolving YouTube stream "{title}" ({videoId}) via Piped / Invidious CORS...',
  'localPlayer.connectingInstance':
    '{prefix}Connecting MP4Box.js + WASM to YouTube stream ({videoId}) via {instance}...',
  'localPlayer.noCompatibleH264':
    'The returned stream for "{title}" ({videoId}) does not contain compatible H.264 MP4 atoms.',
  'localPlayer.demuxFailedRetry':
    'Failed to demux MP4 ({videoId}). Retrying in 1s...',
  'localPlayer.publicBlocked':
    'Public CORS instances (Piped / Invidious) temporarily blocked or rate-limited direct extraction of "{title}" ({videoId}). Configure Stream Worker to retry.',
  'localPlayer.publicUnavailableRetry':
    'Direct stream unavailable on public instances for ({videoId}). Retrying in 1s...',
  'localPlayer.demuxError': 'Error demuxing MP4 stream',
  'localPlayer.videoLoadError': 'Error loading video "{title}" ({videoId}): {msg}',
  'localPlayer.streamError': 'Stream error ({videoId}): {msg}',
  'localPlayer.retryingLabel':
    'Retrying in 1s... (attempt {attempt}/{max})',
  'localPlayer.skippingNext':
    'Failed after {max} attempts. Skipping to the next track...',
  'localPlayer.exhausted': 'Could not load after {max} attempts.',
  'localPlayer.retryBtn': 'Try Again ({videoId})',

  // Direct YouTube IFrame Player (when Stream Worker is not configured)
  'iframePlayer.loading': 'Loading "{title}" ({videoId}) via YouTube player...',
  'iframePlayer.embedDisabled':
    'Embedded playback is unavailable or restricted by YouTube for "{title}" ({videoId}). Configure Stream Worker in Settings or open the video on YouTube.',
  'iframePlayer.videoUnavailable':
    '"{title}" ({videoId}) is unavailable, private, or removed on YouTube.',
  'iframePlayer.configError':
    'YouTube rejected embedded playback for "{title}" ({videoId}) due to player/referrer settings (Error 153). Configure Stream Worker in Settings to play directly.',
  'iframePlayer.invalidVideo':
    'Invalid YouTube video ID for "{title}" ({videoId}).',
  'iframePlayer.html5Error':
    'The YouTube HTML5 player could not play "{title}" ({videoId}) in this browser.',
  'iframePlayer.playbackError':
    'YouTube player could not load "{title}" ({videoId}) (Error {code}).',
  'iframePlayer.apiLoadFailed':
    'Could not load the YouTube player for "{title}" ({videoId}). Check your internet connection or configure Stream Worker.',
  'iframePlayer.skippingNext': 'Skipping to the next track...',

  'cors.workerUnauthorized':
    'Invalid or missing Worker access token (HTTP 401). Set the token in Worker settings or open your setup link (#worker=...&token=...).',
  'cors.youtubeBotCheck':
    'YouTube blocked the Worker IP with anti-bot verification ("Sign in to confirm you\'re not a bot"). Try another video or check your Worker setup.',
  'cors.youtubeUnplayable':
    'YouTube reported this video as unavailable or restricted for this region/account ({detail}).',
  'cors.streamForbidden':
    'YouTube temporarily rejected media download for this stream (HTTP 403). Retrying automatically or try another video.',
  'cors.workerUnreachable':
    'Could not reach the Worker ({detail}). Check the configured URL.',
  'cors.workerFailed': 'Worker could not resolve the video: {detail}.',
  'cors.workerHttpStatus': 'Stream Worker responded HTTP {status}',
  'cors.blockedWorker': 'Blocked on Stream Worker',
  'cors.unavailablePublic': 'Unavailable on public instances',
  'cors.noStreamAvailable': 'No CORS stream available ({id})',

  // IPTV Module & Channel Panel
  'iptv.fallbackPlaylistUrl': 'IPTV Playlist (URL)',
  'iptv.fallbackLocalFile': 'Local M3U File',
  'iptv.fallbackDirectHls': 'Direct HLS Stream',
  'iptv.defaultGroupUncategorized': 'Uncategorized',
  'iptv.defaultGroupGeneral': 'General',
  'iptv.defaultGroupDirect': 'Direct Stream',
  'iptv.defaultGroupLive': 'Live TV',
  'iptv.defaultGroupMovies': 'Movies',
  'iptv.defaultGroupSeries': 'Series',
  'iptv.fallbackChannelName': 'Channel {id}',
  'iptv.fallbackMovieName': 'Movie {id}',
  'iptv.fallbackSeriesName': 'Series {id}',
  'iptv.seasonName': 'Season {num}',

  'iptv.tab.live.headerTitle': 'IPTV · Channels',
  'iptv.tab.live.label': 'Channels',
  'iptv.tab.live.all': 'All Channels',
  'iptv.tab.live.singular': 'channel',
  'iptv.tab.live.plural': 'channels',
  'iptv.tab.live.emptyTitle': 'No live channels in this playlist',
  'iptv.tab.live.emptyDesc':
    'This playlist does not contain live channels. Switch to Movies or Series above.',
  'iptv.tab.live.searchEmptyTitle': 'No channels found',

  'iptv.tab.movie.headerTitle': 'IPTV · Movies',
  'iptv.tab.movie.label': 'Movies',
  'iptv.tab.movie.all': 'All Movies',
  'iptv.tab.movie.singular': 'movie',
  'iptv.tab.movie.plural': 'movies',
  'iptv.tab.movie.emptyTitle': 'No movies in this playlist',
  'iptv.tab.movie.emptyDesc':
    'This playlist does not contain VOD movies. Switch to Channels or Series above.',
  'iptv.tab.movie.searchEmptyTitle': 'No movies found',

  'iptv.tab.series.headerTitle': 'IPTV · Series',
  'iptv.tab.series.label': 'Series',
  'iptv.tab.series.all': 'All Series',
  'iptv.tab.series.singular': 'series',
  'iptv.tab.series.plural': 'series',
  'iptv.tab.series.emptyTitle': 'No series in this playlist',
  'iptv.tab.series.emptyDesc':
    'This playlist does not have series loaded yet. For Xtream servers, tap the refresh button at the top to download the Series catalog.',
  'iptv.tab.series.searchEmptyTitle': 'No series found',

  'iptv.tab.favorites.headerTitle': 'IPTV · Favorites',
  'iptv.tab.favorites.label': 'Favorites',
  'iptv.tab.favorites.all': 'Favorites',
  'iptv.tab.favorites.singular': 'favorite',
  'iptv.tab.favorites.plural': 'favorites',
  'iptv.tab.favorites.emptyTitle': 'No favorites saved yet',
  'iptv.tab.favorites.emptyDesc':
    'Tap the heart button on any channel, movie, or series to add it to this list.',
  'iptv.tab.favorites.searchEmptyTitle': 'No favorites found',
  'iptv.tab.favorites.typeLive': 'Channel',
  'iptv.tab.favorites.typeMovie': 'Movie',
  'iptv.tab.favorites.typeSeries': 'Series',

  'iptv.favorite.addAria': 'Add "{name}" to Favorites',
  'iptv.favorite.removeAria': 'Remove "{name}" from Favorites',
  'iptv.favorite.addTitle': 'Add to Favorites',
  'iptv.favorite.removeTitle': 'Remove from Favorites',
  'iptv.favorite.addSeriesTitle': 'Add series "{name}" to Favorites',
  'iptv.favorite.removeSeriesTitle': 'Remove series "{name}" from Favorites',

  'iptv.panel.ariaLabel': 'IPTV Groups',
  'iptv.panel.favoritesListAria': 'Favorites list',
  'iptv.panel.resultSingular': 'result',
  'iptv.panel.resultPlural': 'results',
  'iptv.panel.groupsAndItems': '{groups} groups · {items} {unit}',
  'iptv.panel.loadListBtn': 'Load Playlist',
  'iptv.panel.refreshTooltip': 'Reload playlist from URL',
  'iptv.panel.clearTooltip': 'Remove saved playlist',
  'iptv.panel.urlPlaceholder': 'Paste M3U/M3U8 URL or Xtream get.php link',
  'iptv.panel.clearUrlAria': 'Clear URL',
  'iptv.panel.loadUrlBtn': 'Load URL',
  'iptv.panel.uploadFileBtn': 'Upload .m3u / .m3u8 file',
  'iptv.panel.loadQrBtn': 'Send URL via QR Code',
  'iptv.qr.title': 'Send playlist URL from your phone',
  'iptv.qr.step1': 'Point your phone camera at the QR code and open the link.',
  'iptv.qr.step2':
    'Paste your M3U/M3U8 or Xtream link (or enter Server + Username + Password) and tap Send.',
  'iptv.qr.step3': 'Done! Your playlist loads here automatically.',
  'iptv.panel.configureWorkerBtn': 'Configure Worker',
  'iptv.panel.globalSearchPlaceholder':
    'Search across Channels, Movies, and Series...',
  'iptv.panel.globalSearchAria': 'Global search across Channels, Movies, and Series',
  'iptv.panel.clearSearchAria': 'Clear search',
  'iptv.panel.tabsAria': 'Switch between Channels, Movies, Series, and Favorites',
  'iptv.panel.tabMatchesTitle': '{count} results in {label}',
  'iptv.panel.tabTotalTitle': '{count} in {label}',
  'iptv.panel.searchResultsAria': 'Search results in {label}',
  'iptv.panel.categoriesAria': '{label} categories',
  'iptv.panel.restoringTitle': 'Restoring last IPTV playlist...',
  'iptv.panel.restoringDesc': 'Loading locally saved groups and channels.',
  'iptv.panel.emptyTitle': 'Load your IPTV playlist',
  'iptv.panel.emptyDesc':
    'Paste your `.m3u` / `get.php` playlist URL or upload a file above. Content is organized into **Channels**, **Movies**, and **Series** here, and items in the selected group appear below the player on the left.',
  'iptv.panel.noSearchResults': 'No results in **{tab}** for `{query}`.',
  'iptv.panel.seeOtherMatches': 'See {count} in {label}',
  'iptv.panel.clearSearchBtn': 'Clear search',
  'iptv.panel.seriesMetaFallback': ' · Series',
  'iptv.panel.episodesBadge': 'Episodes',
  'iptv.panel.playingBadge': 'Playing',
  'iptv.panel.showMoreResults': 'Show more results ({visible} of {total})',
  'iptv.panel.refreshListBtn': 'Refresh playlist',
  'iptv.panel.showMoreGroups': 'Show more groups ({visible} of {total})',

  'iptv.status.searchGroupLabel': 'Search: "{query}"',
  'iptv.status.xtreamNoCreds':
    'Xtream credentials unavailable to load episodes for this series.',
  'iptv.status.seriesNoEpisodes':
    'No episodes available for this series on the server.',
  'iptv.status.seriesLoadFailed':
    'Failed to load seasons and episodes for this series.',
  'iptv.status.noValidChannels':
    'No valid channels (#EXTINF + http/https URL) were found in this playlist.',
  'iptv.status.savingLocal': 'Saving channels locally (IndexedDB)...',
  'iptv.status.invalidUrl':
    'Enter a valid URL starting with http:// or https://.',
  'iptv.status.connectingServer': 'Connecting to IPTV server...',
  'iptv.status.xtreamMetaName': '{host} (Channels · Movies · Series)',
  'iptv.status.xtreamFastNotice':
    'Xtream fast mode: {parts} loaded via player_api.php.',
  'iptv.status.xtreamFallbackM3u':
    'Xtream API unavailable — downloading M3U playlist in streaming mode...',
  'iptv.status.downloadingM3u':
    'Downloading full M3U playlist (streaming mode)...',
  'iptv.status.receivedProgress': 'Received {mb} MB · {count} items...',
  'iptv.status.memoryCapNotice':
    'limited to {count} items to protect browser memory',
  'iptv.status.loadUrlFailed':
    'Could not load the M3U playlist from the provided URL.',
  'iptv.status.readingFile': 'Reading {name} ({mb} MB)...',
  'iptv.status.processedFile':
    'Processed {readMb} / {totalMb} MB · {count} items...',
  'iptv.status.readFileFailed': 'Failed to read the selected M3U file.',

  'iptv.xtream.loadingLiveCats':
    'Xtream server detected ({host}) — loading Live TV categories...',
  'iptv.xtream.downloadingLive':
    'Downloading Live TV channels via Xtream API ({count} categories)...',
  'iptv.xtream.loadingVodCats':
    '{live} channels ready — loading Movies categories...',
  'iptv.xtream.downloadingVod':
    'Downloading Movies catalog via Xtream API ({count} categories)...',
  'iptv.xtream.loadingSeriesCats':
    '{live} channels + {vod} movies ready — loading Series categories...',
  'iptv.xtream.downloadingSeries':
    'Downloading Series catalog via Xtream API ({count} categories)...',

  'iptv.workerModal.title': 'Stream Worker Gateway (IPTV & YouTube)',
  'iptv.workerModal.desc':
    'Use the same Python Worker (`worker/server.py`) to bypass CORS blocks and `http://` channels in Tesla\'s HTTPS browser via `/iptv/proxy`.',
  'iptv.workerModal.saveAndReconnect': 'Save & Reconnect',

  // IPTV Player Deck
  'iptv.deck.ariaLabel': 'IPTV Player in Drive Mode',
  'iptv.deck.seekAria': 'IPTV VOD progress',
  'iptv.deck.defaultTitle': 'IPTV Drive Player',
  'iptv.deck.noActiveList': 'No active playlist',
  'iptv.deck.liveBadge': 'LIVE',
  'iptv.deck.viaWorker': 'Worker',
  'iptv.deck.direct': 'Direct',
  'iptv.deck.prevAria': 'Previous channel',
  'iptv.deck.prevTitle': 'Previous Channel',
  'iptv.deck.pauseAria': 'Pause channel',
  'iptv.deck.playAria': 'Play channel',
  'iptv.deck.nextAria': 'Next channel',
  'iptv.deck.nextTitle': 'Next Channel',
  'iptv.deck.reconnectAria': 'Reconnect channel',
  'iptv.deck.reconnectTitle': 'Reconnect stream',
  'iptv.deck.toggleChannelsAria': 'Show channels in group',
  'iptv.deck.toggleChannelsTitle': 'Group Channels',
  'iptv.deck.workerTitle':
    'Configure Stream Worker Gateway (CORS / HTTP proxy for IPTV)',
  'iptv.deck.backToSeriesTitle': 'Back to series list',
  'iptv.deck.loadingEpisodes': 'Loading episodes...',
  'iptv.deck.episodeSingular': 'episode',
  'iptv.deck.episodePlural': 'episodes',
  'iptv.deck.filterEpisode': 'Filter episode...',
  'iptv.deck.filterSeries': 'Filter series...',
  'iptv.deck.filterMovie': 'Filter movie...',
  'iptv.deck.filterChannel': 'Filter channel...',
  'iptv.deck.filterFavorite': 'Filter favorite...',
  'iptv.deck.clearFilterAria': 'Clear filter',
  'iptv.deck.seasonsAria': 'Series seasons',
  'iptv.deck.loadingSeriesInfo': 'Loading seasons and episodes for {name}...',
  'iptv.deck.emptyFilteredEpisodes': 'No episodes found in this season.',
  'iptv.deck.emptyFilteredSeries': 'No series found in this category.',
  'iptv.deck.emptyFilteredMovies': 'No movies found in this category.',
  'iptv.deck.emptyFilteredChannels': 'No channels found in this group.',
  'iptv.deck.emptyFilteredFavorites': 'No favorites match this filter.',
  'iptv.deck.emptySeriesSelection': 'No series available in this selection.',
  'iptv.deck.emptyMoviesSelection': 'No movies available in this selection.',
  'iptv.deck.emptyLiveSelection': 'Load a playlist and select a group on the right.',
  'iptv.deck.emptyFavoritesSelection':
    'Tap the heart button on a channel, movie, or series to save it here.',
  'iptv.deck.showMoreEpisodes': 'Show more episodes',
  'iptv.deck.showMoreSeries': 'Show more series',
  'iptv.deck.showMoreMovies': 'Show more movies',
  'iptv.deck.showMoreChannels': 'Show more channels',
  'iptv.deck.showMoreFavorites': 'Show more favorites',
  'iptv.deck.countOf': '({visible} of {total})',
  'iptv.deck.mediaArtistFallback': 'IPTV Live',
  'iptv.deck.mediaAlbumFallback': 'Tesla Play Center · IPTV',
  'iptv.deck.documentTitle': 'IPTV | Tesla Play Center',

  // IPTV Canvas Player, HLS & Transport errors
  'iptv.canvas.selectToPlay': 'Select a channel to start playback.',
  'iptv.canvas.selectFromList': 'Select a channel from the list on the right to play.',
  'iptv.canvas.unsupportedVideoCodec':
    'Video codec {codec} ({codecString}) is not supported by this browser.',
  'iptv.canvas.decoderInitFailed': 'Failed to initialize video decoder.',
  'iptv.canvas.reconnecting':
    'Reconnecting "{name}" (attempt {attempt}/{max})...',
  'iptv.canvas.connecting': 'Connecting "{name}"...',
  'iptv.canvas.loadingHlsWorker': 'Loading HLS segments via Stream Worker...',
  'iptv.canvas.loadingHlsDirect': 'Loading HLS segments (direct)...',
  'iptv.canvas.emptyResponse':
    'The IPTV server closed the connection without sending data.',
  'iptv.canvas.receivingMp4Worker': 'Receiving MP4 stream via Stream Worker...',
  'iptv.canvas.receivingMp4Direct': 'Receiving MP4 stream (direct)...',
  'iptv.canvas.mkvUnsupported':
    'MKV container is not supported in the Canvas player without transcoding. Choose an MP4 movie or a TS/HLS live channel.',
  'iptv.canvas.htmlReturned':
    'The server returned HTML instead of a video stream (expired or blocked link).',
  'iptv.canvas.receivingTsLiveWorker':
    'Receiving live MPEG-TS via Stream Worker...',
  'iptv.canvas.receivingTsLiveDirect': 'Receiving live MPEG-TS (direct)...',
  'iptv.canvas.receivingTsWorker': 'Receiving MPEG-TS via Stream Worker...',
  'iptv.canvas.receivingTsDirect': 'Receiving MPEG-TS (direct)...',
  'iptv.canvas.streamEndedReconnecting':
    'Stream ended by server. Reconnecting in {seconds}s...',
  'iptv.canvas.connectFailed': 'Failed to connect to IPTV channel.',
  'iptv.canvas.retryingError':
    '{msg} Attempting to reconnect ({attempt}/{max})...',
  'iptv.canvas.noChannelTitle': 'No channel selected',
  'iptv.canvas.noChannelDesc':
    'Load an M3U/M3U8 playlist on the right (by URL or file) and tap a channel to watch in Drive Mode.',
  'iptv.canvas.reconnectBtn': 'Reconnect',
  'iptv.canvas.configureWorkerBtn': 'Configure Stream Worker',
  'iptv.audio.ac3Unsupported':
    'Dolby AC-3/E-AC-3 audio is not natively decoded by this browser.',
  'iptv.audio.dtsUnsupported':
    'DTS audio is not natively decoded by this browser.',

  'iptv.hls.noVariants': 'HLS master playlist contains no playable variants.',
  'iptv.hls.selectingVariant': 'Selecting HLS variant ({res})...',
  'iptv.hls.invalidMediaManifest': 'Invalid secondary HLS manifest.',
  'iptv.hls.encryptedUnsupported':
    'Encrypted HLS stream ({method}) is not supported in this player without DRM.',
  'iptv.hls.liveStalled': 'Live HLS playlist stopped receiving new segments.',

  'iptv.transport.timeout': 'Timed out after {seconds}s',
  'iptv.transport.mixedContent':
    'This link uses HTTP (insecure) and is blocked by Tesla\'s HTTPS browser. Configure Stream Worker in Settings to proxy it securely.',
  'iptv.transport.corsBlocked':
    'The IPTV server blocked direct access (CORS). Configure Stream Worker to play this channel.',
  'iptv.transport.workerUnreachable':
    'Failed to contact Stream Worker ({msg}). Check that your Worker is updated and reachable.',
  'iptv.transport.workerUnauthorized':
    'Stream Worker token is invalid or missing (HTTP 401). Check your Worker configuration.',
  'iptv.transport.workerNotFound':
    'Stream Worker returned HTTP 404 on /iptv/proxy. Update worker/server.py on your router to enable IPTV support.',
  'iptv.transport.proxyError': 'IPTV proxy error ({details}).',
  'iptv.transport.upstreamHttp':
    'IPTV server returned HTTP {status} (the provider may have failed generating a very large playlist).',
  'iptv.transport.directHttp': 'IPTV server returned HTTP {status}.',
  'iptv.transport.directBlocked':
    'Direct access blocked by CORS or network unavailable. Configure Stream Worker (with /iptv/proxy) to load this source.',

  // Cloud / OAuth Configuration View (RoadmapAndCloudView)
  'cloud.ariaLabel': 'Google Cloud OAuth 2.0 Configuration',
  'cloud.eyebrow': 'CONFIGURATION & CREDENTIALS',
  'cloud.title': 'Google Cloud OAuth 2.0 Configuration',
  'cloud.subtitle':
    'Configure your YouTube Data API v3 credentials following the illustrated step-by-step guide to sync your playlists, subscriptions, and Liked Videos.',
  'cloud.goToYoutube': 'Go to YouTube Player',
  'cloud.cardTitle': 'Google Cloud Console Credentials',
  'cloud.cardSubtitle':
    'Stored locally in the vehicle browser (`localStorage`) or via `.env`',
  'cloud.clientIdLabel': 'Google OAuth 2.0 Client ID (Web Application)',
  'cloud.clientIdPlaceholder': 'e.g. 1234567890-abcdefg.apps.googleusercontent.com',
  'cloud.clientIdHint':
    'Required for Google Identity Services sign-in with scope `{scope}`',
  'cloud.qr.openBtn': 'Paste via QR Code',
  'cloud.qr.title': 'Send Google OAuth 2.0 Client ID from another device',
  'cloud.qr.step1': 'Scan the QR code with your phone camera and open the link.',
  'cloud.qr.step2':
    'Paste your Google OAuth 2.0 Client ID (or downloaded JSON) and tap Send.',
  'cloud.qr.step3': 'Done! The Client ID is filled in and saved here automatically.',
  'cloud.qr.receivedBanner':
    'Google OAuth 2.0 Client ID received via QR Code and saved! You can now sign in with Google.',
  'cloud.apiKeyLabel': 'YouTube Data API v3 Key (Optional for public search without login)',
  'cloud.apiKeyPlaceholder': 'e.g. AIzaSyD...',
  'cloud.apiKeyHint':
    'Allows direct `search.list` and `playlistItems.list` lookups even before OAuth sign-in.',
  'cloud.originLabel': 'Authorized JavaScript Origin (OAuth 2.0):',
  'cloud.copyOrigin': 'Copy Origin',
  'cloud.saveCredentials': 'Save Credentials in Vehicle',
  'cloud.disconnect': 'Sign out ({name})',
  'cloud.authenticate': 'Sign in with Google OAuth 2.0',
  'cloud.savedBanner':
    'Credentials saved successfully! The YouTube module is ready to use them.',
  'cloud.statusHeading': 'Configuration Status',
  'cloud.statusOrigin': 'OAuth-compatible origin (`{origin}`)',
  'cloud.statusClientIdSet': 'Google OAuth 2.0 Client ID configured',
  'cloud.statusClientIdMissing': 'Waiting for Google OAuth 2.0 Client ID (Step 05)',
  'cloud.statusConnectedAs': 'Signed in as {name}',
  'cloud.statusWaitingAuth': 'Waiting for Google Account authentication',
  'cloud.guideAria': 'Detailed Google Cloud Console step-by-step guide',
  'cloud.guideTitle': 'Step-by-Step Google Cloud Console Guide',
  'cloud.guideSubtitle':
    'Follow the 6 steps below in order. Tap any image to enlarge the reference screen.',
  'cloud.guideShortcutsAria': 'Google Cloud guide step shortcuts',
  'cloud.zoomAria': 'Enlarge screenshot for step {number}: {title}',
  'cloud.zoomPill': 'Zoom screen',
  'cloud.lightboxAria': 'Enlarged screen — Step {number}: {title}',
  'cloud.lightboxTitle': 'Step {number}: {title}',
  'cloud.lightboxCloseAria': 'Close enlarged preview',

  // Guide Step 01
  'cloud.step01.short': 'Project',
  'cloud.step01.title': 'Create (or select) a Google Cloud project',
  'cloud.step01.menuPath': 'Top of Console → Select a project → New Project',
  'cloud.step01.consoleLabel': 'Open New Project',
  'cloud.step01.imgAlt':
    'Google Cloud Console screen showing the project selector at the top and the New Project form',
  'cloud.step01.imgCaption':
    '"New Project" screen in Google Cloud Console (no credit card required)',
  'cloud.step01.i1':
    'Open Google Cloud Console with your Google Account and click **Select a project** in the top bar (or open directly via *Open New Project*).',
  'cloud.step01.i2':
    'Under **Project name**, type an easy-to-recognize name — for example, `Tesla Play Center`. Under *Location*, leave **No organization**.',
  'cloud.step01.i3':
    'Click the blue **CREATE** button. Once finished, verify that `Tesla Play Center` is selected at the top of the screen.',

  // Guide Step 02
  'cloud.step02.short': 'Enable API',
  'cloud.step02.title': 'Enable YouTube Data API v3',
  'cloud.step02.menuPath': 'Menu ☰ → APIs & Services → Library → YouTube Data API v3',
  'cloud.step02.consoleLabel': 'Open YouTube Data API v3',
  'cloud.step02.imgAlt':
    'Google Cloud API Library screen showing the YouTube Data API v3 page and the Enable button',
  'cloud.step02.imgCaption': '"APIs & Services → Library → YouTube Data API v3" screen',
  'cloud.step02.i1': 'In the left sidebar, open **APIs & Services → Library**.',
  'cloud.step02.i2':
    'In the search box, type `YouTube Data API v3` and click the official Google result (red YouTube icon).',
  'cloud.step02.i3':
    'Click the blue **ENABLE** button and wait a few seconds until the page switches to *Manage*.',
  'cloud.step02.calloutTitle': 'Free to use',
  'cloud.step02.calloutBody':
    'YouTube Data API v3 includes a free quota of **10,000 units/day**, more than enough for daily in-car usage at zero cost.',

  // Guide Step 03
  'cloud.step03.short': 'OAuth Screen',
  'cloud.step03.title': 'Configure Google Auth Platform (OAuth Consent Screen)',
  'cloud.step03.menuPath': 'Menu ☰ → Google Auth Platform → Overview → Get Started',
  'cloud.step03.consoleLabel': 'Open Auth Platform',
  'cloud.step03.imgAlt':
    'Google Auth Platform screen showing the 4 setup steps with External audience selected',
  'cloud.step03.imgCaption':
    'Initial wizard in "Google Auth Platform" (formerly OAuth consent screen)',
  'cloud.step03.i1':
    'In the sidebar, open **Google Auth Platform** (or *APIs & Services → OAuth consent screen*, which redirects to the same place) and click **Get Started**.',
  'cloud.step03.i2':
    'Under **App Information**, enter the name (e.g. `Tesla Play Center`) and choose your support email. Under **Audience**, select **External** — required for personal `@gmail.com` accounts.',
  'cloud.step03.i3':
    'Enter your email under **Contact Information**, check the Google policy agreement box, and click **CREATE**.',

  // Guide Step 04
  'cloud.step04.short': 'Scopes & Tests',
  'cloud.step04.title': 'Add YouTube Scope and Test Users',
  'cloud.step04.menuPath': 'Google Auth Platform → Data Access  &  Audience',
  'cloud.step04.consoleLabel': 'Open Data Access',
  'cloud.step04.secondaryLabel': 'Open Audience',
  'cloud.step04.imgAlt':
    'Data Access (youtube scope) and Audience (Test users) screens in Google Auth Platform',
  'cloud.step04.imgCaption':
    'Left: youtube scope in "Data Access" • Right: allowed emails in "Audience"',
  'cloud.step04.i1':
    'In **Data Access**, click **Add or remove scopes**. Search or manually paste `{scope}` and also check `userinfo.profile` and `userinfo.email`.',
  'cloud.step04.i2':
    'Click **Update** in the side drawer and then click the blue **SAVE** button at the bottom of the page.',
  'cloud.step04.i3':
    'Now open **Audience** in the left menu, scroll down to **Test users**, click **+ ADD USERS**, enter the Gmail address(es) you will use in your car, and save.',
  'cloud.step04.copyLabel': 'Required YouTube Data API v3 scope:',
  'cloud.step04.calloutTitle': 'Important — prevents "403: access_denied"',
  'cloud.step04.calloutBody':
    'While the app remains in **Testing** mode — ideal for personal use since it avoids formal Google verification — **only** accounts listed under *Test users* can sign in. Add every Google Account you plan to switch between in your Tesla.',

  // Guide Step 05
  'cloud.step05.short': 'Web Client',
  'cloud.step05.title': 'Create the OAuth 2.0 Client ID (Web Application)',
  'cloud.step05.menuPath': 'Google Auth Platform → Clients → + Create client',
  'cloud.step05.consoleLabel': 'Open Create OAuth Client',
  'cloud.step05.imgAlt':
    'Create OAuth client ID screen showing Web application, Authorized JavaScript origins, and generated Client ID modal',
  'cloud.step05.imgCaption':
    '"Clients → Create OAuth client ID" screen and dialog with the generated Client ID',
  'cloud.step05.i1':
    'Go to **Clients → + Create client** (or *APIs & Services → Credentials → + Create Credentials → OAuth client ID*) and choose **Web application** as **Application type**.',
  'cloud.step05.i2':
    'Enter a name (e.g. `Tesla Play Center Web`). Under **Authorized JavaScript origins**, click **+ ADD URI** and paste the exact origin below (**without trailing slash** `/`). Leave *Authorized redirect URIs* blank.',
  'cloud.step05.i3': 'Click the blue **CREATE** button.',
  'cloud.step05.i4':
    'In the **OAuth client created** dialog, copy **Your Client ID** (ends with `.apps.googleusercontent.com`), paste it into **Google OAuth 2.0 Client ID** on the left, and click **Save Credentials in Vehicle**. (You do not need the *Client Secret*.)',
  'cloud.step05.copyLabel': 'Exact value for "Authorized JavaScript origins":',
  'cloud.step05.calloutTitle': 'Watch the exact URL',
  'cloud.step05.calloutBody':
    'Include only protocol + domain (e.g. `{origin}`), with no `/tesla-player` path and no trailing slash. If you access the app from another HTTPS URL later, just add another URI to this same list.',

  // Guide Step 06
  'cloud.step06.short': 'API Key',
  'cloud.step06.title': 'Create API Key (Optional) and Test Sign-In',
  'cloud.step06.menuPath': 'Menu ☰ → APIs & Services → Credentials → + Create Credentials',
  'cloud.step06.consoleLabel': 'Open Credentials',
  'cloud.step06.imgAlt':
    'Google Cloud Credentials screen showing + Create Credentials menu, API key, and generated key dialog',
  'cloud.step06.imgCaption':
    '"APIs & Services → Credentials → + Create Credentials → API key" screen',
  'cloud.step06.i1':
    'This step is **optional**: it is only needed to search public videos or import playlists by ID before signing in with Google. To enable it, open **APIs & Services → Credentials** and click **+ CREATE CREDENTIALS** at the top.',
  'cloud.step06.i2': 'From the dropdown menu, select **API key**.',
  'cloud.step06.i3':
    'Copy the generated key (starts with `AIzaSy...`) and paste it into **YouTube Data API v3 Key** on the left. For security, click *Edit API key* in Google Cloud and restrict it to **YouTube Data API v3** and website `{origin}/*`.',
  'cloud.step06.calloutTitle': 'Finishing up in Tesla Play Center',
  'cloud.step06.calloutBody':
    'With your **Client ID** saved in the left panel, click **Sign in with Google OAuth 2.0**. If Google shows an "unverified app" warning (normal in Testing mode), tap *Advanced → Go to app (unsafe)* and confirm read-only YouTube permission.',

  // Reserved Module View
  'reserved.ariaLabel': 'Future Modules: More Soon',
  'reserved.tab.plex': 'Plex Server',
  'reserved.tab.games': 'Web Games',
  'reserved.tab.radio': 'FM Radio',
  'reserved.plannedFeatures': 'Planned Architecture Features',
  'reserved.protocols': 'Protocols & Tesla Optimization',
  'reserved.hardwareReq': 'Hardware Requirements (MCU2 / MCU3):',
  'reserved.backToYoutube': 'Back to Active YouTube Module',
  'reserved.cloudConfig': 'Google Cloud OAuth 2.0 Settings',

  // Built-in default catalog strings (mockYoutubeData)
  'mock.video.lofi.published': 'Continuous Mix',
  'mock.video.lofi.views': '68K watching',
  'mock.video.lofi.desc':
    'Low-CPU continuous soundtrack ideal for night trips and highway cruising.',
  'mock.video.cybercab.published': 'Tesla Official',
  'mock.video.cybercab.views': '4.9M views',
  'mock.video.cybercab.desc':
    'Official presentation of the Tesla Cybercab autonomous ecosystem.',
  'mock.video.iss.published': 'ISS 4K',
  'mock.video.iss.views': '19K watching',
  'mock.video.iss.desc':
    'Official 4K view of Earth directly from the International Space Station (ISS) cupola in orbit.',
  'mock.video.bbb.published': '60fps Benchmark',
  'mock.video.bbb.views': '22M views',
  'mock.video.bbb.desc':
    'Blender Foundation open movie ideal for testing 720p/1080p hardware decoding on MCU2 (Atom) and MCU3 (Ryzen).',
  'mock.video.sintel.published': 'HD Short',
  'mock.video.sintel.views': '41M views',
  'mock.video.sintel.desc':
    'High-definition animated short with stereo sound for testing the vehicle audio system.',
  'mock.video.tos.published': 'Sci-Fi Short',
  'mock.video.tos.views': '11M views',
  'mock.video.tos.desc':
    'Live-action and CGI sci-fi short film for continuous playback on the 15" and 17" center display.',
  'mock.video.synth.published': 'Synthwave Mix',
  'mock.video.synth.views': '12K watching',
  'mock.video.synth.desc':
    'Continuous instrumental synthwave curated for high-contrast nighttime ambiance.',
  'mock.video.spring.published': 'HD Cinema',
  'mock.video.spring.views': '8.4M views',
  'mock.video.spring.desc':
    'High-contrast Blender Studio short film ideal for automotive OLED/LCD displays.',
  'mock.pl.night.title': 'Night Drive & Supercharger Lounge',
  'mock.pl.night.desc':
    'Continuous Synthwave, Lofi, and Ambient sessions curated for Supercharger stops and road trips.',
  'mock.pl.night.channel': 'Tesla Play Curated',
  'mock.pl.cinema.title': 'Cinema Open Movies (Continuous HD Queue)',
  'mock.pl.cinema.desc':
    'Digital cinema short films with automatic sequential playback and no embed blocks.',
  'mock.pl.cinema.channel': 'Blender Cinema HD',
  'mock.pl.space.title': 'Engineering, Space & Autonomy',
  'mock.pl.space.desc': 'NASA space broadcasts and automotive engineering showcases.',
  'mock.pl.space.channel': 'Space & EV Tech',
  'mock.sub.tesla.desc':
    'Official Tesla channel — Electric vehicles, FSD, Energy, and Robotics.',
  'mock.sub.lofi.desc': 'Lofi Hip Hop and Synthwave mixes for relaxing and chilling.',
  'mock.sub.nasa.desc': 'ISS feeds, 4K Earth views, orbital launches, and astronomy.',
  'mock.sub.blender.desc': '60fps open movies for automotive video and audio testing.',
} as const;

export type TranslationKey = keyof typeof en;
