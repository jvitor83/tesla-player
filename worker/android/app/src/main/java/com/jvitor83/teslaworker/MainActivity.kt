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
                WorkerRuntimeState.appendLog("Auto-start enabled: starting worker on app launch...")
                WorkerService.start(this)
            }
        }

        // Skip re-opening the pairing dialog on Activity recreation (e.g. screen rotation).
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
    // WIZARD <-> DASHBOARD NAVIGATION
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
        binding.txtWizardStepCounter.text = "STEP $currentStep OF $TOTAL_STEPS"

        val title = when (currentStep) {
            1 -> "Prepare Android"
            2 -> "Choose DNS Provider"
            3 -> "Configure ${selectedProvider.label}"
            4 -> "HTTPS Certificate (TLS)"
            else -> "All Set & All Green!"
        }
        binding.txtWizardTitle.text = title

        binding.step1Container.visibility = if (currentStep == 1) View.VISIBLE else View.GONE
        binding.step2Container.visibility = if (currentStep == 2) View.VISIBLE else View.GONE
        binding.step3Container.visibility = if (currentStep == 3) View.VISIBLE else View.GONE
        binding.step4Container.visibility = if (currentStep == 4) View.VISIBLE else View.GONE
        binding.step5Container.visibility = if (currentStep == 5) View.VISIBLE else View.GONE

        binding.btnWizardBack.visibility = if (currentStep == 1) View.INVISIBLE else View.VISIBLE
        binding.btnWizardNext.text = when (currentStep) {
            1 -> "Get Started →"
            5 -> "Finish ✓"
            else -> "Next →"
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
    // WIZARD LISTENERS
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

        // Step 1
        binding.btnStep1Notif.setOnClickListener { requestNotificationPermissionIfNeeded() }
        binding.btnStep1Battery.setOnClickListener { requestBatteryExemption() }

        // Step 2 (provider cards)
        binding.cardProviderDuckDns.setOnClickListener { selectProvider(DnsProvider.DUCKDNS) }
        binding.cardProviderCloudflare.setOnClickListener { selectProvider(DnsProvider.CLOUDFLARE) }
        binding.cardProviderManual.setOnClickListener { selectProvider(DnsProvider.MANUAL) }

        // Step 3 (DNS settings + guide + external link)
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

        // Step 4 (HTTPS certificate)
        binding.btnStep4IssueCert.setOnClickListener {
            val cfg = saveWizardFields()
            if (cfg.normalizedDomain().isBlank()) {
                Toast.makeText(this, "Go back to the previous step and enter your domain.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            WorkerService.issueCert(this)
        }
        binding.btnStep4ImportFullchain.setOnClickListener { pickFullchainLauncher.launch(arrayOf("*/*")) }
        binding.btnStep4ImportPrivkey.setOnClickListener { pickPrivkeyLauncher.launch(arrayOf("*/*")) }

        // Step 5 (All Green checklist + Tesla link)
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
                    Toast.makeText(this, "Enter your domain before continuing.", Toast.LENGTH_LONG).show()
                    return
                }
                if (selectedProvider != DnsProvider.MANUAL && cfg.dnsApiToken.isBlank()) {
                    Toast.makeText(this, "Paste your DNS provider token before continuing.", Toast.LENGTH_LONG).show()
                    return
                }
                goToStep(4)
            }
            4 -> {
                val cfg = saveWizardFields()
                val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
                if (!cert.valid || !cert.matchesDomain) {
                    MaterialAlertDialogBuilder(this)
                        .setTitle("Certificate is not ready yet")
                        .setMessage(
                            "The Tesla browser requires a valid HTTPS certificate for this domain. " +
                                "We recommend issuing or importing the certificate now before continuing."
                        )
                        .setPositiveButton("Stay and issue", null)
                        .setNegativeButton("Continue anyway") { _, _ -> goToStep(5) }
                        .show()
                    return
                }
                goToStep(5)
            }
            5 -> {
                saveWizardFields(markCompleted = true)
                Toast.makeText(this, "Setup complete!", Toast.LENGTH_SHORT).show()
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
            "Allowed! Background status notification is ready."
        } else {
            "Tap Allow so Android keeps the Worker running."
        }
        binding.btnStep1Notif.text = if (notifOk) "OK ✓" else "Allow"
        binding.btnStep1Notif.isEnabled = !notifOk

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val batteryOk = pm.isIgnoringBatteryOptimizations(packageName)
        binding.dotStep1Battery.setBackgroundResource(
            if (batteryOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtStep1BatteryStatus.text = if (batteryOk) {
            "Optimization disabled! Android won't kill the Worker when the screen is off."
        } else {
            "Recommended: prevents Android from pausing the Worker in your pocket."
        }
        binding.btnStep1Battery.text = if (batteryOk) "OK ✓" else "Allow"
        binding.btnStep1Battery.isEnabled = !batteryOk
    }

    private fun updateStep3ForProvider() {
        when (selectedProvider) {
            DnsProvider.DUCKDNS -> {
                binding.txtStep3GuideTitle.text = "How to set up DuckDNS (1 minute · free)"
                binding.txtStep3GuideBody.text =
                    "1. Tap the button below to open duckdns.org and sign in (Google or GitHub).\n" +
                        "2. Copy the token shown at the top of the page.\n" +
                        "3. Under 'sub domain', pick a name (e.g. my-tesla-worker) and click 'add domain'.\n" +
                        "4. Come back here, paste your domain and token below, and tap Test Connection."
                binding.btnOpenDnsPortal.text = "Open duckdns.org ↗"
                binding.wizLayoutDomain.hint = "Subdomain or domain (e.g. my-tesla-worker)"
                binding.wizLayoutDnsToken.visibility = View.VISIBLE
                binding.wizLayoutDnsToken.hint = "DuckDNS Token"
                binding.wizLayoutZoneId.visibility = View.GONE
                binding.btnStep3TestDns.visibility = View.VISIBLE
                binding.layoutStep3TestResult.visibility = View.VISIBLE
            }
            DnsProvider.CLOUDFLARE -> {
                binding.txtStep3GuideTitle.text = "How to set up Cloudflare DNS"
                binding.txtStep3GuideBody.text =
                    "1. Tap the button below to open Cloudflare > API Tokens.\n" +
                        "2. Tap 'Create Token' and pick the 'Edit zone DNS' template.\n" +
                        "3. Under Permissions, keep 'Zone -> DNS -> Edit' and add 'Zone -> Zone -> Read'.\n" +
                        "4. Under Zone Resources, select your domain and create the token.\n" +
                        "5. Come back here, paste your subdomain (e.g. phone.yourdomain.com) and token, then test."
                binding.btnOpenDnsPortal.text = "Open Cloudflare API Tokens ↗"
                binding.wizLayoutDomain.hint = "Full subdomain (e.g. phone.yourdomain.com)"
                binding.wizLayoutDnsToken.visibility = View.VISIBLE
                binding.wizLayoutDnsToken.hint = "Cloudflare API Token (Zone:DNS:Edit)"
                binding.wizLayoutZoneId.visibility = View.VISIBLE
                binding.btnStep3TestDns.visibility = View.VISIBLE
                binding.layoutStep3TestResult.visibility = View.VISIBLE
            }
            DnsProvider.MANUAL -> {
                binding.txtStep3GuideTitle.text = "How to set up Manual mode"
                binding.txtStep3GuideBody.text =
                    "1. In your DNS provider panel, create an A record pointing to your Hotspot local IP.\n" +
                        "2. Issue an SSL/TLS certificate (fullchain.pem + privkey.pem) via DNS-01 (Certbot or acme.sh).\n" +
                        "3. Enter the domain below and import both PEM files in the next step."
                binding.btnOpenDnsPortal.text = "Read Let's Encrypt DNS-01 docs ↗"
                binding.wizLayoutDomain.hint = "Certificate domain (e.g. phone.yourdomain.com)"
                binding.wizLayoutDnsToken.visibility = View.GONE
                binding.wizLayoutZoneId.visibility = View.GONE
                binding.btnStep3TestDns.visibility = View.GONE
                binding.layoutStep3TestResult.visibility = View.GONE
            }
        }
        updateStep3DomainPreview()
        if (!step3DnsTestedOk) {
            binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_gray)
            binding.txtStep3TestStatus.text = "Fill in the fields above and tap Test Connection."
            binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
        }
    }

    private fun updateStep3DomainPreview() {
        val raw = binding.wizEditDomain.text?.toString()?.trim().orEmpty()
        val tempCfg = prefs.load().copy(dnsProvider = selectedProvider, domain = raw)
        val url = tempCfg.publicUrl()
        binding.txtStep3DomainPreview.text = if (url.isNotBlank()) {
            "Final Worker URL: $url"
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
            Toast.makeText(this, "Open in browser: $url", Toast.LENGTH_LONG).show()
        }
    }

    private fun testDnsConnectionInStep3() {
        val cfg = saveWizardFields()
        val domain = cfg.normalizedDomain()
        if (domain.isBlank() || cfg.dnsApiToken.isBlank()) {
            Toast.makeText(this, "Fill in the domain and token first.", Toast.LENGTH_SHORT).show()
            return
        }

        binding.btnStep3TestDns.isEnabled = false
        binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_yellow)
        binding.txtStep3TestStatus.text = "Testing connection to ${selectedProvider.label}..."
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
                        it.copy(dnsSyncSummary = "$domain -> $localIp (synced)", dnsSynced = true)
                    }
                }
            }.onFailure { err ->
                step3DnsTestedOk = false
                binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_red)
                binding.txtStep3TestStatus.text = "Failed: ${err.message}"
                binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.text_error))
            }
        }
    }

    private fun updateStep4ForProvider() {
        val isManual = selectedProvider == DnsProvider.MANUAL
        binding.step4AcmeBox.visibility = if (isManual) View.GONE else View.VISIBLE
        binding.step4ManualBox.visibility = if (isManual) View.VISIBLE else View.GONE
        binding.txtStep4Intro.text = if (isManual) {
            "Import the fullchain.pem (certificate chain) and privkey.pem (private key) files generated for your domain."
        } else {
            "We'll issue a real Let's Encrypt HTTPS certificate for your domain via DNS-01. No open ports needed — takes 30 to 90 seconds."
        }
    }

    // =========================================================================
    // DASHBOARD LISTENERS + ADVANCED SETTINGS DIALOG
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
            binding.dashBtnToggleLogs.text = if (dashLogsExpanded) "Hide" else "Show"
        }
        binding.dashBtnClearLogs.setOnClickListener { WorkerRuntimeState.clearLogs() }
        binding.dashBtnCopyLogs.setOnClickListener {
            val all = WorkerRuntimeState.state.value.logs.joinToString("\n")
            copyToClipboard("Tesla Worker Logs", all)
            Toast.makeText(this, "Logs copied.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun showAdvancedSettingsDialog() {
        val dlgBinding = DialogAdvancedSettingsBinding.inflate(LayoutInflater.from(this))
        val cfg = prefs.load()

        dlgBinding.advEditPort.setText(cfg.port.toString())
        dlgBinding.advEditWorkerToken.setText(cfg.workerToken)
        dlgBinding.advEditManualIp.setText(cfg.manualIpOverride)
        dlgBinding.advEditFrontendUrl.setText(
            if (cfg.resolvedFrontendUrl() == WorkerConfig.DEFAULT_FRONTEND_URL) "" else cfg.resolvedFrontendUrl(),
        )
        dlgBinding.advSwitchAutoSyncDns.isChecked = cfg.autoSyncDns
        dlgBinding.advSwitchAutoRenewCert.isChecked = cfg.autoRenewCert
        dlgBinding.advSwitchAutoStart.isChecked = cfg.autoStartOnLaunch
        dlgBinding.advSwitchAccessLog.isChecked = cfg.accessLog
        dlgBinding.advSwitchStaging.isChecked = cfg.useStaging

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val ignoring = pm.isIgnoringBatteryOptimizations(packageName)
        dlgBinding.advBtnBatteryOpt.text = if (ignoring) {
            "Battery optimization: Disabled (OK)"
        } else {
            "Disable battery optimization"
        }
        dlgBinding.advBtnBatteryOpt.isEnabled = !ignoring
        dlgBinding.advBtnBatteryOpt.setOnClickListener { requestBatteryExemption() }

        dlgBinding.advBtnGenerateToken.setOnClickListener {
            dlgBinding.advEditWorkerToken.setText(WorkerPrefs.generateStrongToken())
            Toast.makeText(this, "New token generated (tap Save).", Toast.LENGTH_SHORT).show()
        }

        MaterialAlertDialogBuilder(this)
            .setTitle("Advanced Settings")
            .setView(dlgBinding.root)
            .setNegativeButton("Cancel", null)
            .setPositiveButton("Save") { _, _ ->
                val portNum = dlgBinding.advEditPort.text?.toString()?.trim()?.toIntOrNull() ?: cfg.port
                val tok = dlgBinding.advEditWorkerToken.text?.toString()?.trim().orEmpty()
                if (tok.length < 16) {
                    Toast.makeText(this, "WORKER_TOKEN must be at least 16 characters long.", Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                val rawFrontend = dlgBinding.advEditFrontendUrl.text?.toString()?.trim().orEmpty()
                val updated = cfg.copy(
                    port = portNum.coerceIn(1024, 65535),
                    workerToken = tok,
                    manualIpOverride = dlgBinding.advEditManualIp.text?.toString()?.trim().orEmpty(),
                    frontendUrl = rawFrontend.ifBlank { WorkerConfig.DEFAULT_FRONTEND_URL },
                    autoSyncDns = dlgBinding.advSwitchAutoSyncDns.isChecked,
                    autoRenewCert = dlgBinding.advSwitchAutoRenewCert.isChecked,
                    autoStartOnLaunch = dlgBinding.advSwitchAutoStart.isChecked,
                    accessLog = dlgBinding.advSwitchAccessLog.isChecked,
                    useStaging = dlgBinding.advSwitchStaging.isChecked,
                )
                prefs.save(updated)
                refreshLocalDiagnostics()
                Toast.makeText(this, "Settings saved.", Toast.LENGTH_SHORT).show()
            }
            .show()
    }

    // =========================================================================
    // REACTIVE RENDERING ("ALL GREEN!")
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
        val urlText = snap.publicUrl.ifBlank { cfg.publicUrl().ifBlank { "Configure a domain" } }
        val cert = snap.certStatus ?: CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)

        val certOk = cert.exists && cert.valid && cert.matchesDomain && !cert.isStaging
        val hotspotOk = snap.detectedIp.isNotBlank()
        val dnsOk = snap.dnsSynced || (cfg.dnsProvider == DnsProvider.MANUAL && domain.isNotBlank())
        val workerOk = snap.status == WorkerRunStatus.RUNNING
        val healthOk = snap.lastHealthOk && workerOk
        val allGreen = hotspotOk && dnsOk && certOk && workerOk && healthOk

        val hotspotText = if (hotspotOk) {
            val tag = if (snap.isHotspotInterface) "Hotspot" else "Local Wi-Fi"
            "${snap.detectedIp} (${snap.detectedInterface} · $tag)"
        } else {
            "Turn on Android Wi-Fi Hotspot"
        }

        val logsText = if (snap.logs.isEmpty()) {
            "No logs yet."
        } else {
            snap.logs.joinToString("\n")
        }

        // --- Update Step 4 (Certificate) ---
        val certIssuing = snap.busyAction?.contains("certificate", ignoreCase = true) == true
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
            certIssuing -> "Issuing Let's Encrypt certificate..."
            certOk -> "Valid HTTPS certificate! ✓"
            cert.exists && cert.isStaging -> "Staging certificate (use Production for the car)"
            else -> "HTTPS certificate pending"
        }
        binding.btnStep4IssueCert.text = if (certOk) {
            "Renew HTTPS Certificate"
        } else {
            "Issue HTTPS Certificate Now"
        }
        binding.txtStep4Logs.text = logsText
        binding.scrollStep4Logs.post { binding.scrollStep4Logs.fullScroll(View.FOCUS_DOWN) }

        // --- Update Step 5 (All Green Checklist) ---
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
        binding.btnStep5StartWorker.text = if (workerOk || snap.status == WorkerRunStatus.STARTING) "Stop" else "Start"

        binding.dotCheckHealth.setBackgroundResource(
            when {
                healthOk -> R.drawable.bg_dot_green
                snap.lastHealthDetail.startsWith("Failed") -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            },
        )
        binding.txtCheckHealth.text = snap.lastHealthDetail
        binding.txtStep5Url.text = urlText

        // --- Update Main Dashboard ---
        val (badgeText, badgeColor, startLabel) = when (snap.status) {
            WorkerRunStatus.RUNNING -> Triple("ACTIVE (HTTPS)", R.color.status_ok, "Stop Worker")
            WorkerRunStatus.STARTING -> Triple("STARTING...", R.color.status_warn, "Cancel / Stop")
            WorkerRunStatus.ERROR -> Triple("ERROR", R.color.status_error, "Retry Start")
            WorkerRunStatus.STOPPED -> Triple("STOPPED", R.color.status_muted, "Start HTTPS Worker")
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
                snap.lastHealthDetail.startsWith("Failed") -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            },
        )
        binding.dashTxtHealth.text = if (healthOk) snap.lastHealthDetail else {
            if (workerOk) "Worker running — tap Test /health" else snap.lastHealthDetail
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
    // SHARED ACTIONS
    // =========================================================================

    private fun toggleStartStopWorker() {
        val status = WorkerRuntimeState.state.value.status
        if (status == WorkerRunStatus.RUNNING || status == WorkerRunStatus.STARTING) {
            WorkerService.stop(this)
            WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Worker stopped") }
            return
        }
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        if (cfg.normalizedDomain().isBlank()) {
            Toast.makeText(this, "Configure a domain first.", Toast.LENGTH_LONG).show()
            showWizard(startStep = 2)
            return
        }
        if (cfg.workerToken.length < 16) {
            Toast.makeText(this, "WORKER_TOKEN must be at least 16 characters long.", Toast.LENGTH_LONG).show()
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
            "Not synced yet"
        }

        WorkerRuntimeState.update { current ->
            current.copy(
                publicUrl = cfg.publicUrl(),
                detectedIp = ip,
                detectedInterface = iface,
                isHotspotInterface = isHotspot,
                allInterfacesSummary = det.summary(),
                certStatus = cert,
                dnsSyncSummary = if (current.dnsSyncSummary == "Not synced yet") dnsFallback else current.dnsSyncSummary,
                dnsSynced = current.dnsSynced || dnsMatchesNow,
            )
        }
    }

    private fun testHttpsHealth() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val baseUrl = cfg.publicUrl()
        if (baseUrl.isBlank()) {
            Toast.makeText(this, "Configure your domain first.", Toast.LENGTH_SHORT).show()
            return
        }
        WorkerRuntimeState.appendLog("Testing $baseUrl/health (verifying DNS + TLS certificate)...")
        WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Testing $baseUrl/health...") }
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
                        "HTTPS OK (HTTP 200 · valid TLS)"
                    } finally {
                        conn.disconnect()
                    }
                }
            }
            result.onSuccess { msg ->
                WorkerRuntimeState.appendLog("HTTPS test OK: $msg")
                WorkerRuntimeState.update { it.copy(lastHealthOk = true, lastHealthDetail = msg) }
                Toast.makeText(this@MainActivity, "All green! HTTPS OK!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                val detail = "Failed: ${err.message ?: err.javaClass.simpleName}"
                WorkerRuntimeState.appendLog("HTTPS test failed: ${err.javaClass.simpleName}: ${err.message}")
                WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = detail) }
                Toast.makeText(this@MainActivity, detail, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun copyTeslaMagicLink() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val link = cfg.magicLink()
        if (link.isBlank()) {
            Toast.makeText(this, "Configure domain and token first.", Toast.LENGTH_SHORT).show()
            return
        }
        copyToClipboard("Tesla Player Worker Link", link)
        Toast.makeText(this, "Tesla magic link copied!", Toast.LENGTH_SHORT).show()
    }

    private fun shareTeslaMagicLink() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val link = cfg.magicLink()
        if (link.isBlank()) {
            Toast.makeText(this, "Configure domain and token first.", Toast.LENGTH_SHORT).show()
            return
        }
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_SUBJECT, "Tesla Player - Worker Link")
            putExtra(Intent.EXTRA_TEXT, link)
        }
        startActivity(Intent.createChooser(intent, "Share Tesla Player link"))
    }

    // =========================================================================
    // QR CODE PAIRING WITH TESLA PLAYER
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
            "Address ready (${cfg.publicUrl()}). Tap Send or finish the wizard to send to the player."
        } else {
            "Finish the wizard (domain + certificate). When you tap Finish, settings will be sent automatically."
        }

        binding.bannerDashPairing.visibility = View.VISIBLE
        binding.btnDashPairingSend.visibility = if (ready) View.VISIBLE else View.GONE
        binding.txtDashPairingDetail.text = if (ready) {
            "Tap Send to Player to push ${cfg.publicUrl()} + encrypted token."
        } else {
            "Finish setup in the Wizard to send the Worker settings."
        }
    }

    private fun handlePairingIntent(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        val data = intent.dataString ?: return
        val req = TeslaPairing.parse(data)
        if (req == null) {
            Toast.makeText(this, "Invalid pairing link. Generate a new QR code in Tesla Player.", Toast.LENGTH_LONG).show()
            return
        }
        // Avoid reprocessing the same QR (screen rotation / app switcher).
        if (PairingStore.isConsumed(req.topic)) return
        if (PairingStore.pending?.topic != req.topic) {
            PairingStore.pending = req
            WorkerRuntimeState.appendLog("Pairing request received from Tesla Player (QR code).")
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
                .setTitle("Tesla Player is waiting")
                .setMessage(
                    "We received the pairing QR code, but the Worker is not configured on this phone yet.\n\n" +
                        "Complete the setup wizard (domain + certificate). When you tap \"Finish\" on the last step, " +
                        "your settings will be sent automatically.\n\n" +
                        "The QR code stays valid for 30 minutes.",
                )
                .setPositiveButton("Set up now") { _, _ ->
                    if (!isWizardMode) showWizard(startStep = 1)
                }
                .setNegativeButton("Cancel") { _, _ ->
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
            "\n\n⚠ The HTTPS certificate is not valid yet. Tesla Player will receive the settings, " +
                "but will only connect once the certificate is valid (wizard step 4)."
        }

        MaterialAlertDialogBuilder(this)
            .setTitle("Send settings to Tesla Player?")
            .setMessage(
                "Worker address:\n$url\n\n" +
                    "Your token is end-to-end encrypted: only the screen showing the QR code can decrypt it." +
                    certWarning,
            )
            .setPositiveButton("Send to Player") { _, _ -> sendPairing(req) }
            .setNegativeButton("Not now", null)
            .show()
    }

    private fun sendPairing(req: PairingRequest) {
        if (req.isExpired()) {
            PairingStore.pending = null
            updatePairingBanners()
            MaterialAlertDialogBuilder(this)
                .setTitle("QR Code expired")
                .setMessage("In Tesla Player, tap \"New QR code\" and scan it again with your phone camera.")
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

        Toast.makeText(this, "Sending settings to Tesla Player...", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { TeslaPairing.send(req, url, token) }
            }
            result.onSuccess {
                PairingStore.markConsumed(req.topic)
                PairingStore.pending = null
                updatePairingBanners()
                WorkerRuntimeState.appendLog("Settings sent to Tesla Player via QR code (encrypted).")
                showPairingSuccessDialog()
            }.onFailure { err ->
                WorkerRuntimeState.appendLog("Failed to send pairing: ${err.javaClass.simpleName}: ${err.message}")
                if (isFinishing || isDestroyed) return@onFailure
                MaterialAlertDialogBuilder(this@MainActivity)
                    .setTitle("Could not send")
                    .setMessage(
                        "Make sure your phone has internet access and the QR code is still open on the player screen, then try again.\n\n" +
                            "Details: ${err.message ?: err.javaClass.simpleName}",
                    )
                    .setPositiveButton("Retry") { _, _ -> sendPairing(req) }
                    .setNegativeButton("Cancel", null)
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
            if (!hotspotOn) add("• Turn on Mobile Hotspot and connect your Tesla Wi-Fi to it.")
            if (!workerRunning) add("• Start the Worker in this app.")
        }
        val message = buildString {
            append("Tesla Player received your Worker address and token and is now configured.")
            if (next.isNotEmpty()) {
                append("\n\nAlmost ready for all green:\n")
                append(next.joinToString("\n"))
            }
        }
        val builder = MaterialAlertDialogBuilder(this)
            .setTitle("Sent to Tesla Player ✓")
            .setMessage(message)
        if (!workerRunning) {
            builder.setPositiveButton("Start Worker") { _, _ -> toggleStartStopWorker() }
            builder.setNegativeButton("Close", null)
        } else {
            builder.setPositiveButton("OK", null)
        }
        if (!hotspotOn) {
            builder.setNeutralButton("Open Hotspot") { _, _ -> openHotspotSettings() }
        }
        builder.show()
    }

    private fun importPemFile(uri: Uri, target: File, label: String) {
        lifecycleScope.launch {
            val res = withContext(Dispatchers.IO) {
                runCatching {
                    val content = contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use {
                        it.readText()
                    } ?: throw IllegalStateException("Could not read the selected file.")
                    if (!content.contains("-----BEGIN ")) {
                        throw IllegalArgumentException("$label does not appear to be in PEM format.")
                    }
                    AcmeCrypto.atomicWriteText(target, content.trim() + "\n")
                    if (label.contains("key")) {
                        target.setReadable(false, false)
                        target.setReadable(true, true)
                    }
                }
            }
            res.onSuccess {
                WorkerRuntimeState.appendLog("$label imported successfully.")
                refreshLocalDiagnostics()
                Toast.makeText(this@MainActivity, "$label imported!", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                WorkerRuntimeState.appendLog("Error importing $label: ${err.message}")
                Toast.makeText(this@MainActivity, "Error: ${err.message}", Toast.LENGTH_LONG).show()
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
        Toast.makeText(this, "Open Settings > Mobile Hotspot manually.", Toast.LENGTH_LONG).show()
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
