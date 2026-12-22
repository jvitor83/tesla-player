package com.jvitor83.teslaworker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class CloudflareTunnelTest {

    private fun makeToken(
        accountId: String = "0123456789abcdef0123456789abcdef",
        tunnelId: String = "11111111-2222-3333-4444-555555555555",
        secret: String = "c3VwZXItc2VjcmV0LXR1bm5lbC1rZXktMTIzNDU2Nzg=",
    ): String {
        val json = """{"a":"$accountId","t":"$tunnelId","s":"$secret"}"""
        return Base64.getEncoder().encodeToString(json.toByteArray(Charsets.UTF_8))
    }

    @Test
    fun parsesRawAndAllDashboardCommandFormats() {
        val raw = makeToken()
        val inputs = listOf(
            raw,
            "  $raw\n",
            "cloudflared.exe service install $raw",
            "sudo cloudflared service install $raw",
            """docker run cloudflare/cloudflared:latest tunnel --no-autoupdate run --token $raw""",
            """.\cloudflared.exe service install "$raw"""",
            "cloudflared tunnel run --token='$raw'",
        )
        for (input in inputs) {
            val parsed = CloudflareTunnelTokenParser.parse(input)
            assertEquals("Failed for input: $input", raw, parsed.rawToken)
            assertEquals("11111111-2222-3333-4444-555555555555", parsed.tunnelId)
            assertEquals("0123456789abcdef0123456789abcdef", parsed.accountId)
            assertEquals("11111111…", parsed.shortTunnelId())
        }
    }

    @Test
    fun rejectsMalformedOrIncompleteTokens() {
        assertNull(CloudflareTunnelTokenParser.tryParse(""))
        assertNull(CloudflareTunnelTokenParser.tryParse("not-a-valid-token"))

        // Valid JSON but missing `s`
        val missingSecret = Base64.getEncoder().encodeToString(
            """{"a":"acct","t":"11111111-2222-3333-4444-555555555555"}""".toByteArray(),
        )
        assertNull(CloudflareTunnelTokenParser.tryParse(missingSecret))

        // Valid JSON but non-UUID tunnel id
        val badUuid = makeToken(tunnelId = "not-a-uuid")
        assertNull(CloudflareTunnelTokenParser.tryParse(badUuid))
    }

    @Test
    fun normalizesTunnelHostnames() {
        assertEquals(
            "tesla.example.com",
            CloudflareTunnelTokenParser.normalizeTunnelHostname("  HTTPS://Tesla.Example.com:443/path?x=1#y  "),
        )
        assertEquals(
            "worker.my.domain",
            CloudflareTunnelTokenParser.normalizeTunnelHostname("worker.my.domain."),
        )
        assertEquals("", CloudflareTunnelTokenParser.normalizeTunnelHostname("localhost"))
        assertEquals("", CloudflareTunnelTokenParser.normalizeTunnelHostname("bad host.com"))
    }

    @Test
    fun edgeSelectionAndCommandsAvoidGoDnsAndCliSecrets() {
        val edges = CloudflareTunnelManager.selectEdgeAddresses(
            listOf("198.41.192.7", "198.41.192.27", "198.41.192.77"),
            listOf("198.41.200.13", "198.41.200.23", "198.41.200.113"),
        )
        assertEquals(4, edges.size)
        assertTrue(edges.all { it.endsWith(":7844") })

        val fallback = CloudflareTunnelManager.selectEdgeAddresses(emptyList(), emptyList())
        assertEquals(CloudflareTunnelManager.FALLBACK_EDGE_IPS, fallback)

        val quickCmd = CloudflareTunnelManager.buildQuickCommand(
            binaryPath = "/data/app/lib/arm64/libcloudflared.so",
            configPath = "/data/user/0/app/files/cloudflared/quick_config.yml",
            tunnelId = "11111111-2222-3333-4444-555555555555",
            edges = listOf("198.41.192.77:7844", "198.41.200.13:7844"),
        )
        // Must pass separate --edge flags (comma-separated fails in cloudflared)
        assertEquals(2, quickCmd.count { it == "--edge" })
        assertTrue(quickCmd.contains("--no-autoupdate"))
        assertTrue(quickCmd.contains("--no-prechecks"))
        assertTrue(quickCmd.contains("http2"))
        assertEquals("run", quickCmd[quickCmd.size - 2])
        assertEquals("11111111-2222-3333-4444-555555555555", quickCmd.last())

        val namedCmd = CloudflareTunnelManager.buildNamedCommand(
            binaryPath = "/data/app/lib/arm64/libcloudflared.so",
            edges = listOf("198.41.192.77:7844", "198.41.200.13:7844"),
        )
        // Token must be passed via TUNNEL_TOKEN env var, never on CLI
        assertFalse(namedCmd.contains("--token"))
        assertEquals("run", namedCmd.last())
    }

    @Test
    fun parsesCloudflaredLogsAndRedactsSecrets() {
        val pop = CloudflareTunnelManager.extractRegisteredLocation(
            "2026-12-22T12:07:46Z INF Registered tunnel connection connIndex=0 location=lis01 protocol=http2",
        )
        assertEquals("lis01", pop)
        assertNull(CloudflareTunnelManager.extractRegisteredLocation("INF Starting tunnel"))

        assertNotNull(
            CloudflareTunnelManager.extractFatalTunnelError(
                "ERR Register tunnel error from server side error=\"Failed to get tunnel\"",
            ),
        )
        assertTrue(CloudflareTunnelManager.isNoisyAndroidLine("WRN GID not within ping_group_range"))
        assertTrue(CloudflareTunnelManager.isNoisyAndroidLine("WRN Failed to fetch features cfd-features.argotunnel.com"))

        val redacted = CloudflareTunnelManager.sanitizeLine(
            "debug secret=super-secret-value-9999",
            listOf("super-secret-value-9999"),
        )
        assertFalse(redacted.contains("super-secret-value-9999"))
        assertTrue(redacted.contains("[REDACTED]"))
    }

    @Test
    fun workerConfigSupportsQuickNamedAndLocalModes() {
        val tok = "worker-token-1234567890"
        val quick = WorkerConfig(dnsProvider = DnsProvider.CF_QUICK, workerToken = tok)
        assertTrue(quick.isConfiguredForStart())
        assertEquals("", quick.publicUrl())
        assertEquals(
            "https://demo-car.trycloudflare.com",
            quick.activePublicUrl("https://demo-car.trycloudflare.com/"),
        )
        assertTrue(quick.magicLink("https://demo-car.trycloudflare.com").startsWith("https://demo-car.trycloudflare.com/#worker="))

        val cfToken = makeToken()
        val named = WorkerConfig(
            dnsProvider = DnsProvider.CF_NAMED,
            cfTunnelToken = cfToken,
            cfTunnelHostname = "https://tesla.example.com/",
            workerToken = tok,
        )
        assertTrue(named.isConfiguredForStart())
        assertEquals("https://tesla.example.com", named.publicUrl())
        assertTrue(named.magicLink().startsWith("https://tesla.example.com/#worker="))

        val namedMissingToken = named.copy(cfTunnelToken = "")
        assertFalse(namedMissingToken.isConfiguredForStart())

        val duck = WorkerConfig(dnsProvider = DnsProvider.DUCKDNS, domain = "my-car", port = 8787, workerToken = tok)
        assertTrue(duck.isConfiguredForStart())
        assertEquals("https://my-car.duckdns.org:8787", duck.publicUrl())
    }
}
