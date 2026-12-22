package com.jvitor83.teslaworker

import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.system.OsConstants
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeout
import java.io.Closeable
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.concurrent.Executors

/**
 * Validates user-configured virtual public IPv4 addresses used to bypass
 * Tesla's RFC 1918 private-IP block without root.
 */
object VirtualIpValidator {
    const val DEFAULT_VIRTUAL_IP = "7.7.7.7"
    const val PLACEHOLDER_TUN_IP = "192.168.229.229"

    data class ValidationResult(
        val valid: Boolean,
        val normalized: String = "",
        val error: String? = null,
    )

    fun validate(raw: String): ValidationResult {
        val trimmed = raw.trim()
        val parts = trimmed.split(".")
        if (parts.size != 4) {
            return ValidationResult(false, error = "Enter a valid IPv4 address (e.g. $DEFAULT_VIRTUAL_IP).")
        }
        val octets = parts.map { part ->
            if (part.isEmpty() || (part.length > 1 && part.startsWith("0"))) {
                return ValidationResult(false, error = "Invalid IPv4 octet: '$part'.")
            }
            val n = part.toIntOrNull()
                ?: return ValidationResult(false, error = "Invalid IPv4 octet: '$part'.")
            if (n !in 0..255) {
                return ValidationResult(false, error = "IPv4 octet out of range (0-255): $n.")
            }
            n
        }
        val normalized = octets.joinToString(".")
        if (normalized == PLACEHOLDER_TUN_IP) {
            return ValidationResult(
                false,
                error = "$PLACEHOLDER_TUN_IP is reserved for the internal Android 14+ compatibility interface.",
            )
        }
        val a = octets[0]
        val b = octets[1]
        return when {
            a == 0 -> ValidationResult(false, error = "0.0.0.0/8 is not a valid virtual public IP.")
            a == 127 -> ValidationResult(false, error = "Loopback (127.0.0.0/8) is blocked by Tesla.")
            a == 10 -> ValidationResult(false, error = "10.0.0.0/8 is RFC 1918 private and blocked by Tesla.")
            a == 172 && b in 16..31 -> ValidationResult(
                false,
                error = "172.16.0.0/12 is RFC 1918 private and blocked by Tesla.",
            )
            a == 192 && b == 168 -> ValidationResult(
                false,
                error = "192.168.0.0/16 is RFC 1918 private and blocked by Tesla.",
            )
            a == 169 && b == 254 -> ValidationResult(
                false,
                error = "169.254.0.0/16 (link-local) is blocked by Tesla.",
            )
            a >= 224 -> ValidationResult(
                false,
                error = "Multicast/reserved IPv4 (224.0.0.0+) cannot be used.",
            )
            else -> ValidationResult(true, normalized = normalized)
        }
    }
}

/** Minimal abstraction over [ParcelFileDescriptor] so the Dual-TUN lifecycle is JVM unit-testable. */
internal interface TunHandle : Closeable {
    fun dup(): TunHandle
}

internal interface TunFactory {
    fun establish(sessionName: String, ipv4Address: String): TunHandle?
}

/**
 * Orchestrates the non-root Virtual Public IP TUN lifecycle:
 *
 * 1. Establishes TUN #1 with `<virtualIp>/32` and a point `/32` route (NEVER `0.0.0.0/0`,
 *    so normal mobile internet stays untouched). The Linux kernel automatically registers
 *    `<virtualIp>` in the `local` routing table (priority 0), so packets sent by Hotspot
 *    clients (Tesla) to `<virtualIp>:<port>` are delivered to our HTTPS server bound on
 *    `0.0.0.0:<port>`.
 * 2. When [dualTunBypass] is enabled (default for Android 14/15/16 compatibility after the
 *    June 2024 Play System Update), duplicates TUN #1's FD and immediately establishes a
 *    second placeholder TUN (`192.168.229.229/32`). Holding both primary FDs keeps TUN #1's
 *    `<virtualIp>/32` address in the kernel `local` table while TUN #1 is no longer Android's
 *    active VPN interface, allowing Hotspot traffic to reach `<virtualIp>:<port>`.
 * 3. Neither TUN spawns a packet loop or routes external traffic.
 */
internal class VirtualIpTunSession(private val factory: TunFactory) {

    data class OpenResult(
        val virtualIp: String,
        val dualTunBypass: Boolean,
    )

    private val lock = Any()
    private var primaryFd: TunHandle? = null
    private var primaryDupFd: TunHandle? = null
    private var placeholderFd: TunHandle? = null
    private var activeIp: String = ""
    private var dualTunActive: Boolean = false

    fun open(virtualIp: String, dualTunBypass: Boolean): OpenResult = synchronized(lock) {
        val validation = VirtualIpValidator.validate(virtualIp)
        require(validation.valid) { validation.error ?: "Invalid virtual IPv4: $virtualIp" }
        val normalized = validation.normalized

        closeLocked()

        val primary = factory.establish("Tesla Worker Virtual IP ($normalized)", normalized)
            ?: throw IllegalStateException(
                "Android VPN permission is missing or was revoked. Open Tesla Worker and tap Start to accept the VPN prompt.",
            )

        if (!dualTunBypass) {
            primaryFd = primary
            activeIp = normalized
            dualTunActive = false
            return@synchronized OpenResult(normalized, dualTunBypass = false)
        }

        val dup = try {
            primary.dup()
        } catch (err: Exception) {
            runCatching { primary.close() }
            throw IllegalStateException("Failed to duplicate primary TUN descriptor: ${err.message}", err)
        }

        val placeholder = try {
            factory.establish(
                "Tesla Worker Local Compatibility",
                VirtualIpValidator.PLACEHOLDER_TUN_IP,
            ) ?: throw IllegalStateException(
                "Failed to establish Android 14+ compatibility TUN (${VirtualIpValidator.PLACEHOLDER_TUN_IP}/32).",
            )
        } catch (err: Exception) {
            runCatching { dup.close() }
            runCatching { primary.close() }
            throw err
        }

        primaryFd = primary
        primaryDupFd = dup
        placeholderFd = placeholder
        activeIp = normalized
        dualTunActive = true
        OpenResult(normalized, dualTunBypass = true)
    }

    fun close() = synchronized(lock) {
        closeLocked()
    }

    fun isOpen(): Boolean = synchronized(lock) {
        primaryFd != null
    }

    fun currentVirtualIp(): String = synchronized(lock) {
        if (primaryFd != null) activeIp else ""
    }

    fun isDualTunActive(): Boolean = synchronized(lock) {
        primaryFd != null && dualTunActive
    }

    private fun closeLocked() {
        val p2 = placeholderFd
        val dup = primaryDupFd
        val p1 = primaryFd
        placeholderFd = null
        primaryDupFd = null
        primaryFd = null
        activeIp = ""
        dualTunActive = false

        runCatching { p2?.close() }
        runCatching { dup?.close() }
        runCatching { p1?.close() }
    }
}

private class ParcelTunHandle(private val pfd: ParcelFileDescriptor) : TunHandle {
    override fun dup(): TunHandle = ParcelTunHandle(pfd.dup())
    override fun close() = pfd.close()
}

/**
 * Local-only non-root [VpnService] that binds a virtual public IPv4 address (default `7.7.7.7/32`)
 * without adding a `0.0.0.0/0` default route, allowing the Tesla in-car browser over Android
 * Mobile Hotspot to connect to the phone's valid-HTTPS worker without hitting Tesla's RFC 1918
 * private-IP block.
 */
class VirtualIpVpnService : VpnService() {

    private val executor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "TeslaWorker-VirtualIpVpn").apply { isDaemon = true }
    }

    private val session = VirtualIpTunSession(object : TunFactory {
        override fun establish(sessionName: String, ipv4Address: String): TunHandle? {
            val builder = Builder()
                .setSession(sessionName)
                .setMtu(1500)
                .addAddress(ipv4Address, 32)
                .addRoute(ipv4Address, 32)
                .allowFamily(OsConstants.AF_INET)
                .allowFamily(OsConstants.AF_INET6)
                .allowBypass()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setMetered(false)
            }
            val pfd = builder.establish() ?: return null
            return ParcelTunHandle(pfd)
        }
    })

    @Volatile
    private var wasRevoked: Boolean = false

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                executor.execute {
                    wasRevoked = false
                    session.close()
                    WorkerRuntimeState.update {
                        it.copy(vpnActive = false, vpnVirtualIp = "", vpnSummary = "Off")
                    }
                    stopSelf()
                }
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val virtualIp = intent.getStringExtra(EXTRA_VIRTUAL_IP)
                    ?.trim()
                    .orEmpty()
                    .ifBlank { VirtualIpValidator.DEFAULT_VIRTUAL_IP }
                val dualTun = intent.getBooleanExtra(EXTRA_DUAL_TUN_BYPASS, true)
                wasRevoked = false
                executor.execute {
                    try {
                        val res = session.open(virtualIp, dualTun)
                        val ifaceInfo = findLocalInterfaceForIp(res.virtualIp)
                        val modeLabel = if (res.dualTunBypass) "Dual-TUN" else "Single-TUN"
                        val ifaceSuffix = if (ifaceInfo != null) " · $ifaceInfo" else ""
                        val summary = "${res.virtualIp}/32 active ($modeLabel$ifaceSuffix)"

                        WorkerRuntimeState.appendLog(
                            "Virtual IP VPN active: ${res.virtualIp}/32 ($modeLabel" +
                                (if (ifaceInfo != null) ", iface=$ifaceInfo" else "") +
                                ", normal internet untouched).",
                        )
                        WorkerRuntimeState.update {
                            it.copy(
                                vpnActive = true,
                                vpnVirtualIp = res.virtualIp,
                                vpnSummary = summary,
                            )
                        }
                        completePendingStart(Result.success(res))
                    } catch (err: Exception) {
                        session.close()
                        val msg = err.message ?: err.javaClass.simpleName
                        WorkerRuntimeState.appendLog("Virtual IP VPN failed: $msg")
                        WorkerRuntimeState.update {
                            it.copy(
                                vpnActive = false,
                                vpnVirtualIp = "",
                                vpnSummary = "VPN error: $msg",
                            )
                        }
                        completePendingStart(Result.failure(err))
                        stopSelf()
                    }
                }
                return START_NOT_STICKY
            }
            else -> {
                // System started VpnService directly (e.g. Always-on VPN is not supported).
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    override fun onRevoke() {
        wasRevoked = true
        session.close()
        WorkerRuntimeState.appendLog(
            "Virtual IP VPN was revoked by Android (another VPN started or user disconnected it). " +
                "Restart the Worker to re-enable.",
        )
        WorkerRuntimeState.update {
            it.copy(
                vpnActive = false,
                vpnVirtualIp = "",
                vpnSummary = "VPN revoked by Android — tap Restart",
            )
        }
        completePendingStart(
            Result.failure(IllegalStateException("Android VPN permission was revoked.")),
        )
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        session.close()
        if (activeInstance === this) {
            activeInstance = null
        }
        if (!wasRevoked) {
            WorkerRuntimeState.update { current ->
                if (current.vpnActive) {
                    current.copy(vpnActive = false, vpnVirtualIp = "", vpnSummary = "Off")
                } else {
                    current
                }
            }
        }
        completePendingStart(
            Result.failure(IllegalStateException("Virtual IP VPN service stopped before completing startup.")),
        )
        executor.shutdownNow()
        super.onDestroy()
    }

    private fun teardownImmediately() {
        wasRevoked = false
        session.close()
        WorkerRuntimeState.update {
            it.copy(vpnActive = false, vpnVirtualIp = "", vpnSummary = "Off")
        }
    }

    companion object {
        const val ACTION_START = "com.jvitor83.teslaworker.VPN_ACTION_START"
        const val ACTION_STOP = "com.jvitor83.teslaworker.VPN_ACTION_STOP"
        const val EXTRA_VIRTUAL_IP = "extra_virtual_ip"
        const val EXTRA_DUAL_TUN_BYPASS = "extra_dual_tun_bypass"

        @Volatile
        private var activeInstance: VirtualIpVpnService? = null

        private val startLock = Any()
        private var pendingStart: CompletableDeferred<Result<VirtualIpTunSession.OpenResult>>? = null

        private fun completePendingStart(result: Result<VirtualIpTunSession.OpenResult>) {
            val deferred = synchronized(startLock) {
                val d = pendingStart
                pendingStart = null
                d
            }
            deferred?.complete(result)
        }

        fun isRunning(): Boolean = activeInstance?.session?.isOpen() == true

        fun activeVirtualIp(): String = activeInstance?.session?.currentVirtualIp().orEmpty()

        /**
         * Starts [VirtualIpVpnService] and suspends until the TUN interface(s) are established
         * or an error occurs. Caller must already hold Android VPN consent
         * (`VpnService.prepare(context) == null`) and have a foreground service active.
         */
        internal suspend fun startAndAwait(
            context: Context,
            virtualIp: String,
            dualTunBypass: Boolean,
            timeoutMs: Long = 10_000L,
        ): VirtualIpTunSession.OpenResult {
            val validation = VirtualIpValidator.validate(virtualIp)
            require(validation.valid) { validation.error ?: "Invalid Virtual Public IP: $virtualIp" }

            val deferred = CompletableDeferred<Result<VirtualIpTunSession.OpenResult>>()
            synchronized(startLock) {
                pendingStart?.cancel()
                pendingStart = deferred
            }

            val intent = Intent(context, VirtualIpVpnService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_VIRTUAL_IP, validation.normalized)
                putExtra(EXTRA_DUAL_TUN_BYPASS, dualTunBypass)
            }
            context.startService(intent)

            val result = try {
                withTimeout(timeoutMs) { deferred.await() }
            } catch (err: Exception) {
                synchronized(startLock) {
                    if (pendingStart === deferred) pendingStart = null
                }
                stop(context)
                throw IllegalStateException("Timed out waiting for Virtual IP VPN to start.", err)
            }
            return result.getOrThrow()
        }

        fun stop(context: Context) {
            completePendingStart(Result.failure(IllegalStateException("Virtual IP VPN stopped.")))
            activeInstance?.teardownImmediately()
            runCatching {
                context.stopService(Intent(context, VirtualIpVpnService::class.java))
            }
        }

        /**
         * Diagnostic check across ALL local network interfaces (including DOWN interfaces, since
         * Android 14-16 Dual-TUN handoff may mark TUN #1 DOWN while keeping its `/32` address
         * active in the kernel `local` routing table).
         */
        fun findLocalInterfaceForIp(ipv4: String): String? {
            val ifaces = runCatching { NetworkInterface.getNetworkInterfaces() }.getOrNull() ?: return null
            while (ifaces.hasMoreElements()) {
                val nif = ifaces.nextElement()
                val addrs = runCatching { nif.inetAddresses }.getOrNull() ?: continue
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && addr.hostAddress == ipv4) {
                        val upLabel = if (runCatching { nif.isUp }.getOrDefault(false)) "up" else "down"
                        return "${nif.name} ($upLabel)"
                    }
                }
            }
            return null
        }
    }
}
