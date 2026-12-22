package com.jvitor83.teslaworker

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * DNS provider capable of:
 *  1) Pointing the domain's A record to the Android Hotspot local IP.
 *  2) Publishing and clearing the ACME DNS-01 TXT record (_acme-challenge).
 */
interface DnsProviderClient {
    val providerName: String

    /** Validates credentials and domain via the provider API. Returns a friendly status message. */
    fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String

    /** Updates the A record of [domain] to [ipv4]. */
    fun updateARecord(domain: String, ipv4: String, log: (String) -> Unit)

    /** Publishes TXT [txtValue] for the DNS-01 challenge of [domain]. Returns a cleanup handle. */
    fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String

    /** Removes the TXT record created by [setAcmeTxt]. */
    fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit)
}

object DnsProviderFactory {
    fun create(config: WorkerConfig): DnsProviderClient = when (config.dnsProvider) {
        DnsProvider.CF_QUICK, DnsProvider.CF_NAMED -> {
            throw IllegalStateException(
                "Cloudflare Tunnel handles public DNS and HTTPS automatically — DNS A-record sync is not used."
            )
        }
        DnsProvider.DUCKDNS -> {
            require(config.dnsApiToken.isNotBlank()) {
                "Enter your DuckDNS Token in settings."
            }
            DuckDnsClient(config.dnsApiToken.trim())
        }
        DnsProvider.CLOUDFLARE -> {
            require(config.dnsApiToken.isNotBlank()) {
                "Enter your Cloudflare API Token (Zone:DNS:Edit) in settings."
            }
            CloudflareDnsClient(
                apiToken = config.dnsApiToken.trim(),
                explicitZoneId = config.cloudflareZoneId.trim(),
            )
        }
        DnsProvider.MANUAL -> {
            throw IllegalStateException(
                "In Manual mode, update DNS and import fullchain.pem + privkey.pem manually."
            )
        }
    }
}

/**
 * DuckDNS client (https://www.duckdns.org/spec.jsp).
 * - Accepts private RFC1918 IPs (e.g. 192.168.43.1) in the `ip=` parameter.
 * - Serves `txt=` records under `_acme-challenge.<subdomain>.duckdns.org`.
 */
class DuckDnsClient(private val token: String) : DnsProviderClient {
    override val providerName: String = "DuckDNS"

    private fun extractSubdomain(domain: String): String {
        val clean = domain.trim().lowercase().trimEnd('.')
        require(clean.endsWith(".duckdns.org")) {
            "DuckDNS domain must end with .duckdns.org (got: $domain)"
        }
        val sub = clean.removeSuffix(".duckdns.org")
        require(sub.isNotBlank() && !sub.contains(".")) {
            "Use a simple DuckDNS subdomain, e.g. my-tesla.duckdns.org"
        }
        return sub
    }

    override fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String {
        val sub = extractSubdomain(domain)
        return if (!currentLocalIp.isNullOrBlank()) {
            updateARecord(domain, currentLocalIp, log)
            "DuckDNS OK! $domain pointed to $currentLocalIp."
        } else {
            val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=check&clear=true"
            val resp = httpGetText(url)
            if (!resp.trim().startsWith("OK")) {
                throw IOException("DuckDNS returned '$resp'. Check that the subdomain exists in your account and your token is correct.")
            }
            log("DuckDNS: credentials verified for $domain (OK)")
            "DuckDNS OK! Domain $domain and token verified."
        }
    }

    override fun updateARecord(domain: String, ipv4: String, log: (String) -> Unit) {
        val sub = extractSubdomain(domain)
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&ip=${enc(ipv4)}"
        val resp = httpGetText(url)
        if (!resp.trim().startsWith("OK")) {
            throw IOException("DuckDNS rejected IP update (response: '$resp'). Check domain and token.")
        }
        log("DuckDNS: $domain -> $ipv4 (OK)")
    }

    override fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String {
        val sub = extractSubdomain(domain)
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=${enc(txtValue)}"
        val resp = httpGetText(url)
        if (!resp.trim().startsWith("OK")) {
            throw IOException("DuckDNS rejected ACME TXT record (response: '$resp').")
        }
        log("DuckDNS: ACME TXT published for $domain")
        return sub
    }

    override fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit) {
        val sub = handle.ifBlank { extractSubdomain(domain) }
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=cleared&clear=true"
        runCatching {
            httpGetText(url)
            log("DuckDNS: ACME TXT record cleared.")
        }.onFailure {
            log("Warning: failed to clear DuckDNS TXT record: ${it.message}")
        }
    }

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun httpGetText(urlStr: String): String {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("User-Agent", "tesla-player-worker-android/1.0")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                throw IOException("HTTP $code calling DuckDNS: $body")
            }
            return body
        } finally {
            conn.disconnect()
        }
    }
}

/**
 * Cloudflare DNS v4 API client.
 * Requires an API Token with Zone:DNS:Edit (and Zone:Zone:Read if Zone ID is left blank).
 */
class CloudflareDnsClient(
    private val apiToken: String,
    private val explicitZoneId: String = "",
) : DnsProviderClient {
    override val providerName: String = "Cloudflare"

    @Volatile
    private var cachedZoneId: String? = explicitZoneId.ifBlank { null }

    private fun resolveZoneId(domain: String, log: (String) -> Unit): String {
        cachedZoneId?.let { return it }
        val labels = domain.trim().lowercase().trimEnd('.').split(".")
        if (labels.size < 2) {
            throw IllegalArgumentException("Invalid Cloudflare domain: $domain")
        }
        // Walk from full domain up to root (e.g. cell.sub.example.com -> sub.example.com -> example.com)
        for (i in 0..(labels.size - 2)) {
            val candidate = labels.subList(i, labels.size).joinToString(".")
            val json = cfRequest("GET", "/zones?name=${URLEncoder.encode(candidate, "UTF-8")}&status=active")
            val result = json.optJSONArray("result")
            if (result != null && result.length() > 0) {
                val id = result.getJSONObject(0).getString("id")
                cachedZoneId = id
                log("Cloudflare: found zone '$candidate' ($id)")
                return id
            }
        }
        throw IOException(
            "Could not find Cloudflare zone for '$domain'. " +
                "Verify that the API Token has Zone:Zone:Read permission or enter Zone ID manually."
        )
    }

    override fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        require(cleanDomain.contains(".")) { "Enter a full domain, e.g. phone.yourdomain.com" }
        val zoneId = resolveZoneId(cleanDomain, log)
        cfRequest("GET", "/zones/$zoneId/dns_records?per_page=1")
        if (!currentLocalIp.isNullOrBlank()) {
            updateARecord(cleanDomain, currentLocalIp, log)
            return "Cloudflare OK! Zone connected and $cleanDomain -> $currentLocalIp."
        }
        log("Cloudflare: token and zone ($zoneId) verified.")
        return "Cloudflare OK! Token and zone verified for $cleanDomain."
    }

    override fun updateARecord(domain: String, ipv4: String, log: (String) -> Unit) {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        val zoneId = resolveZoneId(cleanDomain, log)
        val existing = cfRequest(
            "GET",
            "/zones/$zoneId/dns_records?type=A&name=${URLEncoder.encode(cleanDomain, "UTF-8")}",
        ).optJSONArray("result")

        val payload = JSONObject()
            .put("type", "A")
            .put("name", cleanDomain)
            .put("content", ipv4)
            .put("ttl", 60)
            .put("proxied", false) // Required: private IP cannot be proxied through Cloudflare

        if (existing != null && existing.length() > 0) {
            val rec = existing.getJSONObject(0)
            val recId = rec.getString("id")
            val currentIp = rec.optString("content")
            val currentProxied = rec.optBoolean("proxied", false)
            if (currentIp == ipv4 && !currentProxied) {
                log("Cloudflare: $cleanDomain already points to $ipv4")
                return
            }
            cfRequest("PUT", "/zones/$zoneId/dns_records/$recId", payload.toString())
            log("Cloudflare: A record updated ($cleanDomain -> $ipv4)")
        } else {
            cfRequest("POST", "/zones/$zoneId/dns_records", payload.toString())
            log("Cloudflare: A record created ($cleanDomain -> $ipv4)")
        }
    }

    override fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        val recordName = "_acme-challenge.$cleanDomain"
        val zoneId = resolveZoneId(cleanDomain, log)

        // Remove any stale TXT records left over from previous attempts
        val existing = cfRequest(
            "GET",
            "/zones/$zoneId/dns_records?type=TXT&name=${URLEncoder.encode(recordName, "UTF-8")}",
        ).optJSONArray("result")
        if (existing != null) {
            for (i in 0 until existing.length()) {
                val oldId = existing.getJSONObject(i).getString("id")
                runCatching { cfRequest("DELETE", "/zones/$zoneId/dns_records/$oldId") }
            }
        }

        val payload = JSONObject()
            .put("type", "TXT")
            .put("name", recordName)
            .put("content", "\"$txtValue\"")
            .put("ttl", 60)
        val created = cfRequest("POST", "/zones/$zoneId/dns_records", payload.toString())
        val recordId = created.getJSONObject("result").getString("id")
        log("Cloudflare: ACME TXT created at $recordName")
        return "$zoneId:$recordId"
    }

    override fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit) {
        val parts = handle.split(":", limit = 2)
        if (parts.size != 2) return
        runCatching {
            cfRequest("DELETE", "/zones/${parts[0]}/dns_records/${parts[1]}")
            log("Cloudflare: ACME TXT record removed.")
        }.onFailure {
            log("Warning: failed to remove Cloudflare TXT record: ${it.message}")
        }
    }

    private fun cfRequest(method: String, path: String, body: String? = null): JSONObject {
        val conn = (URL("https://api.cloudflare.com/client/v4$path").openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Authorization", "Bearer $apiToken")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("User-Agent", "tesla-player-worker-android/1.0")
            if (body != null) {
                doOutput = true
                outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
            }
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = runCatching { JSONObject(text) }.getOrNull()
            if (code !in 200..299 || json?.optBoolean("success", false) != true) {
                val errors = json?.optJSONArray("errors")?.toString() ?: text
                throw IOException("Cloudflare API HTTP $code: $errors")
            }
            return json
        } finally {
            conn.disconnect()
        }
    }
}
