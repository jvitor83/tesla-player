package com.jvitor83.teslaworker

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HotspotIpDetectorTest {

    @Test
    fun prefersSoftApInterfaceOverWifiAndIgnoresCellularAndVpn() {
        val res = HotspotIpDetector.rankCandidates(
            interfaces = listOf(
                "rmnet_data0" to "10.55.12.8",
                "tun0" to "10.0.0.2",
                "tailscale0" to "100.64.10.2",
                "wlan0" to "192.168.1.45",
                "ap0" to "192.168.187.1",
            ),
            wifiClientConnected = true,
        )

        assertNotNull(res.selected)
        assertEquals("ap0", res.selected?.name)
        assertEquals("192.168.187.1", res.selected?.ipv4)
        assertTrue(res.selected?.likelyHotspot == true)
        assertEquals(2, res.candidates.size)
    }

    @Test
    fun treatsWlan0AsHotspotWhenWifiClientIsDisconnected() {
        val res = HotspotIpDetector.rankCandidates(
            interfaces = listOf(
                "rmnet_data1" to "10.22.33.44",
                "wlan0" to "192.168.43.1",
            ),
            wifiClientConnected = false,
        )

        assertEquals("wlan0", res.selected?.name)
        assertEquals("192.168.43.1", res.selected?.ipv4)
        assertTrue(res.selected?.likelyHotspot == true)
    }

    @Test
    fun fallsBackToHomeWifiWhenHotspotIsOff() {
        val res = HotspotIpDetector.rankCandidates(
            interfaces = listOf(
                "wlan0" to "192.168.1.120",
            ),
            wifiClientConnected = true,
        )

        assertEquals("wlan0", res.selected?.name)
        assertFalse(res.selected?.likelyHotspot == true)
    }

    @Test
    fun returnsNullWhenOnlyPublicOrCellularInterfacesExist() {
        val res = HotspotIpDetector.rankCandidates(
            interfaces = listOf(
                "rmnet0" to "10.1.2.3",
                "wlan0" to "8.8.8.8",
            ),
            wifiClientConnected = false,
        )
        assertNull(res.selected)
    }
}
