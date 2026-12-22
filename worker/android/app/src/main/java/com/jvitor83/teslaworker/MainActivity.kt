package com.jvitor83.teslaworker

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.text.Editable
import android.text.TextWatcher
import android.view.LayoutInflater
import android.view.View
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.google.android.material.card.MaterialCardView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.jvitor83.teslaworker.databinding.ActivityMainBinding
import com.jvitor83.teslaworker.databinding.DialogAdvancedSettingsBinding
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: WorkerPrefs

    private var isWizardMode: Boolean = true
    private var currentStep: Int = 1
    private var selectedProvider: DnsProvider = DnsProvider.DUCKDNS
    private var step3DnsTestedOk: Boolean = false
    private var dashLogsExpanded: Boolean = false
    private var initialAutoStartChecked: Boolean = false

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        updateStep1PermissionCards()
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
        val cfg = prefs.load()
        selectedProvider = cfg.dnsProvider

        setupWizardListeners()
        setupDashboardListeners()
        setupBackNavigation()
        populateWizardFromConfig(cfg)
        observeRuntimeState()
        refreshLocalDiagnostics()

        val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
        val alreadyReady = cfg.setupCompleted && cfg.normalizedDomain().isNotBlank() && cert.valid
        if (alreadyReady) {
            showDashboard()
        } else {
            showWizard(startStep = 1)
        }

        if (!initialAutoStartChecked) {
            initialAutoStartChecked = true
            if (cfg.autoStartOnLaunch &&
                cfg.normalizedDomain().isNotBlank() &&
                cert.valid &&
                WorkerRuntimeState.state.value.status == WorkerRunStatus.STOPPED
            ) {
                WorkerRuntimeState.appendLog("Auto-start ativo: iniciando worker ao abrir o app...")
                WorkerService.start(this)
            }
        }

        // Em recriacao (ex.: rotacao) o intent e o mesmo: nao reabre o dialogo.
        if (savedInstanceState == null) handlePairingIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handlePairingIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refreshLocalDiagnostics()
        updateStep1PermissionCards()
        updatePairingBanners()
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (isWizardMode && currentStep > 1) {
                        goToStep(currentStep - 1)
                    } else if (isWizardMode && prefs.load().setupCompleted) {
                        showDashboard()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            },
        )
    }

    // =========================================================================
    // NAVEGACAO WIZARD <-> DASHBOARD
    // =========================================================================

    private fun showWizard(startStep: Int = 1) {
        isWizardMode = true
        val cfg = prefs.load()
        populateWizardFromConfig(cfg)
        binding.wizardContainer.visibility = View.VISIBLE
        binding.dashboardContainer.visibility = View.GONE
        binding.btnWizardExitToDash.visibility =
            if (cfg.setupCompleted || cfg.normalizedDomain().isNotBlank()) View.VISIBLE else View.GONE
        goToStep(startStep)
    }

    private fun showDashboard() {
        isWizardMode = false
        binding.wizardContainer.visibility = View.GONE
        binding.dashboardContainer.visibility = View.VISIBLE
        refreshLocalDiagnostics()
        renderSnapshot(WorkerRuntimeState.state.value)
    }

    private fun goToStep(step: Int) {
        currentStep = step.coerceIn(1, TOTAL_STEPS)
        binding.wizardProgress.progress = currentStep
        binding.txtWizardStepCounter.text = "PASSO $currentStep DE $TOTAL_STEPS"

        val title = when (currentStep) {
            1 -> "Preparar o Android"
            2 -> "Escolher provedor DNS"
            3 -> "Configurar ${selectedProvider.label}"
            4 -> "Certificado HTTPS (TLS)"
            else -> "Tudo pronto e verde!"
        }
        binding.txtWizardTitle.text = title

        binding.step1Container.visibility = if (currentStep == 1) View.VISIBLE else View.GONE
        binding.step2Container.visibility = if (currentStep == 2) View.VISIBLE else View.GONE
        binding.step3Container.visibility = if (currentStep == 3) View.VISIBLE else View.GONE
        binding.step4Container.visibility = if (currentStep == 4) View.VISIBLE else View.GONE
        binding.step5Container.visibility = if (currentStep == 5) View.VISIBLE else View.GONE

        binding.btnWizardBack.visibility = if (currentStep == 1) View.INVISIBLE else View.VISIBLE
        binding.btnWizardNext.text = when (currentStep) {
            1 -> "Comecar →"
            5 -> "Concluir ✓"
            else -> "Proximo →"
        }

        when (currentStep) {
            1 -> updateStep1PermissionCards()
            2 -> updateProviderCardsUi()
            3 -> updateStep3ForProvider()
            4 -> updateStep4ForProvider()
            5 -> {
                refreshLocalDiagnostics()
                binding.wizSwitchAutoStart.isChecked = prefs.load().autoStartOnLaunch
            }
        }

        binding.wizardScroll.post { binding.wizardScroll.scrollTo(0, 0) }
        renderSnapshot(WorkerRuntimeState.state.value)
    }

    private fun populateWizardFromConfig(cfg: WorkerConfig) {
        selectedProvider = cfg.dnsProvider
        binding.wizEditDomain.setText(cfg.domain)
        binding.wizEditDnsToken.setText(cfg.dnsApiToken)
        binding.wizEditZoneId.setText(cfg.cloudflareZoneId)
        binding.wizEditAcmeEmail.setText(cfg.acmeEmail)
        binding.wizSwitchStaging.isChecked = cfg.useStaging
        binding.wizSwitchAutoStart.isChecked = cfg.autoStartOnLaunch
        updateProviderCardsUi()
        updateStep3DomainPreview()
    }

    private fun saveWizardFields(markCompleted: Boolean? = null): WorkerConfig {
        val current = prefs.load()
        val updated = current.copy(
            dnsProvider = selectedProvider,
            domain = binding.wizEditDomain.text?.toString()?.trim().orEmpty(),
            dnsApiToken = binding.wizEditDnsToken.text?.toString()?.trim().orEmpty(),
            cloudflareZoneId = binding.wizEditZoneId.text?.toString()?.trim().orEmpty(),
            acmeEmail = binding.wizEditAcmeEmail.text?.toString()?.trim().orEmpty(),
            useStaging = binding.wizSwitchStaging.isChecked,
            autoStartOnLaunch = binding.wizSwitchAutoStart.isChecked,
            setupCompleted = markCompleted ?: current.setupCompleted,
        )
        prefs.save(updated)
        refreshLocalDiagnostics()
        return updated
    }

    // =========================================================================
    // LISTENERS DO WIZARD
    // =========================================================================

    private fun setupWizardListeners() {
        binding.btnWizardExitToDash.setOnClickListener {
            saveWizardFields()
            showDashboard()
        }

        binding.btnWizardBack.setOnClickListener {
            saveWizardFields()
            goToStep(currentStep - 1)
        }

        binding.btnWizardNext.setOnClickListener {
            handleWizardNext()
        }

        binding.btnWizardPairingDismiss.setOnClickListener {
            PairingStore.pending = null
            updatePairingBanners()
        }
        binding.btnWizardPairingSend.setOnClickListener {
            saveWizardFields()
            PairingStore.pending?.let { sendPairing(it) } ?: updatePairingBanners()
        }

        // Passo 1
        binding.btnStep1Notif.setOnClickListener { requestNotificationPermissionIfNeeded() }
        binding.btnStep1Battery.setOnClickListener { requestBatteryExemption() }

        // Passo 2 (cartoes de provedor)
        binding.cardProviderDuckDns.setOnClickListener { selectProvider(DnsProvider.DUCKDNS) }
        binding.cardProviderCloudflare.setOnClickListener { selectProvider(DnsProvider.CLOUDFLARE) }
        binding.cardProviderManual.setOnClickListener { selectProvider(DnsProvider.MANUAL) }

        // Passo 3 (configuracao DNS + guia + link externo)
        binding.btnOpenDnsPortal.setOnClickListener { openDnsProviderPortal() }

        binding.wizEditDomain.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                step3DnsTestedOk = false
                updateStep3DomainPreview()
            }
        })

        binding.wizEditDnsToken.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                step3DnsTestedOk = false
            }
        })

        binding.btnStep3TestDns.setOnClickListener { testDnsConnectionInStep3() }

        // Passo 4 (certificado HTTPS)
        binding.btnStep4IssueCert.setOnClickListener {
            val cfg = saveWizardFields()
            if (cfg.normalizedDomain().isBlank()) {
                Toast.makeText(this, "Volte ao passo anterior e informe o dominio.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            WorkerService.issueCert(this)
        }
        binding.btnStep4ImportFullchain.setOnClickListener { pickFullchainLauncher.launch(arrayOf("*/*")) }
        binding.btnStep4ImportPrivkey.setOnClickListener { pickPrivkeyLauncher.launch(arrayOf("*/*")) }

        // Passo 5 (checklist Tudo Verde + link Tesla)
        binding.btnStep5Hotspot.setOnClickListener { openHotspotSettings() }
        binding.btnStep5SyncDns.setOnClickListener {
            saveWizardFields()
            WorkerService.syncDns(this)
        }
        binding.btnStep5StartWorker.setOnClickListener { toggleStartStopWorker() }
        binding.btnStep5TestHealth.setOnClickListener { testHttpsHealth() }
        binding.btnStep5CopyLink.setOnClickListener { copyTeslaMagicLink() }
        binding.btnStep5ShareLink.setOnClickListener { shareTeslaMagicLink() }
        binding.wizSwitchAutoStart.setOnCheckedChangeListener { _, _ -> saveWizardFields() }
    }

    private fun handleWizardNext() {
        when (currentStep) {
            1 -> goToStep(2)
            2 -> {
                saveWizardFields()
                goToStep(3)
            }
            3 -> {
                val cfg = saveWizardFields()
                if (cfg.normalizedDomain().isBlank()) {
                    Toast.makeText(this, "Informe o seu dominio antes de continuar.", Toast.LENGTH_LONG).show()
                    return
                }
                if (selectedProvider != DnsProvider.MANUAL && cfg.dnsApiToken.isBlank()) {
                    Toast.makeText(this, "Cole o token do provedor DNS antes de continuar.", Toast.LENGTH_LONG).show()
                    return
                }
                goToStep(4)
            }
            4 -> {
                val cfg = saveWizardFields()
                val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
                if (!cert.valid || !cert.matchesDomain) {
                    MaterialAlertDialogBuilder(this)
                        .setTitle("Certificado ainda nao esta pronto")
                        .setMessage(
                            "O navegador do Tesla precisa de um certificado HTTPS valido para este dominio. " +
                                "Recomendamos emitir ou importar o certificado agora antes de avancar."
                        )
                        .setPositiveButton("Ficar e emitir", null)
                        .setNegativeButton("Avancar mesmo assim") { _, _ -> goToStep(5) }
                        .show()
                    return
                }
                goToStep(5)
            }
            5 -> {
                saveWizardFields(markCompleted = true)
                Toast.makeText(this, "Configuracao concluida!", Toast.LENGTH_SHORT).show()
                showDashboard()
                PairingStore.pending?.let { pending ->
                    if (!pending.isExpired()) sendPairing(pending) else PairingStore.pending = null
                }
            }
        }
    }

    private fun selectProvider(provider: DnsProvider) {
        if (selectedProvider != provider) {
            selectedProvider = provider
            step3DnsTestedOk = false
        }
        updateProviderCardsUi()
    }

    private fun updateProviderCardsUi() {
        val activeColor = ContextCompat.getColor(this, R.color.accent_blue)
        val idleColor = ContextCompat.getColor(this, R.color.border_subtle)
        val dp = resources.displayMetrics.density

        fun styleCard(card: MaterialCardView, selected: Boolean) {
            card.strokeColor = if (selected) activeColor else idleColor
            card.strokeWidth = ((if (selected) 2 else 1) * dp).toInt()
        }

        styleCard(binding.cardProviderDuckDns, selectedProvider == DnsProvider.DUCKDNS)
        styleCard(binding.cardProviderCloudflare, selectedProvider == DnsProvider.CLOUDFLARE)
        styleCard(binding.cardProviderManual, selectedProvider == DnsProvider.MANUAL)
    }

    private fun updateStep1PermissionCards() {
        val notifOk = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS,
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        binding.dotStep1Notif.setBackgroundResource(
            if (notifOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtStep1NotifStatus.text = if (notifOk) {
            "Permitido! Notificacao de status pronta."
        } else {
            "Toque em Permitir para o Android manter o Worker ativo."
        }
        binding.btnStep1Notif.text = if (notifOk) "OK ✓" else "Permitir"
        binding.btnStep1Notif.isEnabled = !notifOk

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryOk = pm.isIgnoringBatteryOptimizations(packageName)
        binding.dotStep1Battery.setBackgroundResource(
            if (batteryOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtStep1BatteryStatus.text = if (batteryOk) {
            "Otimizacao desativada! O Worker nao sera morto com a tela apagada."
        } else {
            "Recomendado: evita que o Android pause o Worker no bolso."
        }
        binding.btnStep1Battery.text = if (batteryOk) "OK ✓" else "Liberar"
        binding.btnStep1Battery.isEnabled = !batteryOk
    }

    private fun updateStep3ForProvider() {
        when (selectedProvider) {
            DnsProvider.DUCKDNS -> {
                binding.txtStep3GuideTitle.text = "Como configurar o DuckDNS (1 minuto · gratis)"
                binding.txtStep3GuideBody.text =
                    "1. Toque no botao abaixo para abrir duckdns.org e faca login (Google ou GitHub).\n" +
                        "2. Copie o token exibido no topo da pagina.\n" +
                        "3. Em 'sub domain', crie um nome (ex.: meu-tesla-worker) e clique em 'add domain'.\n" +
                        "4. Volte para este app, cole o dominio e o token abaixo e toque em Testar conexao."
                binding.btnOpenDnsPortal.text = "Abrir duckdns.org ↗"
                binding.wizLayoutDomain.hint = "Subdominio ou dominio (ex.: meu-tesla-worker)"
                binding.wizLayoutDnsToken.visibility = View.VISIBLE
                binding.wizLayoutDnsToken.hint = "DuckDNS Token"
                binding.wizLayoutZoneId.visibility = View.GONE
                binding.btnStep3TestDns.visibility = View.VISIBLE
                binding.layoutStep3TestResult.visibility = View.VISIBLE
            }
            DnsProvider.CLOUDFLARE -> {
                binding.txtStep3GuideTitle.text = "Como configurar a Cloudflare DNS"
                binding.txtStep3GuideBody.text =
                    "1. Toque no botao abaixo para abrir Cloudflare > API Tokens.\n" +
                        "2. Toque em 'Create Token' e escolha o modelo 'Edit zone DNS'.\n" +
                        "3. Em Permissions, deixe 'Zone -> DNS -> Edit' e adicione 'Zone -> Zone -> Read'.\n" +
                        "4. Em Zone Resources, selecione o seu dominio e crie o token.\n" +
                        "5. Volte aqui, cole o subdominio (ex.: cell.seudominio.com) e o token, e teste."
                binding.btnOpenDnsPortal.text = "Abrir Cloudflare API Tokens ↗"
                binding.wizLayoutDomain.hint = "Subdominio completo (ex.: cell.seudominio.com)"
                binding.wizLayoutDnsToken.visibility = View.VISIBLE
                binding.wizLayoutDnsToken.hint = "Cloudflare API Token (Zone:DNS:Edit)"
                binding.wizLayoutZoneId.visibility = View.VISIBLE
                binding.btnStep3TestDns.visibility = View.VISIBLE
                binding.layoutStep3TestResult.visibility = View.VISIBLE
            }
            DnsProvider.MANUAL -> {
                binding.txtStep3GuideTitle.text = "Como configurar no modo Manual"
                binding.txtStep3GuideBody.text =
                    "1. No painel do seu provedor DNS, crie um registro A apontando para o IP local do Hotspot.\n" +
                        "2. Emita o certificado SSL/TLS (fullchain.pem + privkey.pem) via DNS-01 (Certbot ou acme.sh).\n" +
                        "3. Informe o dominio abaixo e importe os dois arquivos PEM no proximo passo."
                binding.btnOpenDnsPortal.text = "Ver documentacao Let's Encrypt DNS-01 ↗"
                binding.wizLayoutDomain.hint = "Dominio do certificado (ex.: cell.seudominio.com)"
                binding.wizLayoutDnsToken.visibility = View.GONE
                binding.wizLayoutZoneId.visibility = View.GONE
                binding.btnStep3TestDns.visibility = View.GONE
                binding.layoutStep3TestResult.visibility = View.GONE
            }
        }
        updateStep3DomainPreview()
        if (!step3DnsTestedOk) {
            binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_gray)
            binding.txtStep3TestStatus.text = "Preencha os campos acima e toque em Testar conexao."
            binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
        }
    }

    private fun updateStep3DomainPreview() {
        val raw = binding.wizEditDomain.text?.toString()?.trim().orEmpty()
        val tempCfg = prefs.load().copy(dnsProvider = selectedProvider, domain = raw)
        val url = tempCfg.publicUrl()
        binding.txtStep3DomainPreview.text = if (url.isNotBlank()) {
            "Endereco final do Worker: $url"
        } else {
            ""
        }
    }

    private fun openDnsProviderPortal() {
        val url = when (selectedProvider) {
            DnsProvider.DUCKDNS -> "https://www.duckdns.org/"
            DnsProvider.CLOUDFLARE -> "https://dash.cloudflare.com/profile/api-tokens"
            DnsProvider.MANUAL -> "https://letsencrypt.org/docs/challenge-types/#dns-01-challenge"
        }
        runCatching {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        }.onFailure {
            Toast.makeText(this, "Abra no navegador: $url", Toast.LENGTH_LONG).show()
        }
    }

    private fun testDnsConnectionInStep3() {
        val cfg = saveWizardFields()
        val domain = cfg.normalizedDomain()
        if (domain.isBlank() || cfg.dnsApiToken.isBlank()) {
            Toast.makeText(this, "Preencha o dominio e o token primeiro.", Toast.LENGTH_SHORT).show()
            return
        }

        binding.btnStep3TestDns.isEnabled = false
        binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_yellow)
        binding.txtStep3TestStatus.text = "Testando conexao com ${selectedProvider.label}..."
        binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this, R.color.text_warn))

        val localIp = WorkerRuntimeState.state.value.detectedIp.ifBlank { null }
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val client = DnsProviderFactory.create(cfg)
                    client.testConnection(domain, localIp) { WorkerRuntimeState.appendLog(it) }
                }
            }
            binding.btnStep3TestDns.isEnabled = true
            result.onSuccess { msg ->
                step3DnsTestedOk = true
                binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_green)
                binding.txtStep3TestStatus.text = msg
                binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.text_success))
                if (!localIp.isNullOrBlank()) {
                    prefs.saveLastSyncedDns(domain, localIp)
                    WorkerRuntimeState.update {
                        it.copy(dnsSyncSummary = "$domain -> $localIp (sincronizado)", dnsSynced = true)
                    }
                }
            }.onFailure { err ->
                step3DnsTestedOk = false
                binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_red)
                binding.txtStep3TestStatus.text = "Falha: ${err.message}"
                binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.text_error))
            }
        }
    }

    private fun updateStep4ForProvider() {
        val isManual = selectedProvider == DnsProvider.MANUAL
        binding.step4AcmeBox.visibility = if (isManual) View.GONE else View.VISIBLE
        binding.step4ManualBox.visibility = if (isManual) View.VISIBLE else View.GONE
        binding.txtStep4Intro.text = if (isManual) {
            "Importe os arquivos fullchain.pem (cadeia do certificado) e privkey.pem (chave privada) gerados para o seu dominio."
        } else {
            "Vamos gerar um certificado HTTPS real da Let's Encrypt para o seu dominio via DNS-01. Nao precisa abrir portas — leva de 30 a 90 segundos."
        }
    }

    // =========================================================================
    // LISTENERS DO DASHBOARD + DIALOGO DE OPCOES AVANCADAS
    // =========================================================================

    private fun setupDashboardListeners() {
        binding.btnDashOpenWizard.setOnClickListener { showWizard(startStep = 1) }
        binding.btnDashAdvanced.setOnClickListener { showAdvancedSettingsDialog() }
        binding.btnDashPairingDismiss.setOnClickListener {
            PairingStore.pending = null
            updatePairingBanners()
        }
        binding.btnDashPairingSend.setOnClickListener {
            PairingStore.pending?.let { sendPairing(it) } ?: updatePairingBanners()
        }
        binding.dashBtnStartStop.setOnClickListener { toggleStartStopWorker() }
        binding.dashBtnHotspot.setOnClickListener { openHotspotSettings() }
        binding.dashBtnSyncDns.setOnClickListener { WorkerService.syncDns(this) }
        binding.dashBtnTestHealth.setOnClickListener { testHttpsHealth() }
        binding.dashBtnCopyLink.setOnClickListener { copyTeslaMagicLink() }
        binding.dashBtnShareLink.setOnClickListener { shareTeslaMagicLink() }
        binding.dashBtnRenewCert.setOnClickListener {
            val cfg = prefs.load()
            if (cfg.dnsProvider == DnsProvider.MANUAL) {
                showWizard(startStep = 4)
            } else {
                WorkerService.issueCert(this)
            }
        }

        binding.dashBtnToggleLogs.setOnClickListener {
            dashLogsExpanded = !dashLogsExpanded
            binding.dashLogsBody.visibility = if (dashLogsExpanded) View.VISIBLE else View.GONE
            binding.dashBtnToggleLogs.text = if (dashLogsExpanded) "Ocultar" else "Mostrar"
        }
        binding.dashBtnClearLogs.setOnClickListener { WorkerRuntimeState.clearLogs() }
        binding.dashBtnCopyLogs.setOnClickListener {
            val all = WorkerRuntimeState.state.value.logs.joinToString("\n")
            copyToClipboard("Tesla Worker Logs", all)
            Toast.makeText(this, "Logs copiados.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showAdvancedSettingsDialog() {
        val dlgBinding = DialogAdvancedSettingsBinding.inflate(LayoutInflater.from(this))
        val cfg = prefs.load()

        dlgBinding.advEditPort.setText(cfg.port.toString())
        dlgBinding.advEditWorkerToken.setText(cfg.workerToken)
        dlgBinding.advEditManualIp.setText(cfg.manualIpOverride)
        dlgBinding.advSwitchAutoSyncDns.isChecked = cfg.autoSyncDns
        dlgBinding.advSwitchAutoRenewCert.isChecked = cfg.autoRenewCert
        dlgBinding.advSwitchAutoStart.isChecked = cfg.autoStartOnLaunch
        dlgBinding.advSwitchAccessLog.isChecked = cfg.accessLog
        dlgBinding.advSwitchStaging.isChecked = cfg.useStaging

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val ignoring = pm.isIgnoringBatteryOptimizations(packageName)
        dlgBinding.advBtnBatteryOpt.text = if (ignoring) {
            "Otimizacao de bateria: Desativada (OK)"
        } else {
            "Desativar otimizacao de bateria"
        }
        dlgBinding.advBtnBatteryOpt.isEnabled = !ignoring
        dlgBinding.advBtnBatteryOpt.setOnClickListener { requestBatteryExemption() }

        dlgBinding.advBtnGenerateToken.setOnClickListener {
            dlgBinding.advEditWorkerToken.setText(WorkerPrefs.generateStrongToken())
            Toast.makeText(this, "Novo token gerado (toque em Salvar).", Toast.LENGTH_SHORT).show()
        }

        MaterialAlertDialogBuilder(this)
            .setTitle("Opcoes avancadas")
            .setView(dlgBinding.root)
            .setNegativeButton("Cancelar", null)
            .setPositiveButton("Salvar") { _, _ ->
                val portNum = dlgBinding.advEditPort.text?.toString()?.trim()?.toIntOrNull() ?: cfg.port
                val tok = dlgBinding.advEditWorkerToken.text?.toString()?.trim().orEmpty()
                if (tok.length < 16) {
                    Toast.makeText(this, "WORKER_TOKEN precisa ter ao menos 16 caracteres.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                val updated = cfg.copy(
                    port = portNum.coerceIn(1024, 65535),
                    workerToken = tok,
                    manualIpOverride = dlgBinding.advEditManualIp.text?.toString()?.trim().orEmpty(),
                    autoSyncDns = dlgBinding.advSwitchAutoSyncDns.isChecked,
                    autoRenewCert = dlgBinding.advSwitchAutoRenewCert.isChecked,
                    autoStartOnLaunch = dlgBinding.advSwitchAutoStart.isChecked,
                    accessLog = dlgBinding.advSwitchAccessLog.isChecked,
                    useStaging = dlgBinding.advSwitchStaging.isChecked,
                )
                prefs.save(updated)
                refreshLocalDiagnostics()
                Toast.makeText(this, "Opcoes salvas.", Toast.LENGTH_SHORT).show()
            }
            .show()
    }

    // =========================================================================
    // RENDERIZACAO REATIVA ("TUDO VERDE!")
    // =========================================================================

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
        val urlText = snap.publicUrl.ifBlank { cfg.publicUrl().ifBlank { "Configure um dominio" } }
        val cert = snap.certStatus ?: CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)

        val certOk = cert.exists && cert.valid && cert.matchesDomain && !cert.isStaging
        val hotspotOk = snap.detectedIp.isNotBlank()
        val dnsOk = snap.dnsSynced || (cfg.dnsProvider == DnsProvider.MANUAL && domain.isNotBlank())
        val workerOk = snap.status == WorkerRunStatus.RUNNING
        val healthOk = snap.lastHealthOk && workerOk
        val allGreen = hotspotOk && dnsOk && certOk && workerOk && healthOk

        val hotspotText = if (hotspotOk) {
            val tag = if (snap.isHotspotInterface) "Hotspot" else "Wi-Fi local"
            "${snap.detectedIp} (${snap.detectedInterface} · $tag)"
        } else {
            "Ligue o Hotspot Wi-Fi do Android"
        }

        val logsText = if (snap.logs.isEmpty()) {
            "Sem logs ainda."
        } else {
            snap.logs.joinToString("\n")
        }

        // --- Atualiza Passo 4 (Certificado) ---
        val certIssuing = snap.busyAction?.contains("certificado", ignoreCase = true) == true
        binding.step4CertProgress.visibility = if (certIssuing) View.VISIBLE else View.GONE
        binding.btnStep4IssueCert.isEnabled = !certIssuing
        binding.txtStep4CertStatus.text = if (certIssuing) snap.busyAction else cert.formatSummary(domain)

        val certDotRes = when {
            certIssuing -> R.drawable.bg_dot_yellow
            certOk -> R.drawable.bg_dot_green
            cert.exists && (!cert.valid || cert.isStaging) -> R.drawable.bg_dot_red
            else -> R.drawable.bg_dot_yellow
        }
        binding.dotStep4Cert.setBackgroundResource(certDotRes)
        binding.txtStep4CertTitle.text = when {
            certIssuing -> "Emitindo certificado Let's Encrypt..."
            certOk -> "Certificado HTTPS valido! ✓"
            cert.exists && cert.isStaging -> "Certificado Staging (use Producao p/ o carro)"
            else -> "Certificado HTTPS pendente"
        }
        binding.btnStep4IssueCert.text = if (certOk) {
            "Renovar Certificado HTTPS"
        } else {
            "Emitir Certificado HTTPS agora"
        }
        binding.txtStep4Logs.text = logsText
        binding.scrollStep4Logs.post { binding.scrollStep4Logs.fullScroll(View.FOCUS_DOWN) }

        // --- Atualiza Passo 5 (Checklist Tudo Verde) ---
        binding.bannerStep5AllGreen.visibility = if (allGreen) View.VISIBLE else View.GONE
        binding.dotCheckHotspot.setBackgroundResource(
            if (hotspotOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtCheckHotspot.text = hotspotText

        binding.dotCheckDns.setBackgroundResource(
            if (dnsOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtCheckDns.text = snap.dnsSyncSummary

        binding.dotCheckWorker.setBackgroundResource(
            when (snap.status) {
                WorkerRunStatus.RUNNING -> R.drawable.bg_dot_green
                WorkerRunStatus.STARTING -> R.drawable.bg_dot_yellow
                WorkerRunStatus.ERROR -> R.drawable.bg_dot_red
                WorkerRunStatus.STOPPED -> R.drawable.bg_dot_gray
            },
        )
        binding.txtCheckWorker.text = snap.busyAction ?: snap.statusDetail
        binding.btnStep5StartWorker.text = if (workerOk || snap.status == WorkerRunStatus.STARTING) "Parar" else "Iniciar"

        binding.dotCheckHealth.setBackgroundResource(
            when {
                healthOk -> R.drawable.bg_dot_green
                snap.lastHealthDetail.startsWith("Falha") -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            },
        )
        binding.txtCheckHealth.text = snap.lastHealthDetail
        binding.txtStep5Url.text = urlText

        // --- Atualiza Dashboard Principal ---
        val (badgeText, badgeColor, startLabel) = when (snap.status) {
            WorkerRunStatus.RUNNING -> Triple("ATIVO (HTTPS)", R.color.status_ok, "Parar Worker")
            WorkerRunStatus.STARTING -> Triple("INICIANDO...", R.color.status_warn, "Cancelar / Parar")
            WorkerRunStatus.ERROR -> Triple("ERRO", R.color.status_error, "Tentar Iniciar Novamente")
            WorkerRunStatus.STOPPED -> Triple("PARADO", R.color.status_muted, "Iniciar Worker HTTPS")
        }
        binding.dashStatusBadge.text = badgeText
        binding.dashStatusBadge.backgroundTintList =
            ColorStateList.valueOf(ContextCompat.getColor(this, badgeColor))
        binding.dashPublicUrl.text = urlText
        binding.dashStatusDetail.text = snap.busyAction ?: snap.statusDetail
        binding.dashAllGreenBanner.visibility =
            if (hotspotOk && dnsOk && certOk && workerOk) View.VISIBLE else View.GONE

        binding.dashDotHotspot.setBackgroundResource(
            if (hotspotOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.dashTxtHotspot.text = hotspotText

        binding.dashDotDns.setBackgroundResource(
            if (dnsOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.dashTxtDns.text = snap.dnsSyncSummary

        binding.dashDotCert.setBackgroundResource(certDotRes)
        binding.dashTxtCert.text = cert.formatSummary(domain)

        binding.dashDotHealth.setBackgroundResource(
            when {
                healthOk -> R.drawable.bg_dot_green
                workerOk -> R.drawable.bg_dot_yellow
                snap.lastHealthDetail.startsWith("Falha") -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            },
        )
        binding.dashTxtHealth.text = if (healthOk) snap.lastHealthDetail else {
            if (workerOk) "Worker ativo — toque em Testar /health" else snap.lastHealthDetail
        }

        binding.dashBtnStartStop.text = startLabel
        val isBusy = snap.busyAction != null && snap.status != WorkerRunStatus.RUNNING
        binding.dashBtnSyncDns.isEnabled = !isBusy
        binding.dashBtnRenewCert.isEnabled = !isBusy

        binding.dashTxtLogs.text = logsText
        if (dashLogsExpanded) {
            binding.dashScrollLogs.post { binding.dashScrollLogs.fullScroll(View.FOCUS_DOWN) }
        }
        updatePairingBanners()
    }

    // =========================================================================
    // ACOES COMPARTILHADAS
    // =========================================================================

    private fun toggleStartStopWorker() {
        val status = WorkerRuntimeState.state.value.status
        if (status == WorkerRunStatus.RUNNING || status == WorkerRunStatus.STARTING) {
            WorkerService.stop(this)
            WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Worker parado") }
            return
        }
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        if (cfg.normalizedDomain().isBlank()) {
            Toast.makeText(this, "Configure um dominio primeiro.", Toast.LENGTH_LONG).show()
            showWizard(startStep = 2)
            return
        }
        if (cfg.workerToken.length < 16) {
            Toast.makeText(this, "WORKER_TOKEN precisa ter ao menos 16 caracteres.", Toast.LENGTH_LONG).show()
            return
        }
        WorkerService.start(this)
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
        val dnsMatchesNow = savedDnsDomain == domain && savedDnsIp.isNotBlank() && (ip.isBlank() || savedDnsIp == ip)
        val dnsFallback = if (savedDnsDomain.isNotBlank() && savedDnsIp.isNotBlank()) {
            "$savedDnsDomain -> $savedDnsIp"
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
                dnsSynced = current.dnsSynced || dnsMatchesNow,
            )
        }
    }

    private fun testHttpsHealth() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val baseUrl = cfg.publicUrl()
        if (baseUrl.isBlank()) {
            Toast.makeText(this, "Configure o dominio primeiro.", Toast.LENGTH_SHORT).show()
            return
        }
        WorkerRuntimeState.appendLog("Testando $baseUrl/health (validando DNS + certificado TLS)...")
        WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Testando $baseUrl/health...") }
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
                        if (code != 200) throw IllegalStateException("HTTP $code: $body")
                        "HTTPS OK (HTTP 200 · TLS valido)"
                    } finally {
                        conn.disconnect()
                    }
                }
            }
            result.onSuccess { msg ->
                WorkerRuntimeState.appendLog("Teste HTTPS OK: $msg")
                WorkerRuntimeState.update { it.copy(lastHealthOk = true, lastHealthDetail = msg) }
                Toast.makeText(this@MainActivity, "Tudo verde! HTTPS OK!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                val detail = "Falha: ${err.message ?: err.javaClass.simpleName}"
                WorkerRuntimeState.appendLog("Teste HTTPS falhou: ${err.javaClass.simpleName}: ${err.message}")
                WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = detail) }
                Toast.makeText(this@MainActivity, detail, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun copyTeslaMagicLink() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val link = cfg.magicLink()
        if (link.isBlank()) {
            Toast.makeText(this, "Configure dominio e token primeiro.", Toast.LENGTH_SHORT).show()
            return
        }
        copyToClipboard("Tesla Player Worker Link", link)
        Toast.makeText(this, "Link magico do Tesla copiado!", Toast.LENGTH_SHORT).show()
    }

    private fun shareTeslaMagicLink() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val link = cfg.magicLink()
        if (link.isBlank()) {
            Toast.makeText(this, "Configure dominio e token primeiro.", Toast.LENGTH_SHORT).show()
            return
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "Tesla Player - Link do Worker")
            putExtra(Intent.EXTRA_TEXT, link)
        }
        startActivity(Intent.createChooser(intent, "Compartilhar link do Tesla Player"))
    }

    // =========================================================================
    // PAREAMENTO POR QR CODE COM O TESLA
    // =========================================================================

    private fun updatePairingBanners() {
        val pending = PairingStore.pending
        if (pending == null || pending.isExpired()) {
            if (pending != null) PairingStore.pending = null
            binding.bannerWizardPairing.visibility = View.GONE
            binding.bannerDashPairing.visibility = View.GONE
            return
        }

        val cfg = prefs.load()
        val ready = cfg.publicUrl().isNotBlank() && cfg.workerToken.trim().length >= 16

        binding.bannerWizardPairing.visibility = View.VISIBLE
        binding.btnWizardPairingSend.visibility = if (ready) View.VISIBLE else View.GONE
        binding.txtWizardPairingDetail.text = if (ready) {
            "Endereco pronto (${cfg.publicUrl()}). Toque em Enviar ou conclua o assistente para enviar ao carro."
        } else {
            "Conclua o assistente (dominio + certificado). Ao tocar em Concluir, enviaremos automaticamente para o carro."
        }

        binding.bannerDashPairing.visibility = View.VISIBLE
        binding.btnDashPairingSend.visibility = if (ready) View.VISIBLE else View.GONE
        binding.txtDashPairingDetail.text = if (ready) {
            "Toque em Enviar p/ Tesla para mandar ${cfg.publicUrl()} + token criptografados para o carro."
        } else {
            "Conclua a configuracao no Assistente para enviar o Worker ao carro."
        }
    }

    private fun handlePairingIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        val data = intent.dataString ?: return
        val req = TeslaPairing.parse(data)
        if (req == null) {
            Toast.makeText(this, "Link de pareamento invalido. Gere um novo QR Code no Tesla.", Toast.LENGTH_LONG).show()
            return
        }
        // Evita reprocessar o mesmo QR (rotacao de tela / reabrir pelo historico).
        if (PairingStore.isConsumed(req.topic)) return
        if (PairingStore.pending?.topic != req.topic) {
            PairingStore.pending = req
            WorkerRuntimeState.appendLog("Pedido de pareamento recebido do Tesla (QR Code).")
        }
        updatePairingBanners()
        promptPairing(PairingStore.pending ?: req)
    }

    private fun promptPairing(req: PairingRequest) {
        if (isFinishing || isDestroyed) return
        val cfg = prefs.load()
        val url = cfg.publicUrl()
        val token = cfg.workerToken.trim()

        if (url.isBlank() || token.length < 16) {
            MaterialAlertDialogBuilder(this)
                .setTitle("O Tesla esta aguardando")
                .setMessage(
                    "Recebemos o QR Code do Tesla, mas o Worker ainda nao esta configurado neste celular.\n\n" +
                        "Conclua o assistente (dominio + certificado). Ao tocar em \"Concluir\" no ultimo passo, " +
                        "a configuracao sera enviada automaticamente para o Tesla.\n\n" +
                        "O QR Code do Tesla vale por 30 minutos.",
                )
                .setPositiveButton("Configurar agora") { _, _ ->
                    if (!isWizardMode) showWizard(startStep = 1)
                }
                .setNegativeButton("Cancelar") { _, _ ->
                    PairingStore.pending = null
                    updatePairingBanners()
                }
                .show()
            return
        }

        val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
        val certOk = cert.exists && cert.valid && cert.matchesDomain && !cert.isStaging
        val certWarning = if (certOk) {
            ""
        } else {
            "\n\n⚠ O certificado HTTPS ainda nao esta valido. O Tesla vai receber a configuracao, " +
                "mas so conecta quando o certificado estiver OK (passo 4 do assistente)."
        }

        MaterialAlertDialogBuilder(this)
            .setTitle("Enviar configuracao para o Tesla?")
            .setMessage(
                "Endereco do Worker:\n$url\n\n" +
                    "O token vai criptografado ponta a ponta: so a tela do Tesla que mostrou o QR consegue ler." +
                    certWarning,
            )
            .setPositiveButton("Enviar para o Tesla") { _, _ -> sendPairing(req) }
            .setNegativeButton("Agora nao", null)
            .show()
    }

    private fun sendPairing(req: PairingRequest) {
        if (req.isExpired()) {
            PairingStore.pending = null
            updatePairingBanners()
            MaterialAlertDialogBuilder(this)
                .setTitle("QR Code expirado")
                .setMessage("No Tesla, toque em \"Novo QR Code\" e leia novamente com a camera do celular.")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        val cfg = prefs.load()
        val url = cfg.publicUrl()
        val token = cfg.workerToken.trim()
        if (url.isBlank() || token.length < 16) {
            promptPairing(req)
            return
        }

        Toast.makeText(this, "Enviando configuracao para o Tesla...", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { TeslaPairing.send(req, url, token) }
            }
            result.onSuccess {
                PairingStore.markConsumed(req.topic)
                PairingStore.pending = null
                updatePairingBanners()
                WorkerRuntimeState.appendLog("Configuracao enviada ao Tesla via QR Code (criptografada).")
                showPairingSuccessDialog()
            }.onFailure { err ->
                WorkerRuntimeState.appendLog("Falha ao enviar pareamento: ${err.javaClass.simpleName}: ${err.message}")
                if (isFinishing || isDestroyed) return@onFailure
                MaterialAlertDialogBuilder(this@MainActivity)
                    .setTitle("Nao foi possivel enviar")
                    .setMessage(
                        "Verifique se o celular tem internet (dados moveis) e tente de novo.\n\n" +
                            "Detalhe: ${err.message ?: err.javaClass.simpleName}",
                    )
                    .setPositiveButton("Tentar de novo") { _, _ -> sendPairing(req) }
                    .setNegativeButton("Cancelar", null)
                    .show()
            }
        }
    }

    private fun showPairingSuccessDialog() {
        if (isFinishing || isDestroyed) return
        val snap = WorkerRuntimeState.state.value
        val workerRunning = snap.status == WorkerRunStatus.RUNNING || snap.status == WorkerRunStatus.STARTING
        val hotspotOn = snap.detectedIp.isNotBlank()
        val next = buildList {
            if (!hotspotOn) add("• Ligue o Hotspot (roteador Wi-Fi) e conecte o Tesla nele.")
            if (!workerRunning) add("• Inicie o Worker neste app.")
        }
        val message = buildString {
            append("O Tesla recebeu o endereco e o token do Worker e ja esta configurado.")
            if (next.isNotEmpty()) {
                append("\n\nFalta pouco para ficar tudo verde:\n")
                append(next.joinToString("\n"))
            }
        }
        val builder = MaterialAlertDialogBuilder(this)
            .setTitle("Enviado para o Tesla ✓")
            .setMessage(message)
        if (!workerRunning) {
            builder.setPositiveButton("Iniciar Worker") { _, _ -> toggleStartStopWorker() }
            builder.setNegativeButton("Fechar", null)
        } else {
            builder.setPositiveButton("OK", null)
        }
        if (!hotspotOn) {
            builder.setNeutralButton("Abrir Hotspot") { _, _ -> openHotspotSettings() }
        }
        builder.show()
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

    companion object {
        private const val TOTAL_STEPS = 5
    }
}
