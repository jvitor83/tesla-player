package com.jvitor83.teslaworker

import android.content.Context
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URL
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

data class QuickTunnelLease(
    val tunnelId: String,
    val hostname: String,
    val accountTag: String,
    val secret: String,
) {
    val publicUrl: String get() = "https://$hostname"
}

data class TunnelConnectionInfo(
    val publicUrl: String,
    val tunnelId: String,
    val edgeLocation: String,
)

/**
 * Manages the bundled native `cloudflared` binary (`libcloudflared.so`) on non-root Android.
 *
 * Key Android workarounds (Go's pure-Go DNS fails on Android because `/etc/resolv.conf` does not exist):
 *  1. `libcloudflared.so` is packaged in `jniLibs/<abi>/` with `extractNativeLibs=true` so Android
 *     extracts it to `nativeLibraryDir` with execute permission (bypassing Android 10+ W^X).
 *  2. Quick Tunnel registration (`POST https://api.trycloudflare.com/tunnel`) runs in Kotlin via
 *     Android's native Java DNS resolver instead of inside Go.
 *  3. Cloudflare Edge IPs (`region1.v2.argotunnel.com` & `region2.v2.argotunnel.com`) are resolved
 *     via Java `InetAddress.getAllByName()` and passed as separate `--edge <ip>:7844` flags
 *     together with `--protocol http2 --edge-ip-version 4 --no-autoupdate --no-prechecks`, so
 *     `cloudflared` connects directly to Cloudflare Edge with zero Go DNS lookups.
 *  4. For Named Tunnels, `TUNNEL_TOKEN` is passed via process environment variable (never CLI args).
 */
class CloudflareTunnelManager(private val context: Context) {

    @Volatile
    private var process: Process? = null

    @Volatile
    private var readerThread: Thread? = null

    private val lock = Any()

    private val runtimeDir: File
        get() = File(context.filesDir, "cloudflared").apply { mkdirs() }

    fun isBinaryAvailable(): Boolean = locateBinary().let { it.isFile && it.canExecute() }

    fun isRunning(): Boolean = process?.isAlive == true

    /**
     * Phase 1 for Quick Tunnel: leases an ephemeral `*.trycloudflare.com` tunnel using Android's
     * native HTTPS/DNS stack so we know the public HTTPS URL BEFORE starting Python & cloudflared.
     */
    fun leaseQuickTunnel(log: (String) -> Unit): QuickTunnelLease {
        log("Requesting free Cloudflare Quick Tunnel (*.trycloudflare.com)...")
        val conn = (URL(TRYCLOUDFLARE_API).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 15_000
            readTimeout = 15_000
            doOutput = true
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("User-Agent", "cloudflared/$CLOUDFLARED_VERSION")
        }
        val body = try {
            conn.outputStream.use { /* empty POST body */ }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                throw IOException("api.trycloudflare.com returned HTTP $code: ${text.take(200)}")
            }
            text
        } finally {
            conn.disconnect()
        }

        val root = JSONObject(body)
        if (!root.optBoolean("success", false)) {
            throw IOException("Cloudflare Quick Tunnel API rejected request: ${body.take(200)}")
        }
        val result = root.getJSONObject("result")
        val lease = QuickTunnelLease(
            tunnelId = result.getString("id").trim(),
            hostname = result.getString("hostname").trim(),
            accountTag = result.getString("account_tag").trim(),
            secret = result.getString("secret").trim(),
        )
        require(lease.tunnelId.isNotEmpty() && lease.hostname.isNotEmpty() && lease.secret.isNotEmpty()) {
            "Incomplete response from api.trycloudflare.com."
        }
        log("Quick Tunnel leased: ${lease.publicUrl}")
        return lease
    }

    /**
     * Launches `cloudflared` for a previously leased Quick Tunnel pointing to `http://127.0.0.1:<localPort>`.
     */
    suspend fun startQuickTunnel(
        lease: QuickTunnelLease,
        localPort: Int,
        log: (String) -> Unit,
    ): TunnelConnectionInfo {
        stop()
        val binary = requireBinary()
        val edges = resolveEdgeAddresses(log)

        val dir = runtimeDir
        val credsFile = File(dir, "quick_creds.json")
        val configFile = File(dir, "quick_config.yml")

        val credsJson = JSONObject().apply {
            put("AccountTag", lease.accountTag)
            put("TunnelID", lease.tunnelId)
            put("TunnelSecret", lease.secret)
        }.toString()
        credsFile.writeText(credsJson, Charsets.UTF_8)
        credsFile.setReadable(false, false)
        credsFile.setReadable(true, true)

        // Include both exact hostname and catch-all ingress pointing to the local Python worker.
        val yaml = buildString {
            appendLine("tunnel: ${lease.tunnelId}")
            appendLine("credentials-file: ${credsFile.absolutePath}")
            appendLine("protocol: http2")
            appendLine("ingress:")
            appendLine("  - hostname: ${lease.hostname}")
            appendLine("    service: http://127.0.0.1:$localPort")
            appendLine("  - service: http://127.0.0.1:$localPort")
        }
        configFile.writeText(yaml, Charsets.UTF_8)

        val cmd = buildQuickCommand(
            binaryPath = binary.absolutePath,
            configPath = configFile.absolutePath,
            tunnelId = lease.tunnelId,
            edges = edges,
        )
        val edgePop = launchAndAwaitConnection(
            cmd = cmd,
            envExtras = emptyMap(),
            secretsToRedact = listOf(lease.secret),
            log = log,
        )
        return TunnelConnectionInfo(
            publicUrl = lease.publicUrl,
            tunnelId = lease.tunnelId,
            edgeLocation = edgePop,
        )
    }

    /**
     * Launches `cloudflared` in Named Tunnel mode using a Cloudflare Zero Trust tunnel token.
     */
    suspend fun startNamedTunnel(
        parsedToken: ParsedTunnelToken,
        configuredPublicUrl: String,
        log: (String) -> Unit,
    ): TunnelConnectionInfo {
        stop()
        val binary = requireBinary()
        val edges = resolveEdgeAddresses(log)

        val cmd = buildNamedCommand(
            binaryPath = binary.absolutePath,
            edges = edges,
        )
        val edgePop = launchAndAwaitConnection(
            cmd = cmd,
            envExtras = mapOf("TUNNEL_TOKEN" to parsedToken.rawToken),
            secretsToRedact = listOf(parsedToken.rawToken, parsedToken.secret),
            log = log,
        )
        return TunnelConnectionInfo(
            publicUrl = configuredPublicUrl,
            tunnelId = parsedToken.tunnelId,
            edgeLocation = edgePop,
        )
    }

    fun stop() {
        val proc: Process?
        val threadToJoin: Thread?
        synchronized(lock) {
            proc = process
            threadToJoin = readerThread
            process = null
            readerThread = null
        }
        if (proc != null) {
            runCatching { proc.destroy() }
            val exited = runCatching { proc.waitFor(2_500, TimeUnit.MILLISECONDS) }.getOrDefault(false)
            if (!exited) {
                runCatching { proc.destroyForcibly() }
                runCatching { proc.waitFor(1_500, TimeUnit.MILLISECONDS) }
            }
        }
        runCatching { threadToJoin?.join(1_000) }
        // Clean up ephemeral Quick Tunnel credentials.
        runCatching { File(runtimeDir, "quick_creds.json").delete() }
        runCatching { File(runtimeDir, "quick_config.yml").delete() }
    }

    private suspend fun launchAndAwaitConnection(
        cmd: List<String>,
        envExtras: Map<String, String>,
        secretsToRedact: List<String>,
        log: (String) -> Unit,
    ): String {
        val connected = CompletableDeferred<String>()
        val pb = ProcessBuilder(cmd).apply {
            directory(runtimeDir)
            redirectErrorStream(true)
            environment()["HOME"] = runtimeDir.absolutePath
            envExtras.forEach { (k, v) -> environment()[k] = v }
        }

        val proc = pb.start()
        val reader = thread(start = true, isDaemon = true, name = "cloudflared-log-reader") {
            try {
                proc.inputStream.bufferedReader(Charsets.UTF_8).useLines { lines ->
                    for (rawLine in lines) {
                        val line = sanitizeLine(rawLine, secretsToRedact)
                        if (isNoisyAndroidLine(line)) continue

                        val pop = extractRegisteredLocation(line)
                        if (pop != null) {
                            log("Cloudflare Tunnel connected (edge: $pop · HTTP/2)")
                            if (!connected.isCompleted) connected.complete(pop)
                            continue
                        }

                        val fatal = extractFatalTunnelError(line)
                        if (fatal != null) {
                            log("cloudflared error: $fatal")
                            if (!connected.isCompleted) {
                                connected.completeExceptionally(IOException(fatal))
                            }
                            continue
                        }

                        if (shouldForwardLogLine(line)) {
                            log("cloudflared: $line")
                        }
                    }
                }
            } catch (_: Exception) {
                // Stream closed on process termination.
            } finally {
                val exitCode = runCatching { proc.waitFor() }.getOrDefault(-1)
                if (!connected.isCompleted) {
                    connected.completeExceptionally(
                        IOException("cloudflared exited unexpectedly (code $exitCode) before connecting."),
                    )
                }
            }
        }

        synchronized(lock) {
            process = proc
            readerThread = reader
        }

        return try {
            withTimeout(CONNECT_TIMEOUT_MS) { connected.await() }
        } catch (err: Exception) {
            stop()
            throw err
        }
    }

    private fun locateBinary(): File =
        File(context.applicationInfo.nativeLibraryDir, BINARY_NAME)

    private fun requireBinary(): File {
        val bin = locateBinary()
        if (!bin.isFile) {
            throw IllegalStateException(
                "Bundled cloudflared binary not found (${bin.absolutePath}). Reinstall the arm64-v8a APK.",
            )
        }
        if (!bin.canExecute()) {
            throw IllegalStateException(
                "cloudflared binary is not executable (${bin.absolutePath}).",
            )
        }
        return bin
    }

    private fun resolveEdgeAddresses(log: (String) -> Unit): List<String> {
        val r1 = resolveRegionIpv4("region1.v2.argotunnel.com")
        val r2 = resolveRegionIpv4("region2.v2.argotunnel.com")
        val chosen = selectEdgeAddresses(r1, r2)
        log("Resolved ${chosen.size} Cloudflare edge servers via Android DNS (${chosen.first()})")
        return chosen
    }

    private fun resolveRegionIpv4(host: String): List<String> = runCatching {
        InetAddress.getAllByName(host)
            .filterIsInstance<Inet4Address>()
            .mapNotNull { it.hostAddress }
            .distinct()
    }.getOrDefault(emptyList())

    companion object {
        const val CLOUDFLARED_VERSION = "2026.12.2"
        const val BINARY_NAME = "libcloudflared.so"
        const val TRYCLOUDFLARE_API = "https://api.trycloudflare.com/tunnel"
        const val QUICK_DNS_GRACE_MS = 6_000L
        private const val CONNECT_TIMEOUT_MS = 25_000L
        private const val EDGE_PORT = 7844

        // Stable Cloudflare Anycast Tunnel edge IPs used only if Java DNS temporarily fails.
        internal val FALLBACK_EDGE_IPS = listOf(
            "198.41.192.77:$EDGE_PORT",
            "198.41.192.107:$EDGE_PORT",
            "198.41.200.13:$EDGE_PORT",
            "198.41.200.113:$EDGE_PORT",
        )

        internal fun selectEdgeAddresses(region1Ips: List<String>, region2Ips: List<String>): List<String> {
            val out = LinkedHashSet<String>()
            region1Ips.shuffled().take(2).forEach { out.add("$it:$EDGE_PORT") }
            region2Ips.shuffled().take(2).forEach { out.add("$it:$EDGE_PORT") }
            if (out.size < 4) {
                (region1Ips + region2Ips).forEach {
                    if (out.size < 4) out.add("$it:$EDGE_PORT")
                }
            }
            if (out.isEmpty()) {
                return FALLBACK_EDGE_IPS
            }
            return out.toList()
        }

        internal fun buildQuickCommand(
            binaryPath: String,
            configPath: String,
            tunnelId: String,
            edges: List<String>,
        ): List<String> = buildList {
            add(binaryPath)
            add("tunnel")
            add("--config")
            add(configPath)
            add("--protocol")
            add("http2")
            add("--edge-ip-version")
            add("4")
            add("--no-autoupdate")
            add("--no-prechecks")
            add("--metrics")
            add("127.0.0.1:0")
            for (edge in edges) {
                add("--edge")
                add(edge)
            }
            add("run")
            add(tunnelId)
        }

        internal fun buildNamedCommand(
            binaryPath: String,
            edges: List<String>,
        ): List<String> = buildList {
            add(binaryPath)
            add("tunnel")
            add("--protocol")
            add("http2")
            add("--edge-ip-version")
            add("4")
            add("--no-autoupdate")
            add("--no-prechecks")
            add("--metrics")
            add("127.0.0.1:0")
            for (edge in edges) {
                add("--edge")
                add(edge)
            }
            add("run")
        }

        internal fun extractRegisteredLocation(line: String): String? {
            if (!line.contains("Registered tunnel connection")) return null
            val match = Regex("location=([a-zA-Z0-9_-]+)").find(line)
            return match?.groupValues?.getOrNull(1) ?: "cloudflare"
        }

        internal fun extractFatalTunnelError(line: String): String? {
            return when {
                line.contains("Failed to get tunnel", ignoreCase = true) ->
                    "Cloudflare rejected the tunnel token (tunnel not found or revoked)."
                line.contains("Provided Tunnel token is not valid", ignoreCase = true) ->
                    "Cloudflare Tunnel token is invalid."
                line.contains("Unauthorized", ignoreCase = true) && line.contains("ERR") ->
                    "Unauthorized Cloudflare Tunnel credentials."
                else -> null
            }
        }

        internal fun isNoisyAndroidLine(line: String): Boolean {
            val l = line.trim()
            if (l.isEmpty()) return true
            return l.contains("ping_group_range") ||
                l.contains("ICMP proxy") ||
                l.contains("cfd-features.argotunnel.com") ||
                l.contains("Failed to fetch features") ||
                l.contains("Tunnel connection curve preferences")
        }

        internal fun shouldForwardLogLine(line: String): Boolean {
            return line.contains(" ERR ") ||
                line.contains(" FTL ") ||
                line.contains(" WRN ") ||
                line.contains("Updated to new configuration") ||
                line.contains("Retrying connection") ||
                line.contains("Unregistered tunnel connection")
        }

        internal fun sanitizeLine(raw: String, secrets: List<String>): String {
            var out = raw
            for (secret in secrets) {
                if (secret.length >= 8 && out.contains(secret)) {
                    out = out.replace(secret, "[REDACTED]")
                }
            }
            return out
        }
    }
}
