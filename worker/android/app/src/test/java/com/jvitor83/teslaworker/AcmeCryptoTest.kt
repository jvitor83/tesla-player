package com.jvitor83.teslaworker

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.security.Signature
import java.util.Base64

class AcmeCryptoTest {

    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun accountKeyPairRoundTripsThroughPem() {
        val file = tmp.newFile("acme-account.pem")
        file.delete()

        val first = AcmeCrypto.loadOrCreateAccountKeyPair(file)
        val second = AcmeCrypto.loadOrCreateAccountKeyPair(file)

        assertEquals(AcmeCrypto.jwkThumbprint(first.public), AcmeCrypto.jwkThumbprint(second.public))
        assertTrue(file.readText().contains("BEGIN PRIVATE KEY"))
        assertTrue(file.readText().contains("BEGIN PUBLIC KEY"))
    }

    @Test
    fun signJwsProducesVerifiableEs256Signature() {
        val kp = AcmeCrypto.generateEcP256KeyPair()
        val jwsStr = AcmeCrypto.signJws(
            accountKeyPair = kp,
            url = "https://acme-v02.api.letsencrypt.org/acme/new-acct",
            nonce = "test-nonce-12345",
            payloadJson = """{"termsOfServiceAgreed":true}""",
            kid = null,
        )
        val jws = JSONObject(jwsStr)
        val protectedB64 = jws.getString("protected")
        val payloadB64 = jws.getString("payload")
        val sigB64 = jws.getString("signature")

        val rawSig = Base64.getUrlDecoder().decode(sigB64)
        assertEquals("ES256 P1363 signature must be 64 bytes", 64, rawSig.size)

        // Reconverte P1363 (r || s) para DER e valida com java.security.Signature
        val r = BigInteger(1, rawSig.copyOfRange(0, 32))
        val s = BigInteger(1, rawSig.copyOfRange(32, 64))
        val derSig = encodeDerEcdsaSig(r, s)

        val signingInput = "$protectedB64.$payloadB64".toByteArray(Charsets.US_ASCII)
        val verifier = Signature.getInstance("SHA256withECDSA").apply {
            initVerify(kp.public)
            update(signingInput)
        }
        assertTrue("JWS ES256 signature must verify against public key", verifier.verify(derSig))

        val protectedJson = JSONObject(String(Base64.getUrlDecoder().decode(protectedB64), Charsets.UTF_8))
        assertEquals("ES256", protectedJson.getString("alg"))
        assertEquals("test-nonce-12345", protectedJson.getString("nonce"))
        assertTrue(protectedJson.has("jwk"))
    }

    @Test
    fun buildCsrDerIsValidAccordingToOpenSsl() {
        val kp = AcmeCrypto.generateEcP256KeyPair()
        val csrDer = AcmeCrypto.buildCsrDer("cell.example.com", kp)
        val csrFile = tmp.newFile("test.csr.der")
        csrFile.writeBytes(csrDer)

        val proc = ProcessBuilder(
            "openssl", "req", "-inform", "DER", "-in", csrFile.absolutePath,
            "-verify", "-text", "-noout",
        ).redirectErrorStream(true).start()
        val output = proc.inputStream.bufferedReader().readText()
        val exitCode = proc.waitFor()

        assertEquals("OpenSSL CSR verification failed:\n$output", 0, exitCode)
        assertTrue("Expected CN=cell.example.com in CSR:\n$output", output.contains("cell.example.com"))
        assertTrue("Expected SAN DNS:cell.example.com in CSR:\n$output", output.contains("DNS:cell.example.com"))
        assertTrue("Expected ECDSA SHA256 signature algorithm:\n$output", output.contains("ecdsa-with-SHA256"))
    }

    @Test
    fun dns01TxtValueIsUrlSafeSha256() {
        val kp = AcmeCrypto.generateEcP256KeyPair()
        val txt = AcmeCrypto.dns01TxtValue("token-abc-123", kp.public)
        // Base64URL sem padding de SHA-256 (32 bytes) tem sempre 43 caracteres
        assertEquals(43, txt.length)
        assertTrue(txt.matches(Regex("^[A-Za-z0-9_-]{43}$")))
    }

    private fun encodeDerEcdsaSig(r: BigInteger, s: BigInteger): ByteArray {
        val rBytes = r.toByteArray()
        val sBytes = s.toByteArray()
        val seq = ByteArrayOutputStream().apply {
            write(0x02); write(rBytes.size); write(rBytes)
            write(0x02); write(sBytes.size); write(sBytes)
        }.toByteArray()
        return ByteArrayOutputStream().apply {
            write(0x30); write(seq.size); write(seq)
        }.toByteArray()
    }
}
