package com.jvitor83.teslaworker

import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Provedor DNS capaz de:
 *  1) Apontar o registro A do dominio para o IP local do Hotspot do Android.
 *  2) Publicar e remover o registro TXT de validacao ACME DNS-01 (_acme-challenge).
 */
interface DnsProviderClient {
    val providerName: String

    /** Valida credenciais e dominio na API do provedor. Retorna mensagem amigavel de sucesso. */
    fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String

    /** Atualiza o registro A de [domain] para [ipv4]. */
    fun updateARecord(domain: String, ipv4: String, log: (String) -> Unit)

    /** Publica o valor TXT [txtValue] para o desafio DNS-01 de [domain]. Retorna handle para limpeza. */
    fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String

    /** Remove o registro TXT publicado em [setAcmeTxt]. */
    fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit)
}

object DnsProviderFactory {
    fun create(config: WorkerConfig): DnsProviderClient = when (config.dnsProvider) {
        DnsProvider.DUCKDNS -> {
            require(config.dnsApiToken.isNotBlank()) {
                "Informe o Token do DuckDNS nas configuracoes."
            }
            DuckDnsClient(config.dnsApiToken.trim())
        }
        DnsProvider.CLOUDFLARE -> {
            require(config.dnsApiToken.isNotBlank()) {
                "Informe o Cloudflare API Token (Zone:DNS:Edit) nas configuracoes."
            }
            CloudflareDnsClient(
                apiToken = config.dnsApiToken.trim(),
                explicitZoneId = config.cloudflareZoneId.trim(),
            )
        }
        DnsProvider.MANUAL -> {
            throw IllegalStateException(
                "No modo Manual, atualize o DNS e importe fullchain.pem + privkey.pem manualmente."
            )
        }
    }
}

/**
 * Cliente DuckDNS (https://www.duckdns.org/spec.jsp).
 * - Aceita IPs privados RFC1918 (ex.: 192.168.43.1) no parametro `ip=`.
 * - Serve o registro `txt=` tambem em `_acme-challenge.<subdominio>.duckdns.org`.
 */
class DuckDnsClient(private val token: String) : DnsProviderClient {
    override val providerName: String = "DuckDNS"

    private fun extractSubdomain(domain: String): String {
        val clean = domain.trim().lowercase().trimEnd('.')
        require(clean.endsWith(".duckdns.org")) {
            "Dominio DuckDNS deve terminar com .duckdns.org (recebido: $domain)"
        }
        val sub = clean.removeSuffix(".duckdns.org")
        require(sub.isNotBlank() && !sub.contains(".")) {
            "Use um subdominio DuckDNS simples, ex.: meu-tesla.duckdns.org"
        }
        return sub
    }

    override fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String {
        val sub = extractSubdomain(domain)
        return if (!currentLocalIp.isNullOrBlank()) {
            updateARecord(domain, currentLocalIp, log)
            "DuckDNS OK! $domain apontado para $currentLocalIp."
        } else {
            val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=check&clear=true"
            val resp = httpGetText(url)
            if (!resp.trim().startsWith("OK")) {
                throw IOException("DuckDNS retornou '$resp'. Confira se o subdominio existe na sua conta e se o token esta correto.")
            }
            log("DuckDNS: credenciais validadas para $domain (OK)")
            "DuckDNS OK! Dominio $domain e token validados."
        }
    }

    override fun updateARecord(domain: String, ipv4: String, log: (String) -> Unit) {
        val sub = extractSubdomain(domain)
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&ip=${enc(ipv4)}"
        val resp = httpGetText(url)
        if (!resp.trim().startsWith("OK")) {
            throw IOException("DuckDNS rejeitou atualizacao de IP (resposta: '$resp'). Verifique dominio e token.")
        }
        log("DuckDNS: $domain -> $ipv4 (OK)")
    }

    override fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String {
        val sub = extractSubdomain(domain)
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=${enc(txtValue)}"
        val resp = httpGetText(url)
        if (!resp.trim().startsWith("OK")) {
            throw IOException("DuckDNS rejeitou registro TXT ACME (resposta: '$resp').")
        }
        log("DuckDNS: TXT ACME publicado para $domain")
        return sub
    }

    override fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit) {
        val sub = handle.ifBlank { extractSubdomain(domain) }
        val url = "https://www.duckdns.org/update?domains=${enc(sub)}&token=${enc(token)}&txt=cleared&clear=true"
        runCatching {
            httpGetText(url)
            log("DuckDNS: registro TXT ACME limpo.")
        }.onFailure {
            log("Aviso: falha ao limpar TXT no DuckDNS: ${it.message}")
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
                throw IOException("HTTP $code ao chamar DuckDNS: $body")
            }
            return body
        } finally {
            conn.disconnect()
        }
    }
}

/**
 * Cliente Cloudflare DNS v4 API.
 * Requer um API Token com permissao Zone:DNS:Edit (e Zone:Zone:Read se Zone ID nao for informado).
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
            throw IllegalArgumentException("Dominio invalido para Cloudflare: $domain")
        }
        // Tenta do dominio completo ate a raiz (ex.: cell.sub.example.com -> sub.example.com -> example.com)
        for (i in 0..(labels.size - 2)) {
            val candidate = labels.subList(i, labels.size).joinToString(".")
            val json = cfRequest("GET", "/zones?name=${URLEncoder.encode(candidate, "UTF-8")}&status=active")
            val result = json.optJSONArray("result")
            if (result != null && result.length() > 0) {
                val id = result.getJSONObject(0).getString("id")
                cachedZoneId = id
                log("Cloudflare: zona '$candidate' encontrada ($id)")
                return id
            }
        }
        throw IOException(
            "Nao foi possivel localizar a zona Cloudflare para '$domain'. " +
                "Verifique se o API Token tem permissao Zone:Zone:Read ou informe o Zone ID manualmente."
        )
    }

    override fun testConnection(domain: String, currentLocalIp: String?, log: (String) -> Unit): String {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        require(cleanDomain.contains(".")) { "Informe um dominio completo, ex.: cell.seudominio.com" }
        val zoneId = resolveZoneId(cleanDomain, log)
        cfRequest("GET", "/zones/$zoneId/dns_records?per_page=1")
        if (!currentLocalIp.isNullOrBlank()) {
            updateARecord(cleanDomain, currentLocalIp, log)
            return "Cloudflare OK! Zona conectada e $cleanDomain -> $currentLocalIp."
        }
        log("Cloudflare: token e zona ($zoneId) validados com sucesso.")
        return "Cloudflare OK! Token e zona validados para $cleanDomain."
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
            .put("proxied", false) // Obrigatorio: IP privado nao passa pela nuvem laranja

        if (existing != null && existing.length() > 0) {
            val rec = existing.getJSONObject(0)
            val recId = rec.getString("id")
            val currentIp = rec.optString("content")
            val currentProxied = rec.optBoolean("proxied", false)
            if (currentIp == ipv4 && !currentProxied) {
                log("Cloudflare: $cleanDomain ja aponta para $ipv4")
                return
            }
            cfRequest("PUT", "/zones/$zoneId/dns_records/$recId", payload.toString())
            log("Cloudflare: registro A atualizado ($cleanDomain -> $ipv4)")
        } else {
            cfRequest("POST", "/zones/$zoneId/dns_records", payload.toString())
            log("Cloudflare: registro A criado ($cleanDomain -> $ipv4)")
        }
    }

    override fun setAcmeTxt(domain: String, txtValue: String, log: (String) -> Unit): String {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        val recordName = "_acme-challenge.$cleanDomain"
        val zoneId = resolveZoneId(cleanDomain, log)

        // Remove eventuais TXT antigos presos de tentativas anteriores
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
        log("Cloudflare: TXT ACME criado em $recordName")
        return "$zoneId:$recordId"
    }

    override fun clearAcmeTxt(domain: String, handle: String, log: (String) -> Unit) {
        val parts = handle.split(":", limit = 2)
        if (parts.size != 2) return
        runCatching {
            cfRequest("DELETE", "/zones/${parts[0]}/dns_records/${parts[1]}")
            log("Cloudflare: registro TXT ACME removido.")
        }.onFailure {
            log("Aviso: falha ao remover TXT na Cloudflare: ${it.message}")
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
