package com.jvitor83.teslaworker

import java.io.ByteArrayInputStream
import java.io.File
import java.security.KeyFactory
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.text.SimpleDateFormat
import java.util.Base64
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

data class CertStatus(
    val exists: Boolean,
    val valid: Boolean,
    val matchesDomain: Boolean,
    val needsRenewal: Boolean,
    val isStaging: Boolean,
    val domains: List<String>,
    val issuer: String,
    val expiresAtMillis: Long,
    val daysRemaining: Long,
    val error: String? = null,
) {
    fun formatSummary(expectedDomain: String): String {
        if (!exists) return "Not issued — tap Issue Certificate"
        if (!valid) return "Invalid: ${error ?: "unknown error"}"
        val dateStr = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date(expiresAtMillis))
        val envTag = if (isStaging) " [STAGING - not trusted in car]" else ""
        val domainWarn = if (expectedDomain.isNotBlank() && !matchesDomain) {
            " (domain mismatch: ${domains.joinToString()})"
        } else ""
        return when {
            daysRemaining <= 0 -> "EXPIRED on $dateStr$envTag"
            needsRenewal -> "Valid ($daysRemaining days · expires $dateStr — renew)$envTag$domainWarn"
            else -> "Valid ($daysRemaining days · expires $dateStr)$envTag$domainWarn"
        }
    }
}

object CertInspector {
    private const val RENEW_BEFORE_DAYS = 30L

    fun inspect(certFile: File, keyFile: File, expectedDomain: String): CertStatus {
        if (!certFile.isFile || !keyFile.isFile || certFile.length() == 0L || keyFile.length() == 0L) {
            return CertStatus(
                exists = false,
                valid = false,
                matchesDomain = false,
                needsRenewal = true,
                isStaging = false,
                domains = emptyList(),
                issuer = "",
                expiresAtMillis = 0L,
                daysRemaining = 0L,
            )
        }

        return try {
            val certPem = certFile.readText(Charsets.UTF_8)
            val keyPem = keyFile.readText(Charsets.UTF_8)
            val cf = CertificateFactory.getInstance("X.509")
            val certs = cf.generateCertificates(ByteArrayInputStream(certPem.toByteArray(Charsets.UTF_8)))
                .map { it as X509Certificate }
            val leaf = certs.firstOrNull()
                ?: return invalidCert("fullchain.pem does not contain any X.509 certificates")

            // Verify that the private key is readable and matches the certificate's public key
            verifyKeyMatchesCert(keyPem, leaf)

            val domains = extractDomains(leaf)
            val issuer = leaf.issuerX500Principal?.name.orEmpty()
            val isStaging = issuer.contains("STAGING", ignoreCase = true) ||
                issuer.contains("Fake LE", ignoreCase = true) ||
                issuer.contains("(STAGING)", ignoreCase = true)

            val now = System.currentTimeMillis()
            val expiresAt = leaf.notAfter.time
            val daysRemaining = TimeUnit.MILLISECONDS.toDays(expiresAt - now)
            val normalizedExpected = expectedDomain.trim().lowercase().trimEnd('.')
            val matches = normalizedExpected.isEmpty() || domains.any { d ->
                val nd = d.lowercase().trimEnd('.')
                nd == normalizedExpected ||
                    (nd.startsWith("*.") && normalizedExpected.endsWith(nd.substring(1)) &&
                        normalizedExpected.count { it == '.' } == nd.count { it == '.' })
            }

            CertStatus(
                exists = true,
                valid = expiresAt > now,
                matchesDomain = matches,
                needsRenewal = daysRemaining < RENEW_BEFORE_DAYS || !matches,
                isStaging = isStaging,
                domains = domains,
                issuer = issuer,
                expiresAtMillis = expiresAt,
                daysRemaining = daysRemaining,
                error = if (expiresAt <= now) "Certificate expired" else null,
            )
        } catch (err: Exception) {
            invalidCert(err.message ?: err.javaClass.simpleName)
        }
    }

    private fun invalidCert(reason: String) = CertStatus(
        exists = true,
        valid = false,
        matchesDomain = false,
        needsRenewal = true,
        isStaging = false,
        domains = emptyList(),
        issuer = "",
        expiresAtMillis = 0L,
        daysRemaining = 0L,
        error = reason,
    )

    private fun extractDomains(cert: X509Certificate): List<String> {
        val result = linkedSetOf<String>()
        runCatching {
            cert.subjectAlternativeNames?.forEach { entry ->
                if (entry.size >= 2 && entry[0] == 2) { // dNSName
                    (entry[1] as? String)?.let { result.add(it) }
                }
            }
        }
        if (result.isEmpty()) {
            val dn = cert.subjectX500Principal?.name.orEmpty()
            Regex("CN=([^,]+)").find(dn)?.groupValues?.getOrNull(1)?.let { result.add(it.trim()) }
        }
        return result.toList()
    }

    private fun verifyKeyMatchesCert(keyPem: String, cert: X509Certificate) {
        val trimmed = keyPem.trim()
        // Supports PKCS#8 (EC or RSA). For manually imported SEC1/PKCS#1 keys, Python/OpenSSL
        // also accepts them, so we verify a cryptographic signature for PKCS#8 and PEM markers otherwise.
        if (trimmed.contains("BEGIN PRIVATE KEY")) {
            val body = trimmed
                .replace("-----BEGIN PRIVATE KEY-----", "")
                .replace("-----END PRIVATE KEY-----", "")
                .replace(Regex("\\s+"), "")
            val der = Base64.getDecoder().decode(body)
            val spec = PKCS8EncodedKeySpec(der)
            val pubAlg = cert.publicKey.algorithm
            val kf = KeyFactory.getInstance(pubAlg)
            val privKey = kf.generatePrivate(spec)

            val sigAlg = when (pubAlg.uppercase()) {
                "EC", "ECDSA" -> "SHA256withECDSA"
                "RSA" -> "SHA256withRSA"
                else -> return
            }
            val probe = "tesla-worker-key-match".toByteArray(Charsets.UTF_8)
            val signer = Signature.getInstance(sigAlg).apply {
                initSign(privKey)
                update(probe)
            }
            val sigBytes = signer.sign()
            val verifier = Signature.getInstance(sigAlg).apply {
                initVerify(cert.publicKey)
                update(probe)
            }
            if (!verifier.verify(sigBytes)) {
                throw IllegalArgumentException("privkey.pem does not match certificate fullchain.pem")
            }
        } else if (!trimmed.contains("PRIVATE KEY-----")) {
            throw IllegalArgumentException("privkey.pem does not look like a valid PEM private key")
        }
    }
}
