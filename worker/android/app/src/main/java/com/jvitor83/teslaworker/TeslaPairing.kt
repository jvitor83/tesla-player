package com.jvitor83.teslaworker

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Pareamento por QR Code com o web app do Tesla ("configurar pelo celular").
 *
 * O player mostra um QR com `.../tesla-player/pair/#v=1&t=<topico>&k=<chave>&r=https://ppng.io`;
 * a pagina do celular repassa a sessao para este app via `teslaworker://pair?...`.
 * O app cifra `{worker, token}` com AES-256-GCM (AAD = topico) e envia pelo relay Piping Server
 * (https://ppng.io por padrao, zero armazenamento). O relay so repassa texto cifrado em memoria.
 *
 * Formato identico ao do web app (src/services/workerPairing.ts):
 *   corpo = "tpw1.<iv base64url>.<ciphertext+tag base64url>"
 */
data class PairingRequest(
    val topic: String,
    val key: ByteArray,
    val relay: String,
    val receivedAtMs: Long = System.currentTimeMillis(),
) {
    fun isExpired(nowMs: Long = System.currentTimeMillis()): Boolean =
        nowMs - receivedAtMs > TeslaPairing.SESSION_TTL_MS

    override fun equals(other: Any?): Boolean =
        other is PairingRequest && other.topic == topic && other.key.contentEquals(key) && other.relay == relay

    override fun hashCode(): Int = topic.hashCode()

    /** Nunca imprime a chave. */
    override fun toString(): String = "PairingRequest(topic=${topic.take(6)}…, relay=$relay)"
}

object TeslaPairing {
    const val PROTOCOL_VERSION = 1
    const val DEFAULT_RELAY = "https://ppng.io"
    const val MESSAGE_PREFIX = "tpw1"
    const val SESSION_TTL_MS = 30L * 60L * 1000L

    private val TOPIC_REGEX = Regex("^[A-Za-z0-9_-]{16,64}$")
    private val random = SecureRandom()

    /**
     * Interpreta o link recebido pelo app. Aceita:
     *  - teslaworker://pair?v=1&t=...&k=...[&r=...]
     *  - https://<host>/.../pair/#v=1&t=...&k=...  (App Link / colado manualmente)
     *  - https://<host>/.../pair/?v=1&t=...&k=...
     */
    fun parse(raw: String?): PairingRequest? {
        val link = raw?.trim().orEmpty()
        if (link.isEmpty() || link.length > 2048) return null

        val isCustomScheme = link.startsWith("teslaworker://", ignoreCase = true)
        val isHttps = link.startsWith("https://", ignoreCase = true)
        if (!isCustomScheme && !isHttps) return null
        if (isCustomScheme && !link.substring("teslaworker://".length).startsWith("pair", ignoreCase = true)) {
            return null
        }

        val fragment = link.substringAfter('#', "")
        val query = link.substringBefore('#').substringAfter('?', "")
        val params = parseQuery(fragment).ifEmpty { parseQuery(query) }
        if (params.isEmpty()) return null

        val version = params["v"]?.toIntOrNull() ?: 1
        if (version != PROTOCOL_VERSION) return null
        val topic = params["t"].orEmpty().trim()
        if (!TOPIC_REGEX.matches(topic)) return null
        val key = runCatching { base64UrlDecode(params["k"].orEmpty().trim()) }.getOrNull() ?: return null
        if (key.size != 32) return null

        return PairingRequest(topic = topic, key = key, relay = normalizeRelay(params["r"]))
    }

    fun normalizeRelay(raw: String?): String {
        val value = raw?.trim()?.trimEnd('/').orEmpty()
        if (value.isEmpty()) return DEFAULT_RELAY
        return runCatching {
            val url = URL(value)
            if (!url.protocol.equals("https", ignoreCase = true) || url.host.isNullOrBlank()) {
                DEFAULT_RELAY
            } else {
                val port = if (url.port == -1) "" else ":${url.port}"
                "https://${url.host}$port${url.path.trimEnd('/')}"
            }
        }.getOrDefault(DEFAULT_RELAY)
    }

    /** Cifra o payload no formato tpw1 (AES-256-GCM, tag 128 bits, AAD = topico). */
    fun encrypt(
        request: PairingRequest,
        workerUrl: String,
        token: String,
        source: String = "android-app",
        nowMs: Long = System.currentTimeMillis(),
        iv: ByteArray = ByteArray(12).also { random.nextBytes(it) },
    ): String {
        require(iv.size == 12) { "IV deve ter 12 bytes" }
        val payload = JSONObject()
            .put("v", PROTOCOL_VERSION)
            .put("worker", workerUrl.trim().trimEnd('/'))
            .put("token", token.trim())
            .put("source", source)
            .put("ts", nowMs)
            .toString()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(request.key, "AES"), GCMParameterSpec(128, iv))
        cipher.updateAAD(request.topic.toByteArray(Charsets.UTF_8))
        val ciphertext = cipher.doFinal(payload.toByteArray(Charsets.UTF_8))
        return "$MESSAGE_PREFIX.${base64UrlEncode(iv)}.${base64UrlEncode(ciphertext)}"
    }

    /** Usado nos testes (e para depuracao): decifra uma mensagem tpw1. */
    fun decrypt(request: PairingRequest, message: String): JSONObject? {
        val parts = message.trim().split('.')
        if (parts.size != 3 || parts[0] != MESSAGE_PREFIX) return null
        return runCatching {
            val iv = base64UrlDecode(parts[1])
            val ct = base64UrlDecode(parts[2])
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(request.key, "AES"), GCMParameterSpec(128, iv))
            cipher.updateAAD(request.topic.toByteArray(Charsets.UTF_8))
            JSONObject(String(cipher.doFinal(ct), Charsets.UTF_8))
        }.getOrNull()
    }

    /** Envia pelo relay Piping Server (bloqueante: chame em Dispatchers.IO). */
    fun send(request: PairingRequest, workerUrl: String, token: String) {
        val body = encrypt(request, workerUrl, token).toByteArray(Charsets.UTF_8)
        val target = "${request.relay}/${URLEncoder.encode(request.topic, "UTF-8")}"
        val conn = (URL(target).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 25_000
            setRequestProperty("Content-Type", "text/plain; charset=utf-8")
            setFixedLengthStreamingMode(body.size)
        }
        try {
            conn.outputStream.use { it.write(body) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val err = conn.errorStream?.bufferedReader()?.use { it.readText() }.orEmpty().take(200)
                throw IllegalStateException("Relay HTTP $code ${err.trim()}")
            }
            // Aguarda a resposta completa do Piping Server confirmando que o player recebeu.
            conn.inputStream?.bufferedReader()?.use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    fun base64UrlEncode(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    fun base64UrlDecode(value: String): ByteArray = Base64.getUrlDecoder().decode(value)

    private fun parseQuery(raw: String): Map<String, String> {
        if (raw.isBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (pair in raw.split('&')) {
            if (pair.isBlank()) continue
            val name = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
            val value = URLDecoder.decode(pair.substringAfter('=', ""), "UTF-8")
            if (name.isNotEmpty() && !out.containsKey(name)) out[name] = value
        }
        return out
    }
}

/** Estado em memoria do pareamento (sobrevive a recriacao da Activity). */
object PairingStore {
    @Volatile
    var pending: PairingRequest? = null

    private val consumedTopics = java.util.Collections.synchronizedSet(LinkedHashSet<String>())

    fun markConsumed(topic: String) {
        consumedTopics.add(topic)
    }

    fun isConsumed(topic: String): Boolean = consumedTopics.contains(topic)
}
