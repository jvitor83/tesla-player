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
import android.net.VpnService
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
    private lateinit var tunnelManager: CloudflareTunnelManager

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var monitorJob: Job? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var apReceiver: BroadcastReceiver? = null
    private var lastSyncedIpInSession: String? = null
    private var lastSyncedDomainInSession: String? = null
    @Volatile
    private var activeTunnelMode: Boolean = false
    @Volatile
    private var activeVirtualIpVpnMode: Boolean = false
    @Volatile
    private var vpnRevokeNotifiedInSession: Boolean = false

    private val logBridge = object : WorkerLogCallback {
        override fun onLog(message: String) {
            WorkerRuntimeState.appendLog(message)
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = WorkerPrefs(this)
        tunnelManager = CloudflareTunnelManager(applicationContext)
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
                if (!isPythonRunning()) promoteToForeground("Syncing DNS...")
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
                if (!isPythonRunning()) promoteToForeground("Issuing Let's Encrypt certificate...")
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
                promoteToForeground("Starting Tesla Worker...")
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
        runCatching { tunnelManager.stop() }
        runCatching { VirtualIpVpnService.stop(applicationContext) }
        runCatching {
            if (Python.isStarted()) {
                Python.getInstance().getModule("android_worker").callAttr("stop_worker")
            }
        }
        activeTunnelMode = false
        activeVirtualIpVpnMode = false
        vpnRevokeNotifiedInSession = false
        releaseLocks()
        val cfg = runCatching { prefs.load() }.getOrNull()
        WorkerRuntimeState.update {
            val resetUrl = if (cfg?.dnsProvider?.isQuickTunnel == true) "" else it.publicUrl
            if (it.status != WorkerRunStatus.ERROR) {
                it.copy(
                    status = WorkerRunStatus.STOPPED,
                    statusDetail = "Stopped",
                    publicUrl = resetUrl,
                    tunnelConnected = false,
                    tunnelSummary = "Not connected",
                    vpnActive = false,
                    vpnVirtualIp = "",
                    vpnSummary = "Off",
                    busyAction = null,
                )
            } else {
                it.copy(
                    publicUrl = resetUrl,
                    tunnelConnected = false,
                    tunnelSummary = "Not connected",
                    vpnActive = false,
                    vpnVirtualIp = "",
                    busyAction = null,
                )
            }
        }
        requestTileRefresh()
        scope.cancel()
        super.onDestroy()
    }

    private fun ensurePython(): PyObject {
        if (!Python.isStarted()) {
            WorkerRuntimeState.appendLog("Starting Python runtime (Chaquopy)...")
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
        if (config.workerToken.trim().length < 16) {
            failStart("WORKER_TOKEN must be at least 16 characters long.")
            return
        }
        if (config.dnsProvider.isTunnelMode) {
            startTunnelWorkerInternal(config)
        } else {
            startLocalTlsWorkerInternal(config)
        }
    }

    private suspend fun startTunnelWorkerInternal(config: WorkerConfig) {
        val isQuick = config.dnsProvider.isQuickTunnel
        val parsedNamedToken = if (!isQuick) {
            runCatching { CloudflareTunnelTokenParser.parse(config.cfTunnelToken) }.getOrElse { err ->
                failStart(err.message ?: "Configure a valid Cloudflare Tunnel token first.")
                return
            }
        } else {
            null
        }

        val initialPublicUrl = if (isQuick) "" else config.publicUrl()
        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.STARTING,
                statusDetail = if (isQuick) "Creating Cloudflare Quick Tunnel..." else "Connecting Cloudflare Tunnel...",
                publicUrl = initialPublicUrl,
                tunnelConnected = false,
                tunnelSummary = "Connecting...",
                vpnActive = false,
                vpnVirtualIp = "",
                vpnSummary = "Not used (Cloudflare Tunnel)",
                lastHealthOk = false,
                lastHealthDetail = "Not tested yet",
                busyAction = if (isQuick) "Creating Quick Tunnel..." else "Connecting Tunnel...",
            )
        }
        requestTileRefresh()

        try {
            tunnelManager.stop()
            VirtualIpVpnService.stop(applicationContext)
            activeVirtualIpVpnMode = false
            vpnRevokeNotifiedInSession = false
            refreshDetectedIp(config)
            acquireLocks()

            val quickLease = if (isQuick) {
                updateForegroundNotification("Requesting Cloudflare Quick Tunnel...")
                tunnelManager.leaseQuickTunnel { WorkerRuntimeState.appendLog(it) }
            } else {
                null
            }

            val activePublicUrl = quickLease?.publicUrl ?: initialPublicUrl
            if (activePublicUrl.isNotBlank()) {
                WorkerRuntimeState.update { it.copy(publicUrl = activePublicUrl) }
            }

            // Start local Python backend bound strictly to 127.0.0.1 (Cloudflare terminates HTTPS).
            updateForegroundNotification("Starting local Worker backend...")
            WorkerRuntimeState.update { it.copy(busyAction = "Starting Python backend...") }
            val pyMod = ensurePython()
            pyMod.callAttr(
                "start_worker",
                "127.0.0.1",
                config.port,
                config.workerToken.trim(),
                activePublicUrl,
                "",
                "",
                21600,
                config.accessLog,
                logBridge,
                config.resolvedFrontendUrl(),
            )

            // Launch bundled libcloudflared.so with Java-resolved edge IPs (zero Go DNS).
            updateForegroundNotification("Connecting to Cloudflare Edge...")
            WorkerRuntimeState.update {
                it.copy(
                    busyAction = "Connecting to Cloudflare Edge...",
                    tunnelSummary = "Connecting to Cloudflare Edge...",
                )
            }
            val connInfo = if (quickLease != null) {
                tunnelManager.startQuickTunnel(quickLease, config.port) {
                    WorkerRuntimeState.appendLog(it)
                }
            } else {
                tunnelManager.startNamedTunnel(parsedNamedToken!!, activePublicUrl) {
                    WorkerRuntimeState.appendLog(it)
                }
            }

            if (isQuick) {
                // Brief grace period so *.trycloudflare.com DNS finishes publishing before first open.
                WorkerRuntimeState.appendLog(
                    "Waiting ${CloudflareTunnelManager.QUICK_DNS_GRACE_MS / 1000}s for Cloudflare DNS propagation..."
                )
                WorkerRuntimeState.update {
                    it.copy(
                        busyAction = "Publishing public URL...",
                        tunnelSummary = "Connected (${connInfo.edgeLocation}) · publishing DNS...",
                    )
                }
                delay(CloudflareTunnelManager.QUICK_DNS_GRACE_MS)
            }

            activeTunnelMode = true
            val finalUrl = connInfo.publicUrl.ifBlank { activePublicUrl }
            val labelUrl = finalUrl.ifBlank { "Configured Cloudflare hostname" }
            val summary = "Connected (${connInfo.edgeLocation} · HTTP/2)"
            WorkerRuntimeState.update {
                it.copy(
                    status = WorkerRunStatus.RUNNING,
                    statusDetail = "Cloudflare Tunnel active ($summary)",
                    publicUrl = finalUrl,
                    tunnelConnected = true,
                    tunnelSummary = summary,
                    busyAction = null,
                )
            }
            updateForegroundNotification("Tunnel active: $labelUrl")
            startWatchers()
            requestTileRefresh()
        } catch (err: Exception) {
            runCatching { tunnelManager.stop() }
            runCatching {
                if (Python.isStarted()) {
                    Python.getInstance().getModule("android_worker").callAttr("stop_worker")
                }
            }
            activeTunnelMode = false
            failStart(err.message ?: err.javaClass.simpleName)
        }
    }

    private suspend fun startLocalTlsWorkerInternal(config: WorkerConfig) {
        val domain = config.normalizedDomain()
        val publicUrl = config.publicUrl()

        if (domain.isBlank()) {
            failStart("Configure a domain (DuckDNS, Cloudflare, or Manual) before starting.")
            return
        }

        val validatedVirtualIp = if (config.useVirtualIpVpn) {
            val res = VirtualIpValidator.validate(config.virtualPublicIp)
            if (!res.valid) {
                failStart(res.error ?: "Invalid Virtual Public IP configured.")
                return
            }
            if (VpnService.prepare(this) != null) {
                failStart(
                    "Android VPN permission is required for Virtual Public IP (${res.normalized}/32). " +
                        "Open Tesla Worker and tap Start to accept the VPN prompt.",
                )
                return
            }
            res.normalized
        } else {
            ""
        }

        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.STARTING,
                statusDetail = if (config.useVirtualIpVpn) {
                    "Preparing Virtual IP VPN ($validatedVirtualIp), certificate, and HTTPS..."
                } else {
                    "Preparing DNS, certificate, and Python..."
                },
                publicUrl = publicUrl,
                tunnelConnected = false,
                tunnelSummary = "Not used (Local HTTPS mode)",
                vpnActive = false,
                vpnVirtualIp = "",
                vpnSummary = if (config.useVirtualIpVpn) "Starting $validatedVirtualIp/32..." else "Disabled",
                busyAction = "Starting...",
            )
        }
        requestTileRefresh()

        try {
            tunnelManager.stop()
            activeTunnelMode = false
            if (!config.useVirtualIpVpn) {
                VirtualIpVpnService.stop(applicationContext)
                activeVirtualIpVpnMode = false
                vpnRevokeNotifiedInSession = false
            }

            // 1. Inspect / issue valid TLS certificate
            var certStatus = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
            WorkerRuntimeState.update { it.copy(certStatus = certStatus) }

            val needsCert = !certStatus.exists || !certStatus.valid || !certStatus.matchesDomain ||
                (config.autoRenewCert && certStatus.needsRenewal)
            if (needsCert) {
                if (config.dnsProvider == DnsProvider.MANUAL) {
                    if (!certStatus.exists || !certStatus.valid) {
                        throw IllegalStateException(
                            "Certificate missing or invalid in Manual mode. Import fullchain.pem and privkey.pem."
                        )
                    }
                } else {
                    updateForegroundNotification("Issuing Let's Encrypt certificate for $domain...")
                    runAcmeIssuance(config, domain)
                    certStatus = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
                    WorkerRuntimeState.update { it.copy(certStatus = certStatus) }
                    if (!certStatus.valid) {
                        throw IllegalStateException("Issued certificate appears invalid: ${certStatus.error}")
                    }
                }
            }

            // 2. Start non-root Virtual Public IP VPN (7.7.7.7/32) when enabled
            if (config.useVirtualIpVpn) {
                updateForegroundNotification("Starting Virtual IP VPN ($validatedVirtualIp/32)...")
                WorkerRuntimeState.update {
                    it.copy(busyAction = "Starting Virtual IP VPN ($validatedVirtualIp/32)...")
                }
                VirtualIpVpnService.startAndAwait(
                    context = applicationContext,
                    virtualIp = validatedVirtualIp,
                    dualTunBypass = config.vpnDualTunBypass,
                )
                activeVirtualIpVpnMode = true
                vpnRevokeNotifiedInSession = false
            }

            // 3. Detect Hotspot IP and sync DNS A record (points to 7.7.7.7 when Virtual IP VPN is on)
            if (config.autoSyncDns && config.dnsProvider != DnsProvider.MANUAL) {
                val targetLabel = if (config.useVirtualIpVpn) "Virtual IP $validatedVirtualIp" else "Hotspot IP"
                updateForegroundNotification("Syncing DNS ($domain) to $targetLabel...")
                runCatching { performDnsSync(config, domain, force = false) }
                    .onFailure { err ->
                        WorkerRuntimeState.appendLog("Warning syncing DNS on startup: ${err.message}")
                    }
            } else {
                refreshDetectedIp(config)
            }

            // 4. Start HTTPS server wrapping worker/server.py on 0.0.0.0:<port>
            updateForegroundNotification("Starting HTTPS server on port ${config.port}...")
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
                config.resolvedFrontendUrl(),
            )

            val detail = if (config.useVirtualIpVpn) {
                "HTTPS + Virtual IP VPN ($validatedVirtualIp/32) active"
            } else {
                "HTTPS active at $publicUrl"
            }
            WorkerRuntimeState.update {
                it.copy(
                    status = WorkerRunStatus.RUNNING,
                    statusDetail = detail,
                    publicUrl = publicUrl,
                    tunnelConnected = false,
                    busyAction = null,
                )
            }
            val ipNow = WorkerRuntimeState.state.value.detectedIp.ifBlank { "waiting for Hotspot" }
            val notifText = if (config.useVirtualIpVpn) {
                "Active: $publicUrl (VPN $validatedVirtualIp · Hotspot $ipNow)"
            } else {
                "Active: $publicUrl ($ipNow)"
            }
            updateForegroundNotification(notifText)
            startWatchers()
            requestTileRefresh()
        } catch (err: Exception) {
            failStart(err.message ?: err.javaClass.simpleName)
        }
    }

    private fun failStart(reason: String) {
        WorkerRuntimeState.appendLog("START ERROR: $reason")
        runCatching { tunnelManager.stop() }
        runCatching { VirtualIpVpnService.stop(applicationContext) }
        activeTunnelMode = false
        activeVirtualIpVpnMode = false
        vpnRevokeNotifiedInSession = false
        releaseLocks()
        val cfg = runCatching { prefs.load() }.getOrNull()
        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.ERROR,
                statusDetail = reason,
                publicUrl = if (cfg?.dnsProvider?.isQuickTunnel == true) "" else it.publicUrl,
                tunnelConnected = false,
                tunnelSummary = "Failed: $reason",
                vpnActive = false,
                vpnVirtualIp = "",
                vpnSummary = if (cfg?.dnsProvider?.isLocalTlsMode == true && cfg.useVirtualIpVpn) {
                    "Stopped ($reason)"
                } else {
                    "Off"
                },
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
        runCatching { tunnelManager.stop() }
        runCatching { VirtualIpVpnService.stop(applicationContext) }
        runCatching {
            if (Python.isStarted()) {
                Python.getInstance().getModule("android_worker").callAttr("stop_worker")
            }
        }
        activeTunnelMode = false
        activeVirtualIpVpnMode = false
        vpnRevokeNotifiedInSession = false
        releaseLocks()
        lastSyncedIpInSession = null
        val cfg = runCatching { prefs.load() }.getOrNull()
        WorkerRuntimeState.update {
            it.copy(
                status = WorkerRunStatus.STOPPED,
                statusDetail = "Stopped",
                publicUrl = if (cfg?.dnsProvider?.isQuickTunnel == true) "" else cfg?.publicUrl().orEmpty(),
                tunnelConnected = false,
                tunnelSummary = "Not connected",
                vpnActive = false,
                vpnVirtualIp = "",
                vpnSummary = "Off",
                lastHealthOk = false,
                lastHealthDetail = "Worker stopped",
                busyAction = null,
            )
        }
        requestTileRefresh()
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    private suspend fun syncDnsNow(force: Boolean) = opMutex.withLock {
        val config = prefs.load()
        if (config.dnsProvider.isTunnelMode) {
            refreshDetectedIp(config)
            WorkerRuntimeState.appendLog("Cloudflare Tunnel handles public DNS automatically — no manual sync needed.")
            return
        }
        val domain = config.normalizedDomain()
        if (domain.isBlank()) {
            WorkerRuntimeState.appendLog("Configure a domain before syncing DNS.")
            return
        }
        if (config.dnsProvider == DnsProvider.MANUAL) {
            val hotspotIp = refreshDetectedIp(config)
            val targetIp = config.effectiveLocalDnsTargetIp(hotspotIp)
            WorkerRuntimeState.appendLog(
                "Manual mode: point your DNS A record to ${targetIp.ifBlank { "<your IP>" }}.",
            )
            return
        }
        WorkerRuntimeState.update { it.copy(busyAction = "Syncing DNS...") }
        try {
            performDnsSync(config, domain, force = force)
        } catch (err: Exception) {
            WorkerRuntimeState.appendLog("DNS ERROR: ${err.message}")
            WorkerRuntimeState.update { it.copy(dnsSyncSummary = "DNS error: ${err.message}", dnsSynced = false) }
        } finally {
            WorkerRuntimeState.update { it.copy(busyAction = null) }
        }
    }

    private suspend fun issueOrRenewCertNow(force: Boolean) = opMutex.withLock {
        val config = prefs.load()
        if (config.dnsProvider.isTunnelMode) {
            WorkerRuntimeState.appendLog("Cloudflare Tunnel terminates HTTPS automatically — no local certificate needed.")
            return
        }
        val domain = config.normalizedDomain()
        if (domain.isBlank()) {
            WorkerRuntimeState.appendLog("Configure a domain before issuing a certificate.")
            return
        }
        if (config.dnsProvider == DnsProvider.MANUAL) {
            WorkerRuntimeState.appendLog("Manual mode: use the buttons to import fullchain.pem and privkey.pem.")
            return
        }
        val current = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
        if (!force && current.valid && !current.needsRenewal && current.matchesDomain) {
            WorkerRuntimeState.appendLog("Certificate is still valid (${current.daysRemaining} days remaining).")
            return
        }
        WorkerRuntimeState.update { it.copy(busyAction = "Issuing Let's Encrypt certificate...") }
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
            WorkerRuntimeState.appendLog("ACME ERROR: ${err.message}")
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
        val hotspotIp = refreshDetectedIp(config)
        val targetIp = config.effectiveLocalDnsTargetIp(hotspotIp)
        if (targetIp.isBlank()) {
            WorkerRuntimeState.appendLog(
                "No local Hotspot IP detected yet. Turn on Android Mobile Hotspot."
            )
            WorkerRuntimeState.update {
                it.copy(dnsSyncSummary = "Waiting for Wi-Fi Hotspot...", dnsSynced = false)
            }
            return
        }
        if (!force && targetIp == lastSyncedIpInSession && domain == lastSyncedDomainInSession) {
            return
        }
        val provider = DnsProviderFactory.create(config)
        provider.updateARecord(domain, targetIp) { WorkerRuntimeState.appendLog(it) }
        lastSyncedIpInSession = targetIp
        lastSyncedDomainInSession = domain
        prefs.saveLastSyncedDns(domain, targetIp)
        val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
        val summary = if (config.useVirtualIpVpn) {
            "$domain -> $targetIp (Virtual IP · updated at $ts)"
        } else {
            "$domain -> $targetIp (updated at $ts)"
        }
        WorkerRuntimeState.update {
            it.copy(dnsSyncSummary = summary, dnsSynced = true)
        }
        if (isPythonRunning()) {
            val notifText = if (config.useVirtualIpVpn) {
                val hs = hotspotIp.ifBlank { "waiting for Hotspot" }
                "Active: ${config.publicUrl()} (VPN $targetIp · Hotspot $hs)"
            } else {
                "Active: ${config.publicUrl()} ($targetIp)"
            }
            updateForegroundNotification(notifText)
        }
    }

    private fun startWatchers() {
        unregisterNetworkWatchers()

        // 1. Android broadcast when Wi-Fi Hotspot (SoftAP) state changes
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                scope.launch {
                    delay(2_000) // Wait for ap0/swlan0 to get an IP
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

        // 2. NetworkCallback for interface/network changes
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

        // 3. Lightweight periodic check (15s liveness + Hotspot IP + VPN state + 12h cert renewal)
        monitorJob?.cancel()
        monitorJob = scope.launch {
            var lastCertCheckAt = System.currentTimeMillis()
            while (isActive) {
                delay(15_000)
                if (!isPythonRunning()) {
                    WorkerRuntimeState.appendLog("Python server stopped unexpectedly.")
                    stopSelf()
                    break
                }
                if (activeTunnelMode && !tunnelManager.isRunning()) {
                    WorkerRuntimeState.appendLog("Cloudflare Tunnel process exited unexpectedly.")
                    WorkerRuntimeState.update {
                        it.copy(
                            status = WorkerRunStatus.ERROR,
                            statusDetail = "Cloudflare Tunnel stopped unexpectedly",
                            tunnelConnected = false,
                            tunnelSummary = "Disconnected",
                        )
                    }
                    stopSelf()
                    break
                }
                if (!activeTunnelMode && activeVirtualIpVpnMode && !VirtualIpVpnService.isRunning() &&
                    !vpnRevokeNotifiedInSession
                ) {
                    vpnRevokeNotifiedInSession = true
                    WorkerRuntimeState.appendLog(
                        "Virtual IP VPN is no longer active. Tap Stop & Start in Tesla Worker to restore it.",
                    )
                    updateForegroundNotification("Virtual IP VPN stopped — restart Worker in app")
                    requestTileRefresh()
                }
                checkHotspotAndSync()
                val now = System.currentTimeMillis()
                if (!activeTunnelMode && now - lastCertCheckAt > 12L * 60 * 60 * 1000) {
                    lastCertCheckAt = now
                    val cfg = prefs.load()
                    if (cfg.autoRenewCert && cfg.dnsProvider.isLocalTlsMode && cfg.dnsProvider != DnsProvider.MANUAL) {
                        issueOrRenewCertNow(force = false)
                    }
                }
            }
        }
    }

    private suspend fun checkHotspotAndSync() {
        val cfg = prefs.load()
        val hotspotIp = refreshDetectedIp(cfg)
        if (cfg.dnsProvider.isTunnelMode) return
        val domain = cfg.normalizedDomain()
        val targetIp = cfg.effectiveLocalDnsTargetIp(hotspotIp)
        if (cfg.autoSyncDns && cfg.dnsProvider != DnsProvider.MANUAL && targetIp.isNotBlank() && domain.isNotBlank()) {
            if (targetIp != lastSyncedIpInSession || domain != lastSyncedDomainInSession) {
                opMutex.withLock {
                    runCatching { performDnsSync(cfg, domain, force = false) }
                        .onFailure { WorkerRuntimeState.appendLog("Auto-DNS warning: ${it.message}") }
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
            description = "Keeps the Tesla Player gateway and Cloudflare Tunnel running in the background."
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
        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_worker_tile)
            .setContentTitle("Tesla Player Worker")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
        val isTunnel = activeTunnelMode || runCatching { prefs.load().dnsProvider.isTunnelMode }.getOrDefault(false)
        if (!isTunnel) {
            val syncIntent = PendingIntent.getService(
                this,
                2,
                Intent(this, WorkerService::class.java).setAction(ACTION_SYNC_DNS),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            builder.addAction(0, "Sync DNS", syncIntent)
        }
        return builder
            .addAction(0, "Stop", stopIntent)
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
