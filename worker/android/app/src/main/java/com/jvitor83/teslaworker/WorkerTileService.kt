package com.jvitor83.teslaworker

import android.net.VpnService
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Android Quick Settings tile ("Tesla Worker") to start/stop the worker
 * right next to the native Mobile Hotspot toggle.
 */
class WorkerTileService : TileService() {

    override fun onStartListening() {
        super.onStartListening()
        syncTileUi()
    }

    override fun onClick() {
        super.onClick()
        val snap = WorkerRuntimeState.state.value
        if (snap.status == WorkerRunStatus.RUNNING || snap.status == WorkerRunStatus.STARTING) {
            WorkerService.stop(applicationContext)
        } else {
            val cfg = WorkerPrefs(applicationContext).load()
            if (!cfg.isConfiguredForStart()) {
                WorkerRuntimeState.appendLog("Open the Tesla Worker app to finish setup first.")
                syncTileUi()
                return
            }
            if (cfg.dnsProvider.isLocalTlsMode && cfg.useVirtualIpVpn &&
                VpnService.prepare(applicationContext) != null
            ) {
                WorkerRuntimeState.appendLog(
                    "Open the Tesla Worker app once to grant Android VPN permission for Virtual IP mode.",
                )
                WorkerRuntimeState.update {
                    it.copy(vpnActive = false, vpnSummary = "Open app once to grant VPN permission")
                }
                syncTileUi()
                return
            }
            WorkerService.start(applicationContext)
        }
        syncTileUi()
    }

    private fun syncTileUi() {
        val tile = qsTile ?: return
        val snap = WorkerRuntimeState.state.value
        tile.label = "Tesla Worker"
        when (snap.status) {
            WorkerRunStatus.RUNNING -> {
                tile.state = Tile.STATE_ACTIVE
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = when {
                        snap.tunnelConnected -> "Tunnel active"
                        snap.vpnActive && snap.vpnVirtualIp.isNotBlank() -> "VPN ${snap.vpnVirtualIp}"
                        snap.detectedIp.isNotBlank() -> snap.detectedIp
                        else -> "HTTPS active"
                    }
                }
            }
            WorkerRunStatus.STARTING -> {
                tile.state = Tile.STATE_ACTIVE
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = "Starting..."
                }
            }
            else -> {
                tile.state = Tile.STATE_INACTIVE
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = "Stopped"
                }
            }
        }
        tile.updateTile()
    }
}
