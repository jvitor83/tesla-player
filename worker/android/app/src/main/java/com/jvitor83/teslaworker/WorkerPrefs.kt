package com.jvitor83.teslaworker

import android.content.Context
import android.content.SharedPreferences
import java.io.File
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.Base64

enum class DnsProvider(val id: String, val label: String) {
    CF_QUICK("cf_quick", "Cloudflare Quick Tunnel (1-Click)"),
    CF_NAMED("cf_named", "Cloudflare Tunnel (Fixed URL)"),
    DUCKDNS("duckdns", "DuckDNS (Local HTTPS)"),
    CLOUDFLARE("cloudflare", "Cloudflare DNS (Local HTTPS)"),
    MANUAL("manual", "Manual (Import PEM)");

    val isTunnelMode: Boolean get() = this == CF_QUICK || this == CF_NAMED
    val isQuickTunnel: Boolean get() = this == CF_QUICK
    val isNamedTunnel: Boolean get() = this == CF_NAMED
    val isLocalTlsMode: Boolean get() = !isTunnelMode

    companion object {
        fun fromId(id: String?): DnsProvider =
            entries.firstOrNull { it.id == id } ?: CF_QUICK
    }
}

data class WorkerConfig(
    val dnsProvider: DnsProvider = DnsProvider.CF_QUICK,
    val domain: String = "",
    val dnsApiToken: String = "",
    val cloudflareZoneId: String = "",
    val acmeEmail: String = "",
    val cfTunnelToken: String = "",
    val cfTunnelHostname: String = "",
    val port: Int = 8787,
    val workerToken: String = "",
    val autoSyncDns: Boolean = true,
    val autoRenewCert: Boolean = true,
    val useStaging: Boolean = false,
    val accessLog: Boolean = true,
    val autoStartOnLaunch: Boolean = false,
    val manualIpOverride: String = "",
    val useVirtualIpVpn: Boolean = true,
    val virtualPublicIp: String = VirtualIpValidator.DEFAULT_VIRTUAL_IP,
    val vpnDualTunBypass: Boolean = true,
    val frontendUrl: String = DEFAULT_FRONTEND_URL,
    val setupCompleted: Boolean = false,
) {
    /** Normalizes domain for Local HTTPS modes (for DuckDNS appends .duckdns.org automatically when missing). */
    fun normalizedDomain(): String {
        val raw = domain.trim().lowercase()
            .removePrefix("https://")
            .removePrefix("http://")
            .substringBefore("/")
            .substringBefore(":")
            .trimEnd('.')
        if (raw.isEmpty()) return ""
        return if (dnsProvider == DnsProvider.DUCKDNS && !raw.endsWith(".duckdns.org") && !raw.contains(".")) {
            "$raw.duckdns.org"
        } else {
            raw
        }
    }

    /** Normalizes the configured Cloudflare Zero Trust Public Hostname for Named Tunnel mode. */
    fun normalizedTunnelHostname(): String =
        CloudflareTunnelTokenParser.normalizeTunnelHostname(cfTunnelHostname)

    /** Returns the validated virtual public IPv4 address (falls back to 7.7.7.7 if invalid). */
    fun normalizedVirtualPublicIp(): String =
        VirtualIpValidator.validate(virtualPublicIp).let {
            if (it.valid) it.normalized else VirtualIpValidator.DEFAULT_VIRTUAL_IP
        }

    /**
     * Returns the IPv4 address that Local HTTPS DNS A-records should point to:
     * - When Virtual Public IP VPN is enabled: the virtual public IP (e.g. `7.7.7.7`), bypassing Tesla's RFC 1918 block.
     * - Otherwise: the detected private Hotspot IP (or manual override).
     */
    fun effectiveLocalDnsTargetIp(detectedHotspotIp: String): String {
        if (!dnsProvider.isLocalTlsMode) return ""
        return if (useVirtualIpVpn) {
            normalizedVirtualPublicIp()
        } else {
            detectedHotspotIp.trim()
        }
    }

    /** Static configured HTTPS URL (blank for Quick Tunnel because its URL is assigned at runtime). */
    fun publicUrl(): String = when (dnsProvider) {
        DnsProvider.CF_QUICK -> ""
        DnsProvider.CF_NAMED -> {
            val host = normalizedTunnelHostname()
            if (host.isEmpty()) "" else "https://$host"
        }
        DnsProvider.DUCKDNS, DnsProvider.CLOUDFLARE, DnsProvider.MANUAL -> {
            val host = normalizedDomain()
            if (host.isEmpty()) "" else if (port == 443) "https://$host" else "https://$host:$port"
        }
    }

    /** Resolves the live public HTTPS URL, taking Quick Tunnel's dynamic runtime URL into account. */
    fun activePublicUrl(runtimeUrl: String = ""): String {
        val cleanRuntime = runtimeUrl.trim().trimEnd('/')
        return if (dnsProvider.isQuickTunnel) {
            if (cleanRuntime.startsWith("https://")) cleanRuntime else ""
        } else {
            publicUrl().ifBlank { if (cleanRuntime.startsWith("https://")) cleanRuntime else "" }
        }
    }

    fun isConfiguredForStart(): Boolean {
        if (workerToken.trim().length < 16) return false
        return when (dnsProvider) {
            DnsProvider.CF_QUICK -> true
            DnsProvider.CF_NAMED -> CloudflareTunnelTokenParser.tryParse(cfTunnelToken) != null
            DnsProvider.DUCKDNS, DnsProvider.CLOUDFLARE, DnsProvider.MANUAL ->
                normalizedDomain().isNotBlank()
        }
    }

    fun resolvedFrontendUrl(): String {
        val raw = frontendUrl.trim().trimEnd('/')
        return if (raw.startsWith("http://") || raw.startsWith("https://")) raw else DEFAULT_FRONTEND_URL
    }

    /**
     * Same-origin Tesla setup link: opens the reverse-proxied web app directly on the Worker's
     * own HTTPS origin, saving the worker URL + token and scrubbing the hash from the address bar.
     */
    fun magicLink(runtimeUrl: String = ""): String {
        val url = activePublicUrl(runtimeUrl)
        val tok = workerToken.trim()
        if (url.isEmpty() || tok.isEmpty()) return ""
        val encUrl = URLEncoder.encode(url, "UTF-8")
        val encTok = URLEncoder.encode(tok, "UTF-8")
        return "$url/#worker=$encUrl&token=$encTok"
    }

    companion object {
        const val DEFAULT_FRONTEND_URL = "https://jvitor83.github.io/tesla-player"
    }
}

class WorkerPrefs(context: Context) {
    private val appContext = context.applicationContext
    private val prefs: SharedPreferences =
        appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    val certsDir: File
        get() = File(appContext.filesDir, "certs").apply { mkdirs() }

    val fullchainFile: File get() = File(certsDir, "fullchain.pem")
    val privkeyFile: File get() = File(certsDir, "privkey.pem")
    val acmeAccountKeyFile: File get() = File(certsDir, "acme-account.pem")
    val acmeStagingAccountKeyFile: File get() = File(certsDir, "acme-account-staging.pem")

    fun load(): WorkerConfig {
        var token = prefs.getString(KEY_WORKER_TOKEN, "")?.trim().orEmpty()
        if (token.length < 16) {
            token = generateStrongToken()
            prefs.edit().putString(KEY_WORKER_TOKEN, token).apply()
        }
        val savedVirtualIp = prefs.getString(KEY_VIRTUAL_PUBLIC_IP, VirtualIpValidator.DEFAULT_VIRTUAL_IP)
            ?.trim()
            .orEmpty()
            .ifBlank { VirtualIpValidator.DEFAULT_VIRTUAL_IP }
        return WorkerConfig(
            dnsProvider = DnsProvider.fromId(prefs.getString(KEY_DNS_PROVIDER, DnsProvider.CF_QUICK.id)),
            domain = prefs.getString(KEY_DOMAIN, "")?.trim().orEmpty(),
            dnsApiToken = prefs.getString(KEY_DNS_API_TOKEN, "")?.trim().orEmpty(),
            cloudflareZoneId = prefs.getString(KEY_CF_ZONE_ID, "")?.trim().orEmpty(),
            acmeEmail = prefs.getString(KEY_ACME_EMAIL, "")?.trim().orEmpty(),
            cfTunnelToken = prefs.getString(KEY_CF_TUNNEL_TOKEN, "")?.trim().orEmpty(),
            cfTunnelHostname = prefs.getString(KEY_CF_TUNNEL_HOSTNAME, "")?.trim().orEmpty(),
            port = prefs.getInt(KEY_PORT, 8787).coerceIn(1024, 65535),
            workerToken = token,
            autoSyncDns = prefs.getBoolean(KEY_AUTO_SYNC_DNS, true),
            autoRenewCert = prefs.getBoolean(KEY_AUTO_RENEW_CERT, true),
            useStaging = prefs.getBoolean(KEY_USE_STAGING, false),
            accessLog = prefs.getBoolean(KEY_ACCESS_LOG, true),
            autoStartOnLaunch = prefs.getBoolean(KEY_AUTO_START_LAUNCH, false),
            manualIpOverride = prefs.getString(KEY_MANUAL_IP, "")?.trim().orEmpty(),
            useVirtualIpVpn = prefs.getBoolean(KEY_USE_VIRTUAL_IP_VPN, true),
            virtualPublicIp = savedVirtualIp,
            vpnDualTunBypass = prefs.getBoolean(KEY_VPN_DUAL_TUN_BYPASS, true),
            frontendUrl = prefs.getString(KEY_FRONTEND_URL, WorkerConfig.DEFAULT_FRONTEND_URL)
                ?.trim()
                .orEmpty()
                .ifBlank { WorkerConfig.DEFAULT_FRONTEND_URL },
            setupCompleted = prefs.getBoolean(KEY_SETUP_COMPLETED, false),
        )
    }

    fun save(config: WorkerConfig) {
        prefs.edit()
            .putString(KEY_DNS_PROVIDER, config.dnsProvider.id)
            .putString(KEY_DOMAIN, config.domain.trim())
            .putString(KEY_DNS_API_TOKEN, config.dnsApiToken.trim())
            .putString(KEY_CF_ZONE_ID, config.cloudflareZoneId.trim())
            .putString(KEY_ACME_EMAIL, config.acmeEmail.trim())
            .putString(KEY_CF_TUNNEL_TOKEN, config.cfTunnelToken.trim())
            .putString(KEY_CF_TUNNEL_HOSTNAME, config.cfTunnelHostname.trim())
            .putInt(KEY_PORT, config.port.coerceIn(1024, 65535))
            .putString(KEY_WORKER_TOKEN, config.workerToken.trim())
            .putBoolean(KEY_AUTO_SYNC_DNS, config.autoSyncDns)
            .putBoolean(KEY_AUTO_RENEW_CERT, config.autoRenewCert)
            .putBoolean(KEY_USE_STAGING, config.useStaging)
            .putBoolean(KEY_ACCESS_LOG, config.accessLog)
            .putBoolean(KEY_AUTO_START_LAUNCH, config.autoStartOnLaunch)
            .putString(KEY_MANUAL_IP, config.manualIpOverride.trim())
            .putBoolean(KEY_USE_VIRTUAL_IP_VPN, config.useVirtualIpVpn)
            .putString(KEY_VIRTUAL_PUBLIC_IP, config.normalizedVirtualPublicIp())
            .putBoolean(KEY_VPN_DUAL_TUN_BYPASS, config.vpnDualTunBypass)
            .putString(KEY_FRONTEND_URL, config.resolvedFrontendUrl())
            .putBoolean(KEY_SETUP_COMPLETED, config.setupCompleted)
            .apply()
    }

    fun markSetupCompleted(completed: Boolean) {
        prefs.edit().putBoolean(KEY_SETUP_COMPLETED, completed).apply()
    }

    fun saveLastSyncedDns(domain: String, ip: String) {
        prefs.edit()
            .putString(KEY_LAST_SYNCED_DOMAIN, domain)
            .putString(KEY_LAST_SYNCED_IP, ip)
            .putLong(KEY_LAST_SYNCED_AT, System.currentTimeMillis())
            .apply()
    }

    fun lastSyncedDomain(): String = prefs.getString(KEY_LAST_SYNCED_DOMAIN, "").orEmpty()
    fun lastSyncedIp(): String = prefs.getString(KEY_LAST_SYNCED_IP, "").orEmpty()
    fun lastSyncedAt(): Long = prefs.getLong(KEY_LAST_SYNCED_AT, 0L)

    companion object {
        private const val PREFS_NAME = "tesla_worker_prefs"
        private const val KEY_DNS_PROVIDER = "dns_provider"
        private const val KEY_DOMAIN = "domain"
        private const val KEY_DNS_API_TOKEN = "dns_api_token"
        private const val KEY_CF_ZONE_ID = "cf_zone_id"
        private const val KEY_ACME_EMAIL = "acme_email"
        private const val KEY_CF_TUNNEL_TOKEN = "cf_tunnel_token"
        private const val KEY_CF_TUNNEL_HOSTNAME = "cf_tunnel_hostname"
        private const val KEY_PORT = "port"
        private const val KEY_WORKER_TOKEN = "worker_token"
        private const val KEY_AUTO_SYNC_DNS = "auto_sync_dns"
        private const val KEY_AUTO_RENEW_CERT = "auto_renew_cert"
        private const val KEY_USE_STAGING = "use_staging"
        private const val KEY_ACCESS_LOG = "access_log"
        private const val KEY_AUTO_START_LAUNCH = "auto_start_launch"
        private const val KEY_MANUAL_IP = "manual_ip"
        private const val KEY_USE_VIRTUAL_IP_VPN = "use_virtual_ip_vpn"
        private const val KEY_VIRTUAL_PUBLIC_IP = "virtual_public_ip"
        private const val KEY_VPN_DUAL_TUN_BYPASS = "vpn_dual_tun_bypass"
        private const val KEY_FRONTEND_URL = "frontend_url"
        private const val KEY_SETUP_COMPLETED = "setup_completed"
        private const val KEY_LAST_SYNCED_DOMAIN = "last_synced_domain"
        private const val KEY_LAST_SYNCED_IP = "last_synced_ip"
        private const val KEY_LAST_SYNCED_AT = "last_synced_at"

        fun generateStrongToken(): String {
            val bytes = ByteArray(32)
            SecureRandom().nextBytes(bytes)
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
        }
    }
}
