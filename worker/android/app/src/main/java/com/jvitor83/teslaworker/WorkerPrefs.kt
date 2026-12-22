package com.jvitor83.teslaworker

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import java.io.File
import java.security.SecureRandom
import java.util.Base64

enum class DnsProvider(val id: String, val label: String) {
    DUCKDNS("duckdns", "DuckDNS (Free)"),
    CLOUDFLARE("cloudflare", "Cloudflare DNS"),
    MANUAL("manual", "Manual (Import PEM)");

    companion object {
        fun fromId(id: String?): DnsProvider =
            entries.firstOrNull { it.id == id } ?: DUCKDNS
    }
}

data class WorkerConfig(
    val dnsProvider: DnsProvider = DnsProvider.DUCKDNS,
    val domain: String = "",
    val dnsApiToken: String = "",
    val cloudflareZoneId: String = "",
    val acmeEmail: String = "",
    val port: Int = 8787,
    val workerToken: String = "",
    val autoSyncDns: Boolean = true,
    val autoRenewCert: Boolean = true,
    val useStaging: Boolean = false,
    val accessLog: Boolean = true,
    val autoStartOnLaunch: Boolean = false,
    val manualIpOverride: String = "",
    val frontendUrl: String = DEFAULT_FRONTEND_URL,
    val setupCompleted: Boolean = false,
) {
    /** Normalizes domain (for DuckDNS appends .duckdns.org automatically when missing). */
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

    fun publicUrl(): String {
        val host = normalizedDomain()
        if (host.isEmpty()) return ""
        return if (port == 443) "https://$host" else "https://$host:$port"
    }

    fun resolvedFrontendUrl(): String {
        val raw = frontendUrl.trim().trimEnd('/')
        return if (raw.startsWith("http://") || raw.startsWith("https://")) raw else DEFAULT_FRONTEND_URL
    }

    /**
     * Same-origin Tesla setup link: opens the reverse-proxied web app directly on the Worker's
     * own HTTPS origin (private -> private), avoiding Chromium's silent Local Network Access block.
     */
    fun magicLink(): String {
        val url = publicUrl()
        val tok = workerToken.trim()
        if (url.isEmpty() || tok.isEmpty()) return ""
        return "$url/#worker=${Uri.encode(url)}&token=${Uri.encode(tok)}"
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
        return WorkerConfig(
            dnsProvider = DnsProvider.fromId(prefs.getString(KEY_DNS_PROVIDER, DnsProvider.DUCKDNS.id)),
            domain = prefs.getString(KEY_DOMAIN, "")?.trim().orEmpty(),
            dnsApiToken = prefs.getString(KEY_DNS_API_TOKEN, "")?.trim().orEmpty(),
            cloudflareZoneId = prefs.getString(KEY_CF_ZONE_ID, "")?.trim().orEmpty(),
            acmeEmail = prefs.getString(KEY_ACME_EMAIL, "")?.trim().orEmpty(),
            port = prefs.getInt(KEY_PORT, 8787).coerceIn(1024, 65535),
            workerToken = token,
            autoSyncDns = prefs.getBoolean(KEY_AUTO_SYNC_DNS, true),
            autoRenewCert = prefs.getBoolean(KEY_AUTO_RENEW_CERT, true),
            useStaging = prefs.getBoolean(KEY_USE_STAGING, false),
            accessLog = prefs.getBoolean(KEY_ACCESS_LOG, true),
            autoStartOnLaunch = prefs.getBoolean(KEY_AUTO_START_LAUNCH, false),
            manualIpOverride = prefs.getString(KEY_MANUAL_IP, "")?.trim().orEmpty(),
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
            .putInt(KEY_PORT, config.port.coerceIn(1024, 65535))
            .putString(KEY_WORKER_TOKEN, config.workerToken.trim())
            .putBoolean(KEY_AUTO_SYNC_DNS, config.autoSyncDns)
            .putBoolean(KEY_AUTO_RENEW_CERT, config.autoRenewCert)
            .putBoolean(KEY_USE_STAGING, config.useStaging)
            .putBoolean(KEY_ACCESS_LOG, config.accessLog)
            .putBoolean(KEY_AUTO_START_LAUNCH, config.autoStartOnLaunch)
            .putString(KEY_MANUAL_IP, config.manualIpOverride.trim())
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
        private const val KEY_PORT = "port"
        private const val KEY_WORKER_TOKEN = "worker_token"
        private const val KEY_AUTO_SYNC_DNS = "auto_sync_dns"
        private const val KEY_AUTO_RENEW_CERT = "auto_renew_cert"
        private const val KEY_USE_STAGING = "use_staging"
        private const val KEY_ACCESS_LOG = "access_log"
        private const val KEY_AUTO_START_LAUNCH = "auto_start_launch"
        private const val KEY_MANUAL_IP = "manual_ip"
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
