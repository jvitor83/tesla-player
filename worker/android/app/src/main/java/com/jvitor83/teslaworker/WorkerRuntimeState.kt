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
    val statusDetail: String = "Parado",
    val publicUrl: String = "",
    val detectedIp: String = "",
    val detectedInterface: String = "",
    val isHotspotInterface: Boolean = false,
    val allInterfacesSummary: String = "",
    val dnsSyncSummary: String = "Ainda nao sincronizado",
    val dnsSynced: Boolean = false,
    val lastHealthOk: Boolean = false,
    val lastHealthDetail: String = "Ainda nao testado",
    val certStatus: CertStatus? = null,
    val busyAction: String? = null,
    val logs: List<String> = emptyList(),
)

/** Interface chamada pelo codigo Python (Chaquopy) para enviar logs a UI. */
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
