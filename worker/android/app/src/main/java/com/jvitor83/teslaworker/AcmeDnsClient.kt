package com.jvitor83.teslaworker

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.math.BigInteger
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64

/**
 * Utilitarios criptograficos puros (java.security nativo, zero BouncyCastle)
 * para ACME v2 (RFC 8555) com chaves EC P-256 (ES256) e CSR PKCS#10 com SAN.
 */
object AcmeCrypto {
    private val b64Url = Base64.getUrlEncoder().withoutPadding()
    private val b64Mime = Base64.getMimeEncoder(64, "\n".toByteArray(Charsets.US_ASCII))

    fun generateEcP256KeyPair(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"))
        return kpg.generateKeyPair()
    }

    fun savePrivateKeyPem(privateKey: PrivateKey, file: File) {
        val b64 = b64Mime.encodeToString(privateKey.encoded)
        val pem = "-----BEGIN PRIVATE KEY-----\n$b64\n-----END PRIVATE KEY-----\n"
        atomicWriteText(file, pem)
        file.setReadable(false, false)
        file.setReadable(true, true)
        file.setWritable(false, false)
        file.setWritable(true, true)
    }

    fun loadOrCreateAccountKeyPair(file: File): KeyPair {
        // Para manter tambem a chave publica (x, y) sem derivacao manual em curva,
        // salvamos private + public juntos no arquivo de conta ACME (formato PEM multi-bloco).
        if (file.isFile && file.length() > 0) {
            val text = file.readText(Charsets.UTF_8)
            val privDer = extractPemBlock(text, "PRIVATE KEY")
            val pubDer = extractPemBlock(text, "PUBLIC KEY")
            if (privDer != null && pubDer != null) {
                val kf = KeyFactory.getInstance("EC")
                val priv = kf.generatePrivate(PKCS8EncodedKeySpec(privDer))
                val pub = kf.generatePublic(java.security.spec.X509EncodedKeySpec(pubDer))
                return KeyPair(pub, priv)
            }
        }
        val kp = generateEcP256KeyPair()
        val privB64 = b64Mime.encodeToString(kp.private.encoded)
        val pubB64 = b64Mime.encodeToString(kp.public.encoded)
        val pem = buildString {
            append("-----BEGIN PRIVATE KEY-----\n").append(privB64).append("\n-----END PRIVATE KEY-----\n")
            append("-----BEGIN PUBLIC KEY-----\n").append(pubB64).append("\n-----END PUBLIC KEY-----\n")
        }
        atomicWriteText(file, pem)
        file.setReadable(false, false)
        file.setReadable(true, true)
        return kp
    }

    fun atomicWriteText(target: File, content: String) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content, Charsets.UTF_8)
        if (!tmp.renameTo(target)) {
            target.writeText(content, Charsets.UTF_8)
            tmp.delete()
        }
    }

    private fun extractPemBlock(pem: String, label: String): ByteArray? {
        val startMarker = "-----BEGIN $label-----"
        val endMarker = "-----END $label-----"
        val start = pem.indexOf(startMarker)
        val end = pem.indexOf(endMarker)
        if (start < 0 || end <= start) return null
        val body = pem.substring(start + startMarker.length, end).replace(Regex("\\s+"), "")
        return Base64.getDecoder().decode(body)
    }

    fun base64Url(bytes: ByteArray): String = b64Url.encodeToString(bytes)

    fun sha256(bytes: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(bytes)

    fun toFixedUnsignedBytes(value: BigInteger, length: Int): ByteArray {
        val raw = value.toByteArray()
        return when {
            raw.size == length -> raw
            raw.size == length + 1 && raw[0] == 0.toByte() -> raw.copyOfRange(1, raw.size)
            raw.size < length -> ByteArray(length - raw.size) + raw
            else -> throw IllegalArgumentException("BigInteger exceeds $length bytes (size=${raw.size})")
        }
    }

    fun ecPublicKeyToJwk(publicKey: PublicKey): JSONObject {
        val ecPub = publicKey as ECPublicKey
        val x = base64Url(toFixedUnsignedBytes(ecPub.w.affineX, 32))
        val y = base64Url(toFixedUnsignedBytes(ecPub.w.affineY, 32))
        return JSONObject()
            .put("crv", "P-256")
            .put("kty", "EC")
            .put("x", x)
            .put("y", y)
    }

    /** RFC 7638 JWK Thumbprint (lexicographical key order, no whitespace). */
    fun jwkThumbprint(publicKey: PublicKey): String {
        val ecPub = publicKey as ECPublicKey
        val x = base64Url(toFixedUnsignedBytes(ecPub.w.affineX, 32))
        val y = base64Url(toFixedUnsignedBytes(ecPub.w.affineY, 32))
        val canonical = """{"crv":"P-256","kty":"EC","x":"$x","y":"$y"}"""
        return base64Url(sha256(canonical.toByteArray(Charsets.UTF_8)))
    }

    /** TXT value for ACME DNS-01 challenge: base64url(SHA-256(token + "." + thumbprint)). */
    fun dns01TxtValue(token: String, accountPublicKey: PublicKey): String {
        val keyAuth = "$token.${jwkThumbprint(accountPublicKey)}"
        return base64Url(sha256(keyAuth.toByteArray(Charsets.US_ASCII)))
    }

    /** Converts ASN.1 DER ECDSA signature (SEQUENCE { INTEGER r, INTEGER s }) to raw 64-byte P1363 (ES256). */
    fun derSignatureToP1363(der: ByteArray, coordSize: Int = 32): ByteArray {
        require(der.size >= 8 && der[0] == 0x30.toByte()) { "Invalid DER ECDSA signature" }
        var offset = 1
        // SEQUENCE length (short or long form)
        val seqLenByte = der[offset++].toInt() and 0xFF
        if ((seqLenByte and 0x80) != 0) {
            offset += (seqLenByte and 0x7F)
        }
        require(der[offset++] == 0x02.toByte()) { "Expected INTEGER r in DER signature" }
        val rLen = der[offset++].toInt() and 0xFF
        val rBytes = der.copyOfRange(offset, offset + rLen)
        offset += rLen

        require(der[offset++] == 0x02.toByte()) { "Expected INTEGER s in DER signature" }
        val sLen = der[offset++].toInt() and 0xFF
        val sBytes = der.copyOfRange(offset, offset + sLen)

        val rFixed = toFixedUnsignedBytes(BigInteger(1, rBytes), coordSize)
        val sFixed = toFixedUnsignedBytes(BigInteger(1, sBytes), coordSize)
        return rFixed + sFixed
    }

    /** Assina requisicao ACME no formato Flattened JWS JSON Serialization (ES256). */
    fun signJws(
        accountKeyPair: KeyPair,
        url: String,
        nonce: String,
        payloadJson: String?,
        kid: String? = null,
    ): String {
        val protectedObj = JSONObject()
            .put("alg", "ES256")
            .put("nonce", nonce)
            .put("url", url)
        if (kid != null) {
            protectedObj.put("kid", kid)
        } else {
            protectedObj.put("jwk", ecPublicKeyToJwk(accountKeyPair.public))
        }

        val protectedB64 = base64Url(protectedObj.toString().toByteArray(Charsets.UTF_8))
        val payloadB64 = if (payloadJson == null) "" else base64Url(payloadJson.toByteArray(Charsets.UTF_8))
        val signingInput = "$protectedB64.$payloadB64".toByteArray(Charsets.US_ASCII)

        val sig = Signature.getInstance("SHA256withECDSA").apply {
            initSign(accountKeyPair.private)
            update(signingInput)
        }
        val rawSig = derSignatureToP1363(sig.sign(), coordSize = 32)
        val sigB64 = base64Url(rawSig)

        return JSONObject()
            .put("protected", protectedB64)
            .put("payload", payloadB64)
            .put("signature", sigB64)
            .toString()
    }

    /**
     * Monta um CSR PKCS#10 (RFC 2986) em ASN.1 DER com CN=domain e extensao SAN (DNS:domain),
     * assinado com ecdsa-with-SHA256 (OID 1.2.840.10045.4.3.2).
     */
    fun buildCsrDer(domain: String, keyPair: KeyPair): ByteArray {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        val domainAscii = cleanDomain.toByteArray(Charsets.US_ASCII)

        val version = derTlv(0x02, byteArrayOf(0x00)) // INTEGER 0

        // Subject: SEQUENCE { SET { SEQUENCE { OID(2.5.4.3 CN), UTF8String(domain) } } }
        val cnAttr = derSequence(
            derOid(intArrayOf(2, 5, 4, 3)),
            derTlv(0x0C, cleanDomain.toByteArray(Charsets.UTF_8)),
        )
        val subject = derSequence(derTlv(0x31, cnAttr))

        // SubjectPublicKeyInfo ja vem pronto em X.509 DER da JCA
        val subjectPkInfo = keyPair.public.encoded

        // SAN Extension: OID(2.5.29.17) + OCTET STRING { SEQUENCE { [2] IMPLICIT IA5String(domain) } }
        val generalNames = derSequence(derTlv(0x82, domainAscii))
        val sanExtension = derSequence(
            derOid(intArrayOf(2, 5, 29, 17)),
            derTlv(0x04, generalNames),
        )
        val extensionsSeq = derSequence(sanExtension)
        val extReqAttr = derSequence(
            derOid(intArrayOf(1, 2, 840, 113549, 1, 9, 14)), // extensionRequest
            derTlv(0x31, extensionsSeq),
        )
        // attributes [0] IMPLICIT Attributes
        val attributes = derTlv(0xA0, extReqAttr)

        val certReqInfo = derSequence(version, subject, subjectPkInfo, attributes)

        val sigAlg = derSequence(derOid(intArrayOf(1, 2, 840, 10045, 4, 3, 2))) // ecdsa-with-SHA256
        val signer = Signature.getInstance("SHA256withECDSA").apply {
            initSign(keyPair.private)
            update(certReqInfo)
        }
        val derSig = signer.sign()
        // BIT STRING: 0x00 unused bits + DER signature
        val bitString = derTlv(0x03, byteArrayOf(0x00) + derSig)

        return derSequence(certReqInfo, sigAlg, bitString)
    }

    private fun derSequence(vararg items: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        for (item in items) out.write(item)
        return derTlv(0x30, out.toByteArray())
    }

    private fun derTlv(tag: Int, content: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(tag)
        val len = content.size
        when {
            len < 0x80 -> out.write(len)
            len < 0x100 -> {
                out.write(0x81)
                out.write(len)
            }
            len < 0x10000 -> {
                out.write(0x82)
                out.write((len ushr 8) and 0xFF)
                out.write(len and 0xFF)
            }
            else -> {
                out.write(0x83)
                out.write((len ushr 16) and 0xFF)
                out.write((len ushr 8) and 0xFF)
                out.write(len and 0xFF)
            }
        }
        out.write(content)
        return out.toByteArray()
    }

    internal fun derOid(arcs: IntArray): ByteArray {
        require(arcs.size >= 2)
        val out = ByteArrayOutputStream()
        out.write(arcs[0] * 40 + arcs[1])
        for (i in 2 until arcs.size) {
            var v = arcs[i]
            val stack = IntArray(8)
            var count = 0
            stack[count++] = v and 0x7F
            v = v ushr 7
            while (v > 0) {
                stack[count++] = (v and 0x7F) or 0x80
                v = v ushr 7
            }
            for (j in count - 1 downTo 0) {
                out.write(stack[j])
            }
        }
        return derTlv(0x06, out.toByteArray())
    }
}

/**
 * Cliente ACME v2 (RFC 8555) para emissao/renovacao de certificados Let's Encrypt
 * usando desafio DNS-01 (nao precisa de portas abertas nem IP publico).
 */
class AcmeDnsClient(
    private val useStaging: Boolean,
    private val accountKeyFile: File,
    private val fullchainFile: File,
    private val privkeyFile: File,
) {
    private val directoryUrl = if (useStaging) STAGING_DIRECTORY else PROD_DIRECTORY
    private var newNonceUrl: String = ""
    private var currentNonce: String? = null

    fun issueCertificate(
        domain: String,
        email: String,
        dnsProvider: DnsProviderClient,
        log: (String) -> Unit,
    ) {
        val cleanDomain = domain.trim().lowercase().trimEnd('.')
        require(cleanDomain.contains(".")) { "Invalid domain: $domain" }

        val envLabel = if (useStaging) "Let's Encrypt STAGING" else "Let's Encrypt Production"
        log("ACME: starting certificate issuance for $cleanDomain ($envLabel)...")

        // 1. Directory
        val dir = JSONObject(httpGet(directoryUrl).body)
        newNonceUrl = dir.getString("newNonce")
        val newAccountUrl = dir.getString("newAccount")
        val newOrderUrl = dir.getString("newOrder")

        // 2. ACME account (EC P-256)
        val accountKp = AcmeCrypto.loadOrCreateAccountKeyPair(accountKeyFile)
        val accountPayload = JSONObject().put("termsOfServiceAgreed", true)
        if (email.isNotBlank()) {
            accountPayload.put("contact", JSONArray().put("mailto:${email.trim()}"))
        }
        val acctResp = signedPost(accountKp, newAccountUrl, accountPayload.toString(), kid = null)
        val kid = acctResp.headers["location"]
            ?: throw IOException("ACME did not return a Location header for the account.")
        log("ACME: account authenticated.")

        // 3. New order
        val orderPayload = JSONObject().put(
            "identifiers",
            JSONArray().put(JSONObject().put("type", "dns").put("value", cleanDomain)),
        )
        val orderResp = signedPost(accountKp, newOrderUrl, orderPayload.toString(), kid = kid)
        val orderUrl = orderResp.headers["location"]
            ?: throw IOException("ACME did not return an order URL.")
        var orderJson = JSONObject(orderResp.body)
        val authzUrls = orderJson.getJSONArray("authorizations")
        val finalizeUrl = orderJson.getString("finalize")

        // 4. DNS-01 authorizations
        for (i in 0 until authzUrls.length()) {
            val authzUrl = authzUrls.getString(i)
            val authzJson = JSONObject(signedPost(accountKp, authzUrl, payloadJson = null, kid = kid).body)
            if (authzJson.optString("status") == "valid") {
                log("ACME: authorization already valid in cache.")
                continue
            }

            val challenges = authzJson.getJSONArray("challenges")
            var dnsChallenge: JSONObject? = null
            for (c in 0 until challenges.length()) {
                val ch = challenges.getJSONObject(c)
                if (ch.optString("type") == "dns-01") {
                    dnsChallenge = ch
                    break
                }
            }
            if (dnsChallenge == null) {
                throw IOException("dns-01 challenge not offered by the CA.")
            }

            val token = dnsChallenge.getString("token")
            val challengeUrl = dnsChallenge.getString("url")
            val txtValue = AcmeCrypto.dns01TxtValue(token, accountKp.public)

            var txtHandle = ""
            try {
                txtHandle = dnsProvider.setAcmeTxt(cleanDomain, txtValue, log)
                waitForDnsPropagation("_acme-challenge.$cleanDomain", txtValue, log)

                log("ACME: requesting DNS-01 validation from Let's Encrypt...")
                signedPost(accountKp, challengeUrl, payloadJson = "{}", kid = kid)

                pollUntilValid(
                    accountKp = accountKp,
                    kid = kid,
                    url = authzUrl,
                    label = "DNS-01 authorization",
                    log = log,
                )
                log("ACME: DNS-01 challenge validated!")
            } finally {
                if (txtHandle.isNotBlank()) {
                    dnsProvider.clearAcmeTxt(cleanDomain, txtHandle, log)
                }
            }
        }

        // 5. Generate certificate key + CSR and finalize order
        log("ACME: generating EC P-256 key and CSR for $cleanDomain...")
        val certKp = AcmeCrypto.generateEcP256KeyPair()
        val csrDer = AcmeCrypto.buildCsrDer(cleanDomain, certKp)
        val finalizePayload = JSONObject().put("csr", AcmeCrypto.base64Url(csrDer))
        val finResp = signedPost(accountKp, finalizeUrl, finalizePayload.toString(), kid = kid)
        orderJson = JSONObject(finResp.body)

        if (orderJson.optString("status") != "valid") {
            orderJson = pollUntilValid(
                accountKp = accountKp,
                kid = kid,
                url = orderUrl,
                label = "certificate finalization",
                log = log,
            )
        }

        val certUrl = orderJson.optString("certificate")
        if (certUrl.isBlank()) {
            throw IOException("Order validated but no certificate URL was returned.")
        }

        // 6. Download full PEM chain and save atomically
        val certResp = signedPost(accountKp, certUrl, payloadJson = null, kid = kid, accept = "application/pem-certificate-chain")
        val fullchainPem = certResp.body.trim() + "\n"
        if (!fullchainPem.contains("BEGIN CERTIFICATE")) {
            throw IOException("Unexpected response when downloading PEM certificate.")
        }

        AcmeCrypto.savePrivateKeyPem(certKp.private, privkeyFile)
        AcmeCrypto.atomicWriteText(fullchainFile, fullchainPem)
        log("ACME: certificate saved successfully for $cleanDomain!")
    }

    private fun pollUntilValid(
        accountKp: KeyPair,
        kid: String,
        url: String,
        label: String,
        log: (String) -> Unit,
    ): JSONObject {
        repeat(30) { attempt ->
            Thread.sleep(3_000)
            val resp = signedPost(accountKp, url, payloadJson = null, kid = kid)
            val json = JSONObject(resp.body)
            val status = json.optString("status")
            when (status) {
                "valid" -> return json
                "invalid" -> {
                    val detail = extractAcmeError(json)
                    throw IOException("ACME failed during $label: $detail")
                }
                else -> {
                    if (attempt % 3 == 0) {
                        log("ACME: waiting for $label (status=$status)...")
                    }
                }
            }
        }
        throw IOException("Timed out waiting for $label from Let's Encrypt.")
    }

    private fun extractAcmeError(json: JSONObject): String {
        json.optJSONObject("error")?.let { err ->
            return err.optString("detail").ifBlank { err.toString() }
        }
        val challenges = json.optJSONArray("challenges")
        if (challenges != null) {
            for (i in 0 until challenges.length()) {
                val err = challenges.getJSONObject(i).optJSONObject("error")
                if (err != null) return err.optString("detail").ifBlank { err.toString() }
            }
        }
        return json.toString()
    }

    private fun waitForDnsPropagation(fqdn: String, expectedTxt: String, log: (String) -> Unit) {
        log("ACME: waiting for DNS propagation of $fqdn...")
        val maxAttempts = 18 // up to ~90s
        for (attempt in 1..maxAttempts) {
            if (checkTxtViaDoh(fqdn, expectedTxt)) {
                log("ACME: TXT record visible via public DNS! Waiting 5s buffer...")
                Thread.sleep(5_000)
                return
            }
            if (attempt == 1 || attempt % 3 == 0) {
                log("ACME: still propagating TXT ($attempt/$maxAttempts)...")
            }
            Thread.sleep(5_000)
        }
        log("ACME: warning — TXT not seen over DoH within 90s; attempting validation anyway...")
    }

    private fun checkTxtViaDoh(fqdn: String, expectedTxt: String): Boolean {
        val enc = URLEncoder.encode(fqdn, "UTF-8")
        val endpoints = listOf(
            "https://cloudflare-dns.com/dns-query?name=$enc&type=TXT",
            "https://dns.google/resolve?name=$enc&type=TXT",
        )
        for (ep in endpoints) {
            val found = runCatching {
                val resp = httpGet(ep, accept = "application/dns-json")
                val answers = JSONObject(resp.body).optJSONArray("Answer") ?: return@runCatching false
                for (i in 0 until answers.length()) {
                    val data = answers.getJSONObject(i).optString("data").replace("\"", "").trim()
                    if (data == expectedTxt) return@runCatching true
                }
                false
            }.getOrDefault(false)
            if (found) return true
        }
        return false
    }

    private data class HttpResp(
        val code: Int,
        val body: String,
        val headers: Map<String, String>,
    )

    private fun fetchNonce(): String {
        val existing = currentNonce
        if (!existing.isNullOrBlank()) {
            currentNonce = null
            return existing
        }
        val conn = (URL(newNonceUrl).openConnection() as HttpURLConnection).apply {
            requestMethod = "HEAD"
            connectTimeout = 15_000
            readTimeout = 15_000
            setRequestProperty("User-Agent", "tesla-player-worker-android/1.0")
        }
        try {
            conn.responseCode
            return conn.getHeaderField("Replay-Nonce")
                ?: throw IOException("ACME server did not return Replay-Nonce.")
        } finally {
            conn.disconnect()
        }
    }

    private fun signedPost(
        accountKp: KeyPair,
        url: String,
        payloadJson: String?,
        kid: String?,
        accept: String = "application/json",
    ): HttpResp {
        for (attempt in 0 until 3) {
            val nonce = fetchNonce()
            val jwsBody = AcmeCrypto.signJws(accountKp, url, nonce, payloadJson, kid)
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 20_000
                readTimeout = 25_000
                doOutput = true
                setRequestProperty("Content-Type", "application/jose+json")
                setRequestProperty("Accept", accept)
                setRequestProperty("User-Agent", "tesla-player-worker-android/1.0")
                outputStream.use { it.write(jwsBody.toByteArray(Charsets.UTF_8)) }
            }
            try {
                val code = conn.responseCode
                conn.getHeaderField("Replay-Nonce")?.takeIf { it.isNotBlank() }?.let {
                    currentNonce = it
                }
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val hdrs = buildMap {
                    conn.headerFields.forEach { (k, v) ->
                        if (k != null && v.isNotEmpty()) put(k.lowercase(), v.first())
                    }
                }
                if (code == 400 && body.contains("badNonce") && attempt < 2) {
                    continue
                }
                if (code !in 200..299) {
                    val detail = runCatching { JSONObject(body).optString("detail") }.getOrNull()
                    throw IOException("ACME HTTP $code: ${detail?.ifBlank { body } ?: body}")
                }
                return HttpResp(code, body, hdrs)
            } finally {
                conn.disconnect()
            }
        }
        throw IOException("ACME failed after badNonce retries.")
    }

    private fun httpGet(url: String, accept: String = "application/json"): HttpResp {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", accept)
            setRequestProperty("User-Agent", "tesla-player-worker-android/1.0")
        }
        try {
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                throw IOException("HTTP $code accessing $url: $body")
            }
            return HttpResp(code, body, emptyMap())
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        const val PROD_DIRECTORY = "https://acme-v02.api.letsencrypt.org/directory"
        const val STAGING_DIRECTORY = "https://acme-staging-v02.api.letsencrypt.org/directory"
    }
}
