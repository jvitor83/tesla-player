package com.jvitor83.teslaworker

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.jvitor83.teslaworker.databinding.ActivityMainBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: WorkerPrefs
    private var initialAutoStartChecked = false

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        if (!granted) {
            Toast.makeText(
                this,
                "Sem permissao de notificacao o status em segundo plano nao aparecera.",
                Toast.LENGTH_LONG,
            ).show()
        }
    }

    private val pickFullchainLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) importPemFile(uri, prefs.fullchainFile, "fullchain.pem")
    }

    private val pickPrivkeyLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument(),
    ) { uri ->
        if (uri != null) importPemFile(uri, prefs.privkeyFile, "privkey.pem")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        prefs = WorkerPrefs(this)
        setupProviderSpinner()
        populateForm(prefs.load())
        setupListeners()
        requestNotificationPermissionIfNeeded()
        observeRuntimeState()
        refreshLocalDiagnostics()

        if (!initialAutoStartChecked) {
            initialAutoStartChecked = true
            val cfg = prefs.load()
            if (cfg.autoStartOnLaunch &&
                cfg.normalizedDomain().isNotBlank() &&
                WorkerRuntimeState.state.value.status == WorkerRunStatus.STOPPED
            ) {
                WorkerRuntimeState.appendLog("Auto-start ativo: iniciando worker ao abrir o app...")
                WorkerService.start(this)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshLocalDiagnostics()
        updateBatteryButtonState()
    }

    private fun setupProviderSpinner() {
        val labels = DnsProvider.entries.map { it.label }
        val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, labels)
        binding.spinnerDnsProvider.adapter = adapter
        binding.spinnerDnsProvider.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                updateProviderFieldVisibility(DnsProvider.entries[position])
            }
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
        }
    }

    private fun updateProviderFieldVisibility(provider: DnsProvider) {
        when (provider) {
            DnsProvider.DUCKDNS -> {
                binding.layoutDnsApiToken.visibility = View.VISIBLE
                binding.layoutDnsApiToken.hint = "DuckDNS Token"
                binding.layoutDomain.hint = "Dominio DuckDNS (ex.: meu-tesla.duckdns.org)"
                binding.layoutCloudflareZoneId.visibility = View.GONE
                binding.layoutManualCertButtons.visibility = View.GONE
                binding.btnIssueCert.visibility = View.VISIBLE
            }
            DnsProvider.CLOUDFLARE -> {
                binding.layoutDnsApiToken.visibility = View.VISIBLE
                binding.layoutDnsApiToken.hint = "Cloudflare API Token (Zone:DNS:Edit)"
                binding.layoutDomain.hint = "Dominio completo (ex.: cell.seudominio.com)"
                binding.layoutCloudflareZoneId.visibility = View.VISIBLE
                binding.layoutManualCertButtons.visibility = View.GONE
                binding.btnIssueCert.visibility = View.VISIBLE
            }
            DnsProvider.MANUAL -> {
                binding.layoutDnsApiToken.visibility = View.GONE
                binding.layoutDomain.hint = "Dominio do certificado (ex.: cell.seudominio.com)"
                binding.layoutCloudflareZoneId.visibility = View.GONE
                binding.layoutManualCertButtons.visibility = View.VISIBLE
                binding.btnIssueCert.visibility = View.GONE
            }
        }
    }

    private fun populateForm(config: WorkerConfig) {
        binding.spinnerDnsProvider.setSelection(DnsProvider.entries.indexOf(config.dnsProvider))
        updateProviderFieldVisibility(config.dnsProvider)
        binding.editDomain.setText(config.domain)
        binding.editDnsApiToken.setText(config.dnsApiToken)
        binding.editCloudflareZoneId.setText(config.cloudflareZoneId)
        binding.editAcmeEmail.setText(config.acmeEmail)
        binding.editPort.setText(config.port.toString())
        binding.editWorkerToken.setText(config.workerToken)
        binding.editManualIp.setText(config.manualIpOverride)
        binding.switchAutoSyncDns.isChecked = config.autoSyncDns
        binding.switchAutoRenewCert.isChecked = config.autoRenewCert
        binding.switchStaging.isChecked = config.useStaging
        binding.switchAccessLog.isChecked = config.accessLog
        binding.switchAutoStart.isChecked = config.autoStartOnLaunch
    }

    private fun readFormConfig(): WorkerConfig {
        val provider = DnsProvider.entries[binding.spinnerDnsProvider.selectedItemPosition]
        val portNum = binding.editPort.text?.toString()?.trim()?.toIntOrNull() ?: 8787
        return WorkerConfig(
            dnsProvider = provider,
            domain = binding.editDomain.text?.toString()?.trim().orEmpty(),
            dnsApiToken = binding.editDnsApiToken.text?.toString()?.trim().orEmpty(),
            cloudflareZoneId = binding.editCloudflareZoneId.text?.toString()?.trim().orEmpty(),
            acmeEmail = binding.editAcmeEmail.text?.toString()?.trim().orEmpty(),
            port = portNum.coerceIn(1024, 65535),
            workerToken = binding.editWorkerToken.text?.toString()?.trim().orEmpty(),
            autoSyncDns = binding.switchAutoSyncDns.isChecked,
            autoRenewCert = binding.switchAutoRenewCert.isChecked,
            useStaging = binding.switchStaging.isChecked,
            accessLog = binding.switchAccessLog.isChecked,
            autoStartOnLaunch = binding.switchAutoStart.isChecked,
            manualIpOverride = binding.editManualIp.text?.toString()?.trim().orEmpty(),
        )
    }

    private fun saveForm(showToast: Boolean = true): WorkerConfig {
        val cfg = readFormConfig()
        prefs.save(cfg)
        refreshLocalDiagnostics()
        if (showToast) {
            Toast.makeText(this, "Configuracoes salvas.", Toast.LENGTH_SHORT).show()
        }
        return cfg
    }

    private fun setupListeners() {
        binding.btnStartStop.setOnClickListener {
            val status = WorkerRuntimeState.state.value.status
            if (status == WorkerRunStatus.RUNNING || status == WorkerRunStatus.STARTING) {
                WorkerService.stop(this)
            } else {
                val cfg = saveForm(showToast = false)
                if (cfg.normalizedDomain().isBlank()) {
                    Toast.makeText(this, "Informe um dominio primeiro.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                if (cfg.workerToken.length < 16) {
                    Toast.makeText(this, "WORKER_TOKEN precisa ter ao menos 16 caracteres.", Toast.LENGTH_LONG).show()
                    return@setOnClickListener
                }
                WorkerService.start(this)
            }
        }

        binding.btnOpenHotspot.setOnClickListener { openHotspotSettings() }

        binding.btnSyncDns.setOnClickListener {
            saveForm(showToast = false)
            WorkerService.syncDns(this)
        }

        binding.btnIssueCert.setOnClickListener {
            val cfg = saveForm(showToast = false)
            if (cfg.normalizedDomain().isBlank()) {
                Toast.makeText(this, "Informe o dominio primeiro.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            WorkerService.issueCert(this)
        }

        binding.btnCopyMagicLink.setOnClickListener {
            val cfg = saveForm(showToast = false)
            val link = cfg.magicLink()
            if (link.isBlank()) {
                Toast.makeText(this, "Configure dominio e token primeiro.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            copyToClipboard("Tesla Player Worker Link", link)
            Toast.makeText(this, "Link magico do Tesla copiado!", Toast.LENGTH_SHORT).show()
        }

        binding.btnTestHealth.setOnClickListener { testHttpsHealth() }

        binding.btnSaveConfig.setOnClickListener { saveForm(showToast = true) }

        binding.btnGenerateToken.setOnClickListener {
            val tok = WorkerPrefs.generateStrongToken()
            binding.editWorkerToken.setText(tok)
            saveForm(showToast = false)
            Toast.makeText(this, "Novo token gerado e salvo.", Toast.LENGTH_SHORT).show()
        }

        binding.btnImportFullchain.setOnClickListener {
            pickFullchainLauncher.launch(arrayOf("*/*"))
        }

        binding.btnImportPrivkey.setOnClickListener {
            pickPrivkeyLauncher.launch(arrayOf("*/*"))
        }

        binding.btnBatteryOpt.setOnClickListener { requestBatteryExemption() }

        binding.btnClearLogs.setOnClickListener { WorkerRuntimeState.clearLogs() }

        binding.btnCopyLogs.setOnClickListener {
            val all = WorkerRuntimeState.state.value.logs.joinToString("\n")
            copyToClipboard("Tesla Worker Logs", all)
            Toast.makeText(this, "Logs copiados.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun observeRuntimeState() {
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                WorkerRuntimeState.state.collect { snap ->
                    renderSnapshot(snap)
                }
            }
        }
    }

    private fun renderSnapshot(snap: WorkerUiSnapshot) {
        val cfg = prefs.load()
        val domain = cfg.normalizedDomain()
        val urlText = snap.publicUrl.ifBlank { cfg.publicUrl().ifBlank { "Configure um dominio abaixo" } }

        val (badgeText, badgeColor, startLabel) = when (snap.status) {
            WorkerRunStatus.RUNNING -> Triple("ATIVO (HTTPS)", R.color.status_ok, "Parar Worker")
            WorkerRunStatus.STARTING -> Triple("INICIANDO...", R.color.status_warn, "Cancelar / Parar")
            WorkerRunStatus.ERROR -> Triple("ERRO", R.color.status_error, "Tentar Iniciar Novamente")
            WorkerRunStatus.STOPPED -> Triple("PARADO", R.color.status_muted, "Iniciar Worker HTTPS")
        }

        binding.txtStatusBadge.text = badgeText
        binding.txtStatusBadge.setBackgroundColor(ContextCompat.getColor(this, badgeColor))
        binding.txtStatusDetail.text = snap.busyAction ?: snap.statusDetail
        binding.txtPublicUrl.text = urlText

        binding.txtHotspotIp.text = if (snap.detectedIp.isNotBlank()) {
            val tag = if (snap.isHotspotInterface) "Hotspot" else "Wi-Fi local"
            "${snap.detectedIp} (${snap.detectedInterface} · $tag)"
        } else {
            "Nenhum IP local detectado — ligue o Hotspot Wi-Fi"
        }

        binding.txtInterfacesSummary.text = snap.allInterfacesSummary
        binding.txtDnsStatus.text = snap.dnsSyncSummary

        val cert = snap.certStatus ?: CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)
        binding.txtCertStatus.text = cert.formatSummary(domain)

        binding.btnStartStop.text = startLabel
        val isBusy = snap.busyAction != null && snap.status != WorkerRunStatus.RUNNING
        binding.btnIssueCert.isEnabled = !isBusy
        binding.btnSyncDns.isEnabled = !isBusy

        binding.txtLogs.text = if (snap.logs.isEmpty()) {
            "Sem logs ainda. Configure DuckDNS ou Cloudflare, emita o certificado e inicie o worker."
        } else {
            snap.logs.joinToString("\n")
        }
        binding.scrollLogs.post { binding.scrollLogs.fullScroll(View.FOCUS_DOWN) }
    }

    private fun refreshLocalDiagnostics() {
        val cfg = prefs.load()
        val domain = cfg.normalizedDomain()
        val det = HotspotIpDetector.detect(this)
        val overrideIp = cfg.manualIpOverride.trim()
        val ip = if (overrideIp.isNotEmpty() && HotspotIpDetector.isPrivateIpv4(overrideIp)) {
            overrideIp
        } else {
            det.selected?.ipv4.orEmpty()
        }
        val iface = if (overrideIp.isNotEmpty()) "manual" else det.selected?.name.orEmpty()
        val isHotspot = overrideIp.isNotEmpty() || (det.selected?.likelyHotspot == true)
        val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)

        val savedDnsDomain = prefs.lastSyncedDomain()
        val savedDnsIp = prefs.lastSyncedIp()
        val dnsFallback = if (savedDnsDomain.isNotBlank() && savedDnsIp.isNotBlank()) {
            "$savedDnsDomain -> $savedDnsIp (ultimo sync salvo)"
        } else {
            "Ainda nao sincronizado"
        }

        WorkerRuntimeState.update { current ->
            current.copy(
                publicUrl = cfg.publicUrl(),
                detectedIp = ip,
                detectedInterface = iface,
                isHotspotInterface = isHotspot,
                allInterfacesSummary = det.summary(),
                certStatus = cert,
                dnsSyncSummary = if (current.dnsSyncSummary == "Ainda nao sincronizado") dnsFallback else current.dnsSyncSummary,
            )
        }
    }

    private fun testHttpsHealth() {
        val cfg = saveForm(showToast = false)
        val baseUrl = cfg.publicUrl()
        if (baseUrl.isBlank()) {
            Toast.makeText(this, "Configure o dominio primeiro.", Toast.LENGTH_SHORT).show()
            return
        }
        WorkerRuntimeState.appendLog("Testando $baseUrl/health (validando DNS + certificado TLS)...")
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val conn = (URL("$baseUrl/health").openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 8_000
                        readTimeout = 8_000
                    }
                    try {
                        val code = conn.responseCode
                        val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
                            ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                        "HTTP $code -> ${body.replace("\n", " ").take(140)}"
                    } finally {
                        conn.disconnect()
                    }
                }
            }
            result.onSuccess { msg ->
                WorkerRuntimeState.appendLog("Teste HTTPS OK: $msg")
                Toast.makeText(this@MainActivity, "HTTPS OK!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                WorkerRuntimeState.appendLog("Teste HTTPS falhou: ${err.javaClass.simpleName}: ${err.message}")
                Toast.makeText(this@MainActivity, "Falha: ${err.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun importPemFile(uri: Uri, target: File, label: String) {
        lifecycleScope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val content = contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use {
                        it.readText()
                    } ?: throw IllegalStateException("Nao foi possivel ler o arquivo selecionado.")
                    if (!content.contains("-----BEGIN ")) {
                        throw IllegalArgumentException("$label nao parece estar em formato PEM.")
                    }
                    AcmeCrypto.atomicWriteText(target, content.trim() + "\n")
                    if (label.contains("key")) {
                        target.setReadable(false, false)
                        target.setReadable(true, true)
                    }
                }
            }
            res.onSuccess {
                WorkerRuntimeState.appendLog("$label importado com sucesso.")
                refreshLocalDiagnostics()
                Toast.makeText(this@MainActivity, "$label importado!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                WorkerRuntimeState.appendLog("Erro ao importar $label: ${err.message}")
                Toast.makeText(this@MainActivity, "Erro: ${err.message}", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun openHotspotSettings() {
        val intents = listOf(
            Intent().setComponent(ComponentName("com.android.settings", "com.android.settings.TetherSettings")),
            Intent("android.settings.TETHER_SETTINGS"),
            Intent(Settings.ACTION_WIRELESS_SETTINGS),
        )
        for (intent in intents) {
            runCatching {
                startActivity(intent)
                return
            }
        }
        Toast.makeText(this, "Abra Configuracoes > Roteador Wi-Fi manualmente.", Toast.LENGTH_LONG).show()
    }

    private fun updateBatteryButtonState() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val ignoring = pm.isIgnoringBatteryOptimizations(packageName)
        binding.btnBatteryOpt.text = if (ignoring) {
            "Otimizacao de bateria: Desativada (OK)"
        } else {
            "Desativar otimizacao de bateria (recomendado)"
        }
        binding.btnBatteryOpt.isEnabled = !ignoring
    }

    @SuppressLint("BatteryLife")
    private fun requestBatteryExemption() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName)) return
        val intent = Intent(
            Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
            Uri.parse("package:$packageName"),
        )
        runCatching { startActivity(intent) }.onFailure {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    private fun copyToClipboard(label: String, text: String) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText(label, text))
    }
}
