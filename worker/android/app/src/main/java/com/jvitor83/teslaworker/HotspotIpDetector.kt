package com.jvitor83.teslaworker

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import java.net.Inet4Address
import java.net.NetworkInterface

data class DetectedInterface(
    val name: String,
    val ipv4: String,
    val priority: Int,
    val likelyHotspot: Boolean,
)

data class HotspotDetectionResult(
    val selected: DetectedInterface?,
    val candidates: List<DetectedInterface>,
) {
    fun summary(): String =
        if (candidates.isEmpty()) "Nenhuma interface local IPv4 ativa"
        else candidates.joinToString(" · ") { "${it.name}=${it.ipv4}" }
}

/**
 * Detecta o endereco IPv4 privado da interface do Hotspot Wi-Fi (SoftAP) do Android,
 * ignorando interfaces de dados moveis (rmnet/ccmni/pdp) e VPNs (tun/wg/tailscale).
 */
object HotspotIpDetector {

    private val IGNORED_PREFIXES = listOf(
        "lo",
        "rmnet",
        "v4-rmnet",
        "ccmni",
        "pdp",
        "wwan",
        "epdg",
        "tun",
        "tap",
        "ppp",
        "wg",
        "tailscale",
        "dummy",
        "sit",
        "ip6tnl",
        "clat",
    )

    // Nomes tipicos da interface de Hotspot Wi-Fi (SoftAP) entre Pixel, Samsung, Xiaomi, OnePlus, Motorola
    private val HOTSPOT_PREFIXES = listOf(
        "ap0",
        "ap1",
        "ap_br",
        "swlan",
        "softap",
        "wlan1",
        "wlan2",
        "tether",
        "bridge",
    )

    private val USB_TETHER_PREFIXES = listOf("rndis", "usb", "ncm", "eth")

    fun detect(context: Context): HotspotDetectionResult {
        val hasWifiClient = isWifiClientConnected(context)
        val raw = collectLocalIpv4Interfaces()
        return rankCandidates(raw, hasWifiClient)
    }

    internal fun rankCandidates(
        interfaces: List<Pair<String, String>>,
        wifiClientConnected: Boolean,
    ): HotspotDetectionResult {
        val scored = interfaces.mapNotNull { (rawName, ip) ->
            val name = rawName.lowercase()
            if (IGNORED_PREFIXES.any { name.startsWith(it) }) return@mapNotNull null
            if (!isPrivateIpv4(ip)) return@mapNotNull null

            val (priority, likelyHotspot) = when {
                HOTSPOT_PREFIXES.any { name.startsWith(it) } -> 100 to true
                // Em muitos aparelhos Android, quando o Wi-Fi cliente esta desligado e o Hotspot esta ligado,
                // o proprio wlan0 vira o AP (frequentemente 192.168.43.1 ou 192.168.x.1).
                name == "wlan0" && !wifiClientConnected -> 90 to true
                USB_TETHER_PREFIXES.any { name.startsWith(it) } -> 75 to true
                // Fallback util para testar no Wi-Fi domestico (garagem) com o carro na mesma rede
                name.startsWith("wlan") -> 50 to false
                else -> 30 to false
            }

            // Pequeno bonus se terminar em .1 (padrao de gateway do SoftAP)
            val gatewayBonus = if (ip.endsWith(".1")) 5 else 0
            DetectedInterface(
                name = rawName,
                ipv4 = ip,
                priority = priority + gatewayBonus,
                likelyHotspot = likelyHotspot,
            )
        }.sortedByDescending { it.priority }

        return HotspotDetectionResult(
            selected = scored.firstOrNull(),
            candidates = scored,
        )
    }

    private fun collectLocalIpv4Interfaces(): List<Pair<String, String>> {
        val result = mutableListOf<Pair<String, String>>()
        val ifaces = runCatching { NetworkInterface.getNetworkInterfaces() }.getOrNull() ?: return result
        while (ifaces.hasMoreElements()) {
            val nif = ifaces.nextElement()
            val isUp = runCatching { nif.isUp && !nif.isLoopback }.getOrDefault(false)
            if (!isUp) continue
            val addrs = nif.inetAddresses
            while (addrs.hasMoreElements()) {
                val addr = addrs.nextElement()
                if (addr is Inet4Address && !addr.isLoopbackAddress && !addr.isLinkLocalAddress) {
                    val hostAddr = addr.hostAddress ?: continue
                    result.add(nif.name to hostAddr)
                }
            }
        }
        return result
    }

    private fun isWifiClientConnected(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return false
        return runCatching {
            cm.allNetworks.any { net ->
                val caps = cm.getNetworkCapabilities(net)
                caps != null &&
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) &&
                    caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            }
        }.getOrDefault(false)
    }

    internal fun isPrivateIpv4(ip: String): Boolean {
        val parts = ip.split(".")
        if (parts.size != 4) return false
        val octets = parts.map { it.toIntOrNull() ?: return false }
        if (octets.any { it !in 0..255 }) return false
        return when {
            octets[0] == 10 -> true
            octets[0] == 172 && octets[1] in 16..31 -> true
            octets[0] == 192 && octets[1] == 168 -> true
            else -> false
        }
    }
}
