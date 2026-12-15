package com.jvitor83.teslaworker

import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Bloco de Configuracoes Rapidas ("Tesla Worker") na barra de notificacoes do Android,
 * para ligar/desligar o worker logo ao lado do botao nativo de Hotspot Wi-Fi.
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
            if (cfg.normalizedDomain().isBlank()) {
                WorkerRuntimeState.appendLog("Abra o app Tesla Worker para configurar o dominio primeiro.")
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
                    tile.subtitle = snap.detectedIp.ifBlank { "HTTPS ativo" }
                }
            }
            WorkerRunStatus.STARTING -> {
                tile.state = Tile.STATE_ACTIVE
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = "Iniciando..."
                }
            }
            else -> {
                tile.state = Tile.STATE_INACTIVE
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    tile.subtitle = "Parado"
                }
            }
        }
        tile.updateTile()
    }
}
