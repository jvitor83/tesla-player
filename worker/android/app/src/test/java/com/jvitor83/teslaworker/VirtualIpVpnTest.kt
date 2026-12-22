package com.jvitor83.teslaworker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.IOException

class VirtualIpVpnTest {

    @Test
    fun validatorAcceptsNonPrivateVirtualPublicIps() {
        val validCases = listOf(
            "7.7.7.7",
            " 7.7.7.1 ",
            "6.6.6.6",
            "3.3.3.3",
            "198.18.0.1",
            "100.96.0.1",
            "8.8.4.4",
        )
        for (ip in validCases) {
            val res = VirtualIpValidator.validate(ip)
            assertTrue("Expected valid for '$ip', got error: ${res.error}", res.valid)
            assertEquals(ip.trim(), res.normalized)
        }
    }

    @Test
    fun validatorRejectsRfc1918LoopbackLinkLocalMulticastPlaceholderAndMalformed() {
        val invalidCases = listOf(
            "",
            "   ",
            "not-an-ip",
            "7.7.7",
            "7.7.7.7.7",
            "07.7.7.7",
            "256.1.1.1",
            "-1.1.1.1",
            "0.0.0.0",
            "0.1.2.3",
            "10.0.0.1",
            "10.69.11.43",
            "127.0.0.1",
            "169.254.1.1",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.0.1",
            "192.168.43.1",
            VirtualIpValidator.PLACEHOLDER_TUN_IP,
            "224.0.0.1",
            "255.255.255.255",
        )
        for (ip in invalidCases) {
            val res = VirtualIpValidator.validate(ip)
            assertFalse("Expected invalid for '$ip'", res.valid)
            assertNotNull("Expected error message for '$ip'", res.error)
        }
    }

    @Test
    fun dualTunSessionEstablishesPrimaryDuplicatesFdThenPlaceholderAndClosesInReverseOrder() {
        val events = mutableListOf<String>()
        val factory = object : TunFactory {
            private var counter = 0
            override fun establish(sessionName: String, ipv4Address: String): TunHandle {
                val id = ++counter
                events.add("establish#$id:$ipv4Address")
                return object : TunHandle {
                    override fun dup(): TunHandle {
                        events.add("dup#$id:$ipv4Address")
                        return object : TunHandle {
                            override fun dup(): TunHandle = throw UnsupportedOperationException()
                            override fun close() {
                                events.add("close-dup#$id:$ipv4Address")
                            }
                        }
                    }

                    override fun close() {
                        events.add("close#$id:$ipv4Address")
                    }
                }
            }
        }

        val session = VirtualIpTunSession(factory)
        val result = session.open("7.7.7.7", dualTunBypass = true)
        assertEquals("7.7.7.7", result.virtualIp)
        assertTrue(result.dualTunBypass)
        assertTrue(session.isOpen())
        assertEquals("7.7.7.7", session.currentVirtualIp())
        assertTrue(session.isDualTunActive())
        assertEquals(
            listOf(
                "establish#1:7.7.7.7",
                "dup#1:7.7.7.7",
                "establish#2:${VirtualIpValidator.PLACEHOLDER_TUN_IP}",
            ),
            events,
        )

        session.close()
        assertFalse(session.isOpen())
        assertEquals("", session.currentVirtualIp())
        assertFalse(session.isDualTunActive())
        assertEquals(
            listOf(
                "establish#1:7.7.7.7",
                "dup#1:7.7.7.7",
                "establish#2:${VirtualIpValidator.PLACEHOLDER_TUN_IP}",
                "close#2:${VirtualIpValidator.PLACEHOLDER_TUN_IP}",
                "close-dup#1:7.7.7.7",
                "close#1:7.7.7.7",
            ),
            events,
        )
    }

    @Test
    fun singleTunSessionSkipsPlaceholderAndClosesCleanly() {
        val events = mutableListOf<String>()
        val factory = object : TunFactory {
            override fun establish(sessionName: String, ipv4Address: String): TunHandle {
                events.add("establish:$ipv4Address")
                return object : TunHandle {
                    override fun dup(): TunHandle {
                        events.add("dup:$ipv4Address")
                        return this
                    }

                    override fun close() {
                        events.add("close:$ipv4Address")
                    }
                }
            }
        }

        val session = VirtualIpTunSession(factory)
        val result = session.open("7.7.7.7", dualTunBypass = false)
        assertEquals("7.7.7.7", result.virtualIp)
        assertFalse(result.dualTunBypass)
        assertTrue(session.isOpen())
        assertFalse(session.isDualTunActive())
        assertEquals(listOf("establish:7.7.7.7"), events)

        session.close()
        assertFalse(session.isOpen())
        assertEquals(listOf("establish:7.7.7.7", "close:7.7.7.7"), events)
    }

    @Test
    fun dualTunRollsBackPrimaryAndDupWhenPlaceholderFails() {
        val events = mutableListOf<String>()
        val factory = object : TunFactory {
            override fun establish(sessionName: String, ipv4Address: String): TunHandle? {
                events.add("establish:$ipv4Address")
                if (ipv4Address == VirtualIpValidator.PLACEHOLDER_TUN_IP) {
                    return null
                }
                return object : TunHandle {
                    override fun dup(): TunHandle {
                        events.add("dup:$ipv4Address")
                        return object : TunHandle {
                            override fun dup(): TunHandle = throw UnsupportedOperationException()
                            override fun close() {
                                events.add("close-dup:$ipv4Address")
                            }
                        }
                    }

                    override fun close() {
                        events.add("close:$ipv4Address")
                    }
                }
            }
        }

        val session = VirtualIpTunSession(factory)
        try {
            session.open("7.7.7.7", dualTunBypass = true)
            fail("Expected failure when placeholder TUN returns null")
        } catch (expected: IllegalStateException) {
            assertTrue(expected.message.orEmpty().contains(VirtualIpValidator.PLACEHOLDER_TUN_IP))
        }
        assertFalse(session.isOpen())
        assertEquals(
            listOf(
                "establish:7.7.7.7",
                "dup:7.7.7.7",
                "establish:${VirtualIpValidator.PLACEHOLDER_TUN_IP}",
                "close-dup:7.7.7.7",
                "close:7.7.7.7",
            ),
            events,
        )
    }

    @Test
    fun dualTunRollsBackPrimaryWhenDupThrows() {
        val events = mutableListOf<String>()
        val factory = object : TunFactory {
            override fun establish(sessionName: String, ipv4Address: String): TunHandle {
                events.add("establish:$ipv4Address")
                return object : TunHandle {
                    override fun dup(): TunHandle {
                        throw IOException("EMFILE")
                    }

                    override fun close() {
                        events.add("close:$ipv4Address")
                    }
                }
            }
        }

        val session = VirtualIpTunSession(factory)
        try {
            session.open("7.7.7.7", dualTunBypass = true)
            fail("Expected failure when dup() throws")
        } catch (expected: IllegalStateException) {
            assertTrue(expected.message.orEmpty().contains("EMFILE"))
        }
        assertFalse(session.isOpen())
        assertEquals(listOf("establish:7.7.7.7", "close:7.7.7.7"), events)
    }

    @Test
    fun workerConfigEffectiveLocalDnsTargetIpRespectsVirtualIpVpnFlag() {
        val duckWithVpn = WorkerConfig(
            dnsProvider = DnsProvider.DUCKDNS,
            domain = "meu-tesla",
            useVirtualIpVpn = true,
            virtualPublicIp = "7.7.7.7",
        )
        assertEquals("7.7.7.7", duckWithVpn.effectiveLocalDnsTargetIp("10.69.11.43"))
        assertEquals("7.7.7.7", duckWithVpn.effectiveLocalDnsTargetIp(""))

        val duckWithoutVpn = duckWithVpn.copy(useVirtualIpVpn = false)
        assertEquals("10.69.11.43", duckWithoutVpn.effectiveLocalDnsTargetIp("10.69.11.43"))
        assertEquals("", duckWithoutVpn.effectiveLocalDnsTargetIp(""))

        val cfWithCustomIp = WorkerConfig(
            dnsProvider = DnsProvider.CLOUDFLARE,
            domain = "tesla.example.com",
            useVirtualIpVpn = true,
            virtualPublicIp = "198.18.0.1",
        )
        assertEquals("198.18.0.1", cfWithCustomIp.effectiveLocalDnsTargetIp("192.168.43.1"))

        val quickTunnel = WorkerConfig(
            dnsProvider = DnsProvider.CF_QUICK,
            useVirtualIpVpn = true,
            virtualPublicIp = "7.7.7.7",
        )
        assertEquals("", quickTunnel.effectiveLocalDnsTargetIp("10.69.11.43"))
    }
}
