package com.jvitor83.teslaworker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TeslaPairingTest {

    private val keyB64 = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8" // bytes 0..31
    private val topic = "tpAbCdEfGhIjKlMnOpQrStUv"

    /** Mensagem gerada pelo web app (WebCrypto, src/services/workerPairing.ts). */
    private val webCryptoMessage =
        "tpw1.MbIYQ44MQ2OYw636.c6yUFOTzQzRC6DcyEgD39zmeNhONnEXw6LnfgBAYQ1MlSEzBJfbKxp09NeDbupgko5KUqQf4z00g0ivY3tbIQ9byBNxzHwvfgNJhDvPCXfwMPyJqGxJKUHLU8XlNDTQLwwSCTpr8zamTEaamn2pT3MfowO_C-5cUnEr-3UNkxgbZmg"

    @Test
    fun parsesCustomSchemeDeepLink() {
        val req = TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=$keyB64")
        assertNotNull(req)
        assertEquals(topic, req!!.topic)
        assertEquals(32, req.key.size)
        assertEquals(TeslaPairing.DEFAULT_RELAY, req.relay)
    }

    @Test
    fun parsesHttpsPairPageWithFragmentAndCustomRelay() {
        val req = TeslaPairing.parse(
            "https://jvitor83.github.io/tesla-player/pair/#v=1&t=$topic&k=$keyB64&r=https%3A%2F%2Fntfy.example.com%2F",
        )
        assertNotNull(req)
        assertEquals("https://ntfy.example.com", req!!.relay)
    }

    @Test
    fun rejectsInvalidLinks() {
        assertNull(TeslaPairing.parse(null))
        assertNull(TeslaPairing.parse(""))
        assertNull(TeslaPairing.parse("teslaworker://pair?v=1&t=short&k=$keyB64"))
        assertNull(TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=AAEC"))
        assertNull(TeslaPairing.parse("teslaworker://pair?v=2&t=$topic&k=$keyB64"))
        assertNull(TeslaPairing.parse("teslaworker://other?v=1&t=$topic&k=$keyB64"))
        assertNull(TeslaPairing.parse("http://example.com/pair/#v=1&t=$topic&k=$keyB64"))
    }

    @Test
    fun insecureRelayFallsBackToDefault() {
        val req = TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=$keyB64&r=http%3A%2F%2Fevil.example")
        assertEquals(TeslaPairing.DEFAULT_RELAY, req!!.relay)
    }

    @Test
    fun decryptsMessageProducedByWebCrypto() {
        val req = TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=$keyB64")!!
        val json = TeslaPairing.decrypt(req, webCryptoMessage)
        assertNotNull(json)
        assertEquals("https://cell.example.com:8787", json!!.getString("worker"))
        assertEquals("tok-1234567890abcdef", json.getString("token"))
    }

    @Test
    fun encryptRoundTripAndTopicBinding() {
        val req = TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=$keyB64")!!
        val msg = TeslaPairing.encrypt(req, "https://cell.example.com:8787/", "secret-token-1234567890")
        assertTrue(msg.startsWith("tpw1."))
        assertTrue(!msg.contains("secret-token"))

        val json = TeslaPairing.decrypt(req, msg)
        assertEquals("https://cell.example.com:8787", json!!.getString("worker"))
        assertEquals("secret-token-1234567890", json.getString("token"))
        assertEquals("android-app", json.getString("source"))

        // Mesmo key, outro topico => AAD diferente => falha de autenticacao.
        val otherTopic = req.copy(topic = "tpZZZZZZZZZZZZZZZZZZZZZZ")
        assertNull(TeslaPairing.decrypt(otherTopic, msg))
    }

    @Test
    fun toStringNeverLeaksKey() {
        val req = TeslaPairing.parse("teslaworker://pair?v=1&t=$topic&k=$keyB64")!!
        assertTrue(!req.toString().contains(keyB64))
    }
}
