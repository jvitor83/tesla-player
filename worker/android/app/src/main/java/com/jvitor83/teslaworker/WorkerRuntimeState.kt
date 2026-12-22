package com.jvitor83.teslaworker

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class WorkerRunStatus {
    STOPPED,
    STARTING,
    RUNNING,
    ERROR,
}

data class WorkerUiSnapshot(
    val status: WorkerRunStatus = WorkerRunStatus.STOPPED,
    val statusDetail: String = "Stopped",
    val publicUrl: String = "",
    val tunnelConnected: Boolean = false,
    val tunnelSummary: String = "Not connected",
    val vpnActive: Boolean = false,
    val vpnVirtualIp: String = "",
    val vpnSummary: String = "Off",
    val detectedIp: String = "",
    val detectedInterface: String = "",
    val isHotspotInterface: Boolean = false,
    val allInterfacesSummary: String = "",
    val dnsSyncSummary: String = "Not synced yet",
    val dnsSynced: Boolean = false,
    val lastHealthOk: Boolean = false,
    val lastHealthDetail: String = "Not tested yet",
    val certStatus: CertStatus? = null,
    val busyAction: String? = null,
    val logs: List<String> = emptyList(),
)

/** Interface called by Python (Chaquopy) to stream logs to the UI. */
interface WorkerLogCallback {
    fun onLog(message: String)
}

object WorkerRuntimeState {
    private const val MAX_LOG_LINES = 200
    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    private val _state = MutableStateFlow(WorkerUiSnapshot())
    val state: StateFlow<WorkerUiSnapshot> = _state.asStateFlow()

    fun update(block: (WorkerUiSnapshot) -> WorkerUiSnapshot) {
        _state.update(block)
    }

    fun appendLog(message: String) {
        val ts = synchronized(timeFmt) { timeFmt.format(Date()) }
        val line = "[$ts] $message"
        _state.update { current ->
            val next = (current.logs + line).takeLast(MAX_LOG_LINES)
            current.copy(logs = next)
        }
    }

    fun clearLogs() {
        _state.update { it.copy(logs = emptyList()) }
    }
}
