package com.jvitor83.teslaworker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.service.quicksettings.TileService
import androidx.core.app.NotificationCompat
import com.chaquo.python.PyObject
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class WorkerService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val opMutex = Mutex()
    private lateinit var prefs: WorkerPrefs

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var monitorJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var apReceiver: BroadcastReceiver? = null
    private var lastSyncedIpInSession: String? = null
    private var lastSyncedDomainInSession: String? = null

    private val logBridge = object : WorkerLogCallback {
        override fun onLog(message: String) {
            WorkerRuntimeState.appendLog(message)
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = WorkerPrefs(this)
        ensureNotificationChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                scope.launch {
                    stopWorkerInternal()
                    stopSelf()
                }
                return START_NOT_STICKY
            }
            ACTION_SYNC_DNS -> {
                if (!isPythonRunning()) promoteToForeground("Sincronizando DNS do Hotspot...")
                scope.launch {
                    syncDnsNow(force = true)
                    if (!isPythonRunning()) {
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                    }
                }
                return START_NOT_STICKY
            }
            ACTION_ISSUE_CERT -> {
                if (!isPythonRunning()) promoteToForeground("Emitindo certificado Let's Encrypt...")
                scope.launch {
                    issueOrRenewCertNow(force = true)
                    if (!isPythonRunning()) {
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                    }
                }
                return START_NOT_STICKY
            }
            else -> {
                promoteToForeground("Iniciando Tesla Worker HTTPS...")
                scope.launch {
                    startWorkerInternal()
                }
                return START_STICKY
            }
        }
    }

    override fun onDestroy() {
        unregisterNetworkWatchers()
        monitorJob?.cancel()
        runCatching {
            if (Python.isStarted()) {
                Python.getInstance().getModule("android_worker").callAttr("stop_worker")
            }
        }
        releaseLocks()
        WorkerRuntimeState.update {
            if (it.status != WorkerRunStatus.ERROR) {
                it.copy(status = WorkerRunStatus.STOPPED, statusDetail = "Parado", busyAction = null)
            } else {
                it.copy(busyAction = null)
            }
        }
        requestTileRefresh()
        scope.cancel()
        super.onDestroy()
    }

    private fun ensurePython(): PyObject {
        if (!Python.isStarted()) {
            WorkerRuntimeState.appendLog("Inicializando runtime Python (Chaquopy)...")
            Python.start(AndroidPlatform(applicationContext))
        }
        return Python.getInstance().getModule("android_worker")
    }

    private fun isPythonRunning(): Boolean = runCatching {
        Python.isStarted() &&
            Python.getInstance().getModule("android_worker").callAttr("is_running").toBoolean()
    }.getOrDefault(false)

    private suspend fun startWorkerInternal() = opMutex.withLock {
        val config = prefs.load()
        val domain = config.normalizedDomain()
        val publicUrl = config.publicUrl()

        if (domain.isBlank()) {
            failStart("Configure um dominio (DuckDNS, Cloudflare ou Manual) antes de iniciar.")
            return
        }
        if (config.workerToken.trim().length < 16) {
            failStart("WORKER_TOKEN deve ter pelo menos 16 caracteres.")
            return
        }

        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.STARTING,
                statusDetail = "Preparando DNS, certificado e Python...",
                publicUrl = publicUrl,
                busyAction = "Iniciando...",
            )
        }
        requestTileRefresh()

        try {
            // 1. Verifica / emite certificado TLS valido
            var certStatus = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
            WorkerRuntimeState.update { it.copy(certStatus = certStatus) }

            val needsCert = !certStatus.exists || !certStatus.valid || !certStatus.matchesDomain ||
                (config.autoRenewCert && certStatus.needsRenewal)
            if (needsCert) {
                if (config.dnsProvider == DnsProvider.MANUAL) {
                    if (!certStatus.exists || !certStatus.valid) {
                        throw IllegalStateException(
                            "Certificado ausente ou invalido no modo Manual. Importe fullchain.pem e privkey.pem."
                        )
                    }
                } else {
                    updateForegroundNotification("Emitindo certificado Let's Encrypt para $domain...")
                    runAcmeIssuance(config, domain)
                    certStatus = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
                    WorkerRuntimeState.update { it.copy(certStatus = certStatus) }
                    if (!certStatus.valid) {
                        throw IllegalStateException("Certificado emitido parece invalido: ${certStatus.error}")
                    }
                }
            }

            // 2. Detecta IP do Hotspot e sincroniza DNS A (se configurado)
            if (config.autoSyncDns && config.dnsProvider != DnsProvider.MANUAL) {
                updateForegroundNotification("Sincronizando DNS ($domain) com IP do Hotspot...")
                runCatching { performDnsSync(config, domain, force = false) }
                    .onFailure { err ->
                        WorkerRuntimeState.appendLog("Aviso ao sincronizar DNS na partida: ${err.message}")
                    }
            } else {
                refreshDetectedIp(config)
            }

            // 3. Inicia o servidor HTTPS envolvendo worker/server.py
            updateForegroundNotification("Subindo servidor HTTPS na porta ${config.port}...")
            acquireLocks()
            val pyMod = ensurePython()
            pyMod.callAttr(
                "start_worker",
                "0.0.0.0",
                config.port,
                config.workerToken.trim(),
                publicUrl,
                prefs.fullchainFile.absolutePath,
                prefs.privkeyFile.absolutePath,
                21600,
                config.accessLog,
                logBridge,
            )

            WorkerRuntimeState.update {
                it.copy(
                    status = WorkerRunStatus.RUNNING,
                    statusDetail = "HTTPS ativo em $publicUrl",
                    publicUrl = publicUrl,
                    busyAction = null,
                )
            }
            val ipNow = WorkerRuntimeState.state.value.detectedIp.ifBlank { "aguardando Hotspot" }
            updateForegroundNotification("Ativo: $publicUrl ($ipNow)")
            startWatchers()
            requestTileRefresh()
        } catch (err: Exception) {
            failStart(err.message ?: err.javaClass.simpleName)
        }
    }

    private fun failStart(reason: String) {
        WorkerRuntimeState.appendLog("ERRO ao iniciar: $reason")
        releaseLocks()
        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.ERROR,
                statusDetail = reason,
                busyAction = null,
            )
        }
        requestTileRefresh()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private suspend fun stopWorkerInternal() = opMutex.withLock {
        unregisterNetworkWatchers()
        monitorJob?.cancel()
        monitorJob = null
        runCatching {
            if (Python.isStarted()) {
                Python.getInstance().getModule("android_worker").callAttr("stop_worker")
            }
        }
        releaseLocks()
        lastSyncedIpInSession = null
        WorkerRuntimeState.update {
            it.copy(status = WorkerRunStatus.STOPPED, statusDetail = "Parado", busyAction = null)
        }
        requestTileRefresh()
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    private suspend fun syncDnsNow(force: Boolean) = opMutex.withLock {
        val config = prefs.load()
        val domain = config.normalizedDomain()
        if (domain.isBlank()) {
            WorkerRuntimeState.appendLog("Configure um dominio antes de sincronizar DNS.")
            return
        }
        if (config.dnsProvider == DnsProvider.MANUAL) {
            refreshDetectedIp(config)
            WorkerRuntimeState.appendLog("Modo Manual: atualize o registro A no seu DNS para ${WorkerRuntimeState.state.value.detectedIp}.")
            return
        }
        WorkerRuntimeState.update { it.copy(busyAction = "Sincronizando DNS...") }
        try {
            performDnsSync(config, domain, force = force)
        } catch (err: Exception) {
            WorkerRuntimeState.appendLog("ERRO DNS: ${err.message}")
            WorkerRuntimeState.update { it.copy(dnsSyncSummary = "Erro DNS: ${err.message}", dnsSynced = false) }
        } finally {
            WorkerRuntimeState.update { it.copy(busyAction = null) }
        }
    }

    private suspend fun issueOrRenewCertNow(force: Boolean) = opMutex.withLock {
        val config = prefs.load()
        val domain = config.normalizedDomain()
        if (domain.isBlank()) {
            WorkerRuntimeState.appendLog("Configure um dominio antes de emitir o certificado.")
            return
        }
        if (config.dnsProvider == DnsProvider.MANUAL) {
            WorkerRuntimeState.appendLog("Modo Manual: use os botoes de importar fullchain.pem e privkey.pem.")
            return
        }
        val current = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
        if (!force && current.valid && !current.needsRenewal && current.matchesDomain) {
            WorkerRuntimeState.appendLog("Certificado ainda valido (${current.daysRemaining} dias restantes).")
            return
        }
        WorkerRuntimeState.update { it.copy(busyAction = "Emitindo certificado Let's Encrypt...") }
        try {
            runAcmeIssuance(config, domain)
            val updated = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
            WorkerRuntimeState.update { it.copy(certStatus = updated) }
            if (isPythonRunning()) {
                Python.getInstance().getModule("android_worker").callAttr(
                    "reload_certificate",
                    prefs.fullchainFile.absolutePath,
                    prefs.privkeyFile.absolutePath,
                )
            }
        } catch (err: Exception) {
            WorkerRuntimeState.appendLog("ERRO ACME: ${err.message}")
        } finally {
            WorkerRuntimeState.update { it.copy(busyAction = null) }
        }
    }

    private fun runAcmeIssuance(config: WorkerConfig, domain: String) {
        val provider = DnsProviderFactory.create(config)
        val acctFile = if (config.useStaging) prefs.acmeStagingAccountKeyFile else prefs.acmeAccountKeyFile
        val acme = AcmeDnsClient(
            useStaging = config.useStaging,
            accountKeyFile = acctFile,
            fullchainFile = prefs.fullchainFile,
            privkeyFile = prefs.privkeyFile,
        )
        acme.issueCertificate(
            domain = domain,
            email = config.acmeEmail,
            dnsProvider = provider,
            log = { WorkerRuntimeState.appendLog(it) },
        )
    }

    private fun refreshDetectedIp(config: WorkerConfig): String {
        val det = HotspotIpDetector.detect(this)
        val overrideIp = config.manualIpOverride.trim()
        val ip = if (overrideIp.isNotEmpty() && HotspotIpDetector.isPrivateIpv4(overrideIp)) {
            overrideIp
        } else {
            det.selected?.ipv4.orEmpty()
        }
        val iface = if (overrideIp.isNotEmpty()) "manual" else det.selected?.name.orEmpty()
        val isHotspot = overrideIp.isNotEmpty() || (det.selected?.likelyHotspot == true)

        WorkerRuntimeState.update {
            it.copy(
                detectedIp = ip,
                detectedInterface = iface,
                isHotspotInterface = isHotspot,
                allInterfacesSummary = det.summary(),
            )
        }
        return ip
    }

    private fun performDnsSync(config: WorkerConfig, domain: String, force: Boolean) {
        val ip = refreshDetectedIp(config)
        if (ip.isBlank()) {
            WorkerRuntimeState.appendLog(
                "Nenhum IP local de Hotspot detectado ainda. Ligue o Roteador Wi-Fi (Hotspot) do Android."
            )
            WorkerRuntimeState.update {
                it.copy(dnsSyncSummary = "Aguardando ligar o Hotspot Wi-Fi...", dnsSynced = false)
            }
            return
        }
        if (!force && ip == lastSyncedIpInSession && domain == lastSyncedDomainInSession) {
            return
        }
        val provider = DnsProviderFactory.create(config)
        provider.updateARecord(domain, ip) { WorkerRuntimeState.appendLog(it) }
        lastSyncedIpInSession = ip
        lastSyncedDomainInSession = domain
        prefs.saveLastSyncedDns(domain, ip)
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        WorkerRuntimeState.update {
            it.copy(dnsSyncSummary = "$domain -> $ip (atualizado as $ts)", dnsSynced = true)
        }
        if (isPythonRunning()) {
            updateForegroundNotification("Ativo: ${config.publicUrl()} ($ip)")
        }
    }

    private fun startWatchers() {
        unregisterNetworkWatchers()

        // 1. Broadcast do Android quando o Hotspot Wi-Fi (SoftAP) muda de estado
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                scope.launch {
                    delay(2_000) // Aguarda a interface ap0/swlan0 receber IP
                    checkHotspotAndSync()
                }
            }
        }
        val filter = IntentFilter("android.net.wifi.WIFI_AP_STATE_CHANGED")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(receiver, filter)
        }
        apReceiver = receiver

        // 2. NetworkCallback para detectar mudancas de interface/rede
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        if (cm != null) {
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    scope.launch {
                        delay(1_500)
                        checkHotspotAndSync()
                    }
                }
                override fun onLost(network: Network) {
                    scope.launch {
                        delay(1_500)
                        checkHotspotAndSync()
                    }
                }
            }
            runCatching {
                cm.registerNetworkCallback(NetworkRequest.Builder().build(), cb)
                networkCallback = cb
            }
        }

        // 3. Verificacao periodica leve (15s para IP do Hotspot + checagem de renovacao a cada 12h)
        monitorJob?.cancel()
        monitorJob = scope.launch {
            var lastCertCheckAt = System.currentTimeMillis()
            while (isActive) {
                delay(15_000)
                if (!isPythonRunning()) {
                    WorkerRuntimeState.appendLog("Servidor Python parou inesperadamente.")
                    stopSelf()
                    break
                }
                checkHotspotAndSync()
                val now = System.currentTimeMillis()
                if (now - lastCertCheckAt > 12L * 60 * 60 * 1000) {
                    lastCertCheckAt = now
                    val cfg = prefs.load()
                    if (cfg.autoRenewCert && cfg.dnsProvider != DnsProvider.MANUAL) {
                        issueOrRenewCertNow(force = false)
                    }
                }
            }
        }
    }

    private suspend fun checkHotspotAndSync() {
        val cfg = prefs.load()
        val domain = cfg.normalizedDomain()
        val ip = refreshDetectedIp(cfg)
        if (cfg.autoSyncDns && cfg.dnsProvider != DnsProvider.MANUAL && ip.isNotBlank() && domain.isNotBlank()) {
            if (ip != lastSyncedIpInSession || domain != lastSyncedDomainInSession) {
                opMutex.withLock {
                    runCatching { performDnsSync(cfg, domain, force = false) }
                        .onFailure { WorkerRuntimeState.appendLog("Aviso auto-DNS: ${it.message}") }
                }
            }
        }
    }

    private fun unregisterNetworkWatchers() {
        apReceiver?.let { runCatching { unregisterReceiver(it) } }
        apReceiver = null
        networkCallback?.let { cb ->
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            runCatching { cm?.unregisterNetworkCallback(cb) }
        }
        networkCallback = null
    }

    private fun acquireLocks() {
        if (wakeLock?.isHeld != true) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "TeslaWorker::StreamWakeLock").apply {
                setReferenceCounted(false)
                acquire()
            }
        }
        if (wifiLock?.isHeld != true) {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                WifiManager.WIFI_MODE_FULL_LOW_LATENCY
            } else {
                @Suppress("DEPRECATION")
                WifiManager.WIFI_MODE_FULL_HIGH_PERF
            }
            wifiLock = wm.createWifiLock(mode, "TeslaWorker::WifiLock").apply {
                setReferenceCounted(false)
                acquire()
            }
        }
    }

    private fun releaseLocks() {
        wakeLock?.let { if (it.isHeld) runCatching { it.release() } }
        wakeLock = null
        wifiLock?.let { if (it.isHeld) runCatching { it.release() } }
        wifiLock = null
    }

    private fun ensureNotificationChannel() {
        val nm = getSystemService(NotificationManager::class.java)
        val ch = NotificationChannel(
            CHANNEL_ID,
            "Tesla Player Worker",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Mantem o gateway HTTPS do Tesla Player ativo enquanto o Hotspot compartilha internet."
            setShowBadge(false)
        }
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, WorkerService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val syncIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, WorkerService::class.java).setAction(ACTION_SYNC_DNS),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_worker_tile)
            .setContentTitle("Tesla Player Worker")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(0, "Sync DNS", syncIntent)
            .addAction(0, "Parar", stopIntent)
            .build()
    }

    private fun promoteToForeground(text: String) {
        val notification = buildNotification(text)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun updateForegroundNotification(text: String) {
        val nm = getSystemService(NotificationManager::class.java)
        nm.notify(NOTIFICATION_ID, buildNotification(text))
    }

    private fun requestTileRefresh() {
        runCatching {
            TileService.requestListeningState(this, ComponentName(this, WorkerTileService::class.java))
        }
    }

    companion object {
        const val ACTION_START = "com.jvitor83.teslaworker.ACTION_START"
        const val ACTION_STOP = "com.jvitor83.teslaworker.ACTION_STOP"
        const val ACTION_SYNC_DNS = "com.jvitor83.teslaworker.ACTION_SYNC_DNS"
        const val ACTION_ISSUE_CERT = "com.jvitor83.teslaworker.ACTION_ISSUE_CERT"

        private const val CHANNEL_ID = "tesla_worker_channel"
        private const val NOTIFICATION_ID = 8787

        fun start(context: Context) {
            val intent = Intent(context, WorkerService::class.java).setAction(ACTION_START)
            context.startForegroundService(intent)
        }

        fun stop(context: Context) {
            val intent = Intent(context, WorkerService::class.java).setAction(ACTION_STOP)
            context.startService(intent)
        }

        fun syncDns(context: Context) {
            val intent = Intent(context, WorkerService::class.java).setAction(ACTION_SYNC_DNS)
            context.startForegroundService(intent)
        }

        fun issueCert(context: Context) {
            val intent = Intent(context, WorkerService::class.java).setAction(ACTION_ISSUE_CERT)
            context.startForegroundService(intent)
        }
    }
}
