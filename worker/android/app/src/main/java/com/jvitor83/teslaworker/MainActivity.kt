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
import android.net.VpnService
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
import java.net.InetAddress
import java.net.URL

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: WorkerPrefs

    private var isWizardMode: Boolean = true
    private var currentStep: Int = 1
    private var selectedProvider: DnsProvider = DnsProvider.CF_QUICK
    private var step3DnsTestedOk: Boolean = false
    private var dashLogsExpanded: Boolean = false
    private var initialAutoStartChecked: Boolean = false
    private var autoSendPairingOnceRunning: Boolean = false
    private var pendingStartAfterVpnConsent: Boolean = false

    private val notificationPermLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) {
        updateStep1PermissionCards()
    }

    private val vpnConsentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        val shouldStart = pendingStartAfterVpnConsent
        pendingStartAfterVpnConsent = false
        if (result.resultCode == RESULT_OK) {
            WorkerRuntimeState.appendLog("Android VPN permission granted.")
            if (shouldStart) {
                WorkerService.start(this)
            }
        } else {
            WorkerRuntimeState.appendLog("Android VPN permission was denied by user.")
            WorkerRuntimeState.update {
                it.copy(
                    vpnActive = false,
                    vpnVirtualIp = "",
                    vpnSummary = "VPN permission denied — tap Start to grant",
                )
            }
            Toast.makeText(
                this,
                "VPN permission is required for Virtual Public IP mode (or turn it off in Options).",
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
        val cfg = prefs.load()
        selectedProvider = cfg.dnsProvider

        setupWizardListeners()
        setupDashboardListeners()
        setupBackNavigation()
        populateWizardFromConfig(cfg)
        observeRuntimeState()
        refreshLocalDiagnostics()

        val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
        val alreadyReady = cfg.setupCompleted && cfg.isConfiguredForStart() &&
            (cfg.dnsProvider.isTunnelMode || cert.valid)
        if (alreadyReady) {
            showDashboard()
        } else {
            showWizard(startStep = 1)
        }

        if (!initialAutoStartChecked) {
            initialAutoStartChecked = true
            if (cfg.autoStartOnLaunch &&
                cfg.isConfiguredForStart() &&
                (cfg.dnsProvider.isTunnelMode || cert.valid) &&
                WorkerRuntimeState.state.value.status == WorkerRunStatus.STOPPED
            ) {
                WorkerRuntimeState.appendLog("Auto-start enabled: starting worker on app launch...")
                startWorkerWithVpnCheck(cfg)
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

    private fun previousWizardStep(fromStep: Int): Int = when (fromStep) {
        5 -> when (selectedProvider) {
            DnsProvider.CF_QUICK -> 2
            DnsProvider.CF_NAMED -> 3
            else -> 4
        }
        else -> (fromStep - 1).coerceAtLeast(1)
    }

    private fun wizardStepsForProvider(): List<Int> = when (selectedProvider) {
        DnsProvider.CF_QUICK -> listOf(1, 2, 5)
        DnsProvider.CF_NAMED -> listOf(1, 2, 3, 5)
        else -> listOf(1, 2, 3, 4, 5)
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (isWizardMode && currentStep > 1) {
                        goToStep(previousWizardStep(currentStep))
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
            if (cfg.setupCompleted || cfg.isConfiguredForStart()) View.VISIBLE else View.GONE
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
        val steps = wizardStepsForProvider()
        val displayIdx = (steps.indexOf(currentStep).takeIf { it >= 0 } ?: 0) + 1
        binding.wizardProgress.max = steps.size
        binding.wizardProgress.progress = displayIdx
        binding.txtWizardStepCounter.text = "STEP $displayIdx OF ${steps.size}"

        val title = when (currentStep) {
            1 -> "Prepare Android"
            2 -> "Choose Connection Mode"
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
        binding.wizEditCfHostname.setText(cfg.cfTunnelHostname)
        binding.wizEditCfToken.setText(cfg.cfTunnelToken)
        binding.wizSwitchVirtualIpVpn.isChecked = cfg.useVirtualIpVpn
        binding.wizEditVirtualIp.setText(cfg.normalizedVirtualPublicIp())
        binding.wizSwitchStaging.isChecked = cfg.useStaging
        binding.wizSwitchAutoStart.isChecked = cfg.autoStartOnLaunch
        updateProviderCardsUi()
        updateStep3DomainPreview()
        updateStep3CfNamedValidation()
        updateStep3VpnUi()
    }

    private fun saveWizardFields(markCompleted: Boolean? = null): WorkerConfig {
        val current = prefs.load()
        val rawCfToken = binding.wizEditCfToken.text?.toString()?.trim().orEmpty()
        val cleanedCfToken = CloudflareTunnelTokenParser.tryParse(rawCfToken)?.rawToken ?: rawCfToken
        val rawVirtualIp = binding.wizEditVirtualIp.text?.toString()?.trim().orEmpty()
        val virtualIpCheck = VirtualIpValidator.validate(rawVirtualIp)
        val savedVirtualIp = if (virtualIpCheck.valid) {
            virtualIpCheck.normalized
        } else {
            current.normalizedVirtualPublicIp()
        }
        val updated = current.copy(
            dnsProvider = selectedProvider,
            domain = binding.wizEditDomain.text?.toString()?.trim().orEmpty(),
            dnsApiToken = binding.wizEditDnsToken.text?.toString()?.trim().orEmpty(),
            cloudflareZoneId = binding.wizEditZoneId.text?.toString()?.trim().orEmpty(),
            acmeEmail = binding.wizEditAcmeEmail.text?.toString()?.trim().orEmpty(),
            cfTunnelToken = cleanedCfToken,
            cfTunnelHostname = binding.wizEditCfHostname.text?.toString()?.trim().orEmpty(),
            useVirtualIpVpn = binding.wizSwitchVirtualIpVpn.isChecked,
            virtualPublicIp = savedVirtualIp,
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
            goToStep(previousWizardStep(currentStep))
        }

        binding.btnWizardNext.setOnClickListener {
            handleWizardNext()
        }

        binding.btnWizardPairingDismiss.setOnClickListener {
            PairingStore.pending = null
            autoSendPairingOnceRunning = false
            updatePairingBanners()
        }
        binding.btnWizardPairingSend.setOnClickListener {
            saveWizardFields()
            PairingStore.pending?.let { sendPairing(it) } ?: updatePairingBanners()
        }

        // Step 1
        binding.btnStep1Notif.setOnClickListener { requestNotificationPermissionIfNeeded() }
        binding.btnStep1Battery.setOnClickListener { requestBatteryExemption() }

        // Step 2 (connection mode cards)
        binding.cardProviderCfQuick.setOnClickListener { selectProvider(DnsProvider.CF_QUICK) }
        binding.cardProviderCfNamed.setOnClickListener { selectProvider(DnsProvider.CF_NAMED) }
        binding.cardProviderDuckDns.setOnClickListener { selectProvider(DnsProvider.DUCKDNS) }
        binding.cardProviderCloudflare.setOnClickListener { selectProvider(DnsProvider.CLOUDFLARE) }
        binding.cardProviderManual.setOnClickListener { selectProvider(DnsProvider.MANUAL) }

        // Step 3 (Tunnel / DNS settings + guide + external link)
        binding.btnOpenDnsPortal.setOnClickListener { openDnsProviderPortal() }

        binding.wizEditCfHostname.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                updateStep3CfNamedValidation()
            }
        })

        binding.wizEditCfToken.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                updateStep3CfNamedValidation()
            }
        })

        binding.btnStep3PasteCfToken.setOnClickListener { pasteCloudflareTunnelToken() }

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

        binding.wizSwitchVirtualIpVpn.setOnCheckedChangeListener { _, _ ->
            step3DnsTestedOk = false
            updateStep3VpnUi()
            if (selectedProvider == DnsProvider.MANUAL) {
                updateStep3ManualGuideBody()
            }
        }

        binding.wizEditVirtualIp.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                step3DnsTestedOk = false
                updateStep3VpnUi()
                if (selectedProvider == DnsProvider.MANUAL) {
                    updateStep3ManualGuideBody()
                }
            }
        })

        binding.btnStep3TestDns.setOnClickListener { testDnsConnectionInStep3() }

        // Step 4 (HTTPS certificate — Local TLS modes only)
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
                if (selectedProvider.isQuickTunnel) {
                    // Quick Tunnel requires zero DNS or cert configuration — jump straight to Start!
                    goToStep(5)
                } else {
                    goToStep(3)
                }
            }
            3 -> {
                if (selectedProvider.isLocalTlsMode && binding.wizSwitchVirtualIpVpn.isChecked) {
                    val rawIp = binding.wizEditVirtualIp.text?.toString().orEmpty()
                    val ipCheck = VirtualIpValidator.validate(rawIp)
                    if (!ipCheck.valid) {
                        Toast.makeText(this, ipCheck.error ?: "Enter a valid Virtual Public IP.", Toast.LENGTH_LONG).show()
                        return
                    }
                }
                val cfg = saveWizardFields()
                if (selectedProvider.isNamedTunnel) {
                    val parsed = runCatching { CloudflareTunnelTokenParser.parse(cfg.cfTunnelToken) }
                    if (parsed.isFailure) {
                        Toast.makeText(
                            this,
                            parsed.exceptionOrNull()?.message ?: "Paste a valid Cloudflare Tunnel token first.",
                            Toast.LENGTH_LONG,
                        ).show()
                        return
                    }
                    if (cfg.normalizedTunnelHostname().isBlank()) {
                        Toast.makeText(
                            this,
                            "Enter the Public Hostname configured in Cloudflare Zero Trust (e.g. tesla.yourdomain.com).",
                            Toast.LENGTH_LONG,
                        ).show()
                        return
                    }
                    // Cloudflare terminates HTTPS at the edge — skip local certificate step!
                    goToStep(5)
                    return
                }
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
        if (currentStep == 2) {
            val steps = wizardStepsForProvider()
            binding.wizardProgress.max = steps.size
            binding.txtWizardStepCounter.text = "STEP 2 OF ${steps.size}"
        }
    }

    private fun updateProviderCardsUi() {
        val activeColor = ContextCompat.getColor(this, R.color.accent_blue)
        val idleColor = ContextCompat.getColor(this, R.color.border_subtle)
        val dp = resources.displayMetrics.density

        fun styleCard(card: MaterialCardView, selected: Boolean) {
            card.strokeColor = if (selected) activeColor else idleColor
            card.strokeWidth = ((if (selected) 2 else 1) * dp).toInt()
        }

        styleCard(binding.cardProviderCfQuick, selectedProvider == DnsProvider.CF_QUICK)
        styleCard(binding.cardProviderCfNamed, selectedProvider == DnsProvider.CF_NAMED)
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

    private fun updateStep3ManualGuideBody() {
        val useVpn = binding.wizSwitchVirtualIpVpn.isChecked
        val rawIp = binding.wizEditVirtualIp.text?.toString()?.trim().orEmpty()
        val ipLabel = VirtualIpValidator.validate(rawIp).let {
            if (it.valid) it.normalized else VirtualIpValidator.DEFAULT_VIRTUAL_IP
        }
        binding.txtStep3GuideBody.text = if (useVpn) {
            "1. In your DNS provider panel, create an A record pointing to your Virtual Public IP ($ipLabel).\n" +
                "2. Issue an SSL/TLS certificate (fullchain.pem + privkey.pem) via DNS-01 (Certbot or acme.sh).\n" +
                "3. Enter the domain below and import both PEM files in the next step."
        } else {
            "1. In your DNS provider panel, create an A record pointing to your Hotspot local IP.\n" +
                "2. Issue an SSL/TLS certificate (fullchain.pem + privkey.pem) via DNS-01 (Certbot or acme.sh).\n" +
                "3. Enter the domain below and import both PEM files in the next step."
        }
    }

    private fun updateStep3VpnUi() {
        val enabled = binding.wizSwitchVirtualIpVpn.isChecked
        binding.wizLayoutVirtualIp.visibility = if (enabled) View.VISIBLE else View.GONE
        if (!enabled) {
            binding.wizLayoutVirtualIp.error = null
            binding.txtStep3VpnNote.text =
                "Points DNS directly to your phone's private Hotspot IP (10.x / 192.168.x). " +
                    "Works for PC/tablet browsers, but most Tesla firmwares block RFC 1918 private IPs."
            return
        }
        val rawIp = binding.wizEditVirtualIp.text?.toString().orEmpty()
        val check = VirtualIpValidator.validate(rawIp)
        binding.wizLayoutVirtualIp.error = if (rawIp.isBlank() || check.valid) null else check.error
        val ipLabel = if (check.valid) check.normalized else VirtualIpValidator.DEFAULT_VIRTUAL_IP
        binding.txtStep3VpnNote.text =
            "Creates a local-only /32 TUN ($ipLabel) without routing your phone's internet (no 0.0.0.0/0), " +
                "and points your DNS A record to $ipLabel so Tesla doesn't block RFC 1918 IPs. " +
                "Uses Android 14+ Dual-TUN mode (customizable in Options)."
    }

    private fun updateStep3ForProvider() {
        val isCfNamed = selectedProvider == DnsProvider.CF_NAMED
        binding.step3CfNamedBox.visibility = if (isCfNamed) View.VISIBLE else View.GONE
        binding.step3LocalDnsBox.visibility = if (isCfNamed || selectedProvider == DnsProvider.CF_QUICK) View.GONE else View.VISIBLE

        when (selectedProvider) {
            DnsProvider.CF_QUICK -> {
                binding.txtStep3GuideTitle.text = "Cloudflare Quick Tunnel (1-Click)"
                binding.txtStep3GuideBody.text =
                    "No configuration is needed for Quick Tunnel. Tap Next to start your free public HTTPS tunnel!"
                binding.btnOpenDnsPortal.text = "Learn about Cloudflare Tunnels ↗"
            }
            DnsProvider.CF_NAMED -> {
                val localPort = prefs.load().port
                binding.txtStep3GuideTitle.text = "How to set up Cloudflare Tunnel (Fixed URL · free)"
                binding.txtStep3GuideBody.text =
                    "1. Tap below to open Cloudflare Zero Trust (free account + your domain on Cloudflare).\n" +
                        "2. Go to Networks -> Tunnels -> Create a tunnel -> Cloudflared and copy the install command (or token).\n" +
                        "3. Under Public Hostname, add your subdomain (e.g. tesla.yourdomain.com) pointing to:\n" +
                        "   • Service Type: HTTP\n" +
                        "   • URL: 127.0.0.1:$localPort  (use 127.0.0.1, NOT localhost)\n" +
                        "4. Come back here, enter that Public Hostname and paste your token below."
                binding.btnOpenDnsPortal.text = "Open Cloudflare Zero Trust ↗"
                updateStep3CfNamedValidation()
            }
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
                updateStep3ManualGuideBody()
                binding.btnOpenDnsPortal.text = "Read Let's Encrypt DNS-01 docs ↗"
                binding.wizLayoutDomain.hint = "Certificate domain (e.g. phone.yourdomain.com)"
                binding.wizLayoutDnsToken.visibility = View.GONE
                binding.wizLayoutZoneId.visibility = View.GONE
                binding.btnStep3TestDns.visibility = View.GONE
                binding.layoutStep3TestResult.visibility = View.GONE
            }
        }
        updateStep3DomainPreview()
        updateStep3VpnUi()
        if (!step3DnsTestedOk) {
            binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_gray)
            binding.txtStep3TestStatus.text = "Fill in the fields above and tap Test Connection."
            binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
        }
    }

    private fun updateStep3CfNamedValidation() {
        val rawHost = binding.wizEditCfHostname.text?.toString()?.trim().orEmpty()
        val host = CloudflareTunnelTokenParser.normalizeTunnelHostname(rawHost)
        binding.txtStep3CfUrlPreview.text = if (host.isNotEmpty()) {
            "Final Worker URL: https://$host"
        } else {
            ""
        }

        val rawToken = binding.wizEditCfToken.text?.toString()?.trim().orEmpty()
        if (rawToken.isEmpty()) {
            binding.dotStep3CfToken.setBackgroundResource(R.drawable.bg_dot_gray)
            binding.txtStep3CfTokenStatus.text = "Paste your Cloudflare Tunnel token (or full install command) above."
            binding.txtStep3CfTokenStatus.setTextColor(ContextCompat.getColor(this, R.color.text_secondary))
            return
        }
        val parsed = runCatching { CloudflareTunnelTokenParser.parse(rawToken) }
        parsed.onSuccess { token ->
            binding.dotStep3CfToken.setBackgroundResource(R.drawable.bg_dot_green)
            binding.txtStep3CfTokenStatus.text = "Valid Cloudflare token ✓ (Tunnel: ${token.shortTunnelId()})"
            binding.txtStep3CfTokenStatus.setTextColor(ContextCompat.getColor(this, R.color.text_success))
        }.onFailure { err ->
            binding.dotStep3CfToken.setBackgroundResource(R.drawable.bg_dot_red)
            binding.txtStep3CfTokenStatus.text = err.message ?: "Invalid Cloudflare Tunnel token."
            binding.txtStep3CfTokenStatus.setTextColor(ContextCompat.getColor(this, R.color.text_error))
        }
    }

    private fun pasteCloudflareTunnelToken() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val text = cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()?.trim().orEmpty()
        if (text.isEmpty()) {
            Toast.makeText(this, "Clipboard is empty.", Toast.LENGTH_SHORT).show()
            return
        }
        val extracted = CloudflareTunnelTokenParser.tryParse(text)?.rawToken ?: text
        binding.wizEditCfToken.setText(extracted)
        updateStep3CfNamedValidation()
        if (CloudflareTunnelTokenParser.tryParse(extracted) != null) {
            Toast.makeText(this, "Valid Cloudflare Tunnel token extracted!", Toast.LENGTH_SHORT).show()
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
            DnsProvider.CF_QUICK -> "https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/"
            DnsProvider.CF_NAMED -> "https://one.dash.cloudflare.com/"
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
        if (binding.wizSwitchVirtualIpVpn.isChecked) {
            val check = VirtualIpValidator.validate(binding.wizEditVirtualIp.text?.toString().orEmpty())
            if (!check.valid) {
                Toast.makeText(this, check.error ?: "Enter a valid Virtual Public IP first.", Toast.LENGTH_LONG).show()
                return
            }
        }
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

        val hotspotIp = WorkerRuntimeState.state.value.detectedIp
        val targetIp = cfg.effectiveLocalDnsTargetIp(hotspotIp).ifBlank { null }
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val client = DnsProviderFactory.create(cfg)
                    client.testConnection(domain, targetIp) { WorkerRuntimeState.appendLog(it) }
                }
            }
            binding.btnStep3TestDns.isEnabled = true
            result.onSuccess { msg ->
                step3DnsTestedOk = true
                binding.dotStep3Test.setBackgroundResource(R.drawable.bg_dot_green)
                binding.txtStep3TestStatus.text = msg
                binding.txtStep3TestStatus.setTextColor(ContextCompat.getColor(this@MainActivity, R.color.text_success))
                if (!targetIp.isNullOrBlank()) {
                    prefs.saveLastSyncedDns(domain, targetIp)
                    val tag = if (cfg.useVirtualIpVpn) "Virtual IP · synced" else "synced"
                    WorkerRuntimeState.update {
                        it.copy(dnsSyncSummary = "$domain -> $targetIp ($tag)", dnsSynced = true)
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
        dlgBinding.advSwitchVirtualIpVpn.isChecked = cfg.useVirtualIpVpn
        dlgBinding.advEditVirtualIp.setText(cfg.normalizedVirtualPublicIp())
        dlgBinding.advSwitchVpnDualTun.isChecked = cfg.vpnDualTunBypass
        dlgBinding.advSwitchAutoSyncDns.isChecked = cfg.autoSyncDns
        dlgBinding.advSwitchAutoRenewCert.isChecked = cfg.autoRenewCert
        dlgBinding.advSwitchAutoStart.isChecked = cfg.autoStartOnLaunch
        dlgBinding.advSwitchAccessLog.isChecked = cfg.accessLog
        dlgBinding.advSwitchStaging.isChecked = cfg.useStaging

        fun syncAdvVpnVisibility(enabled: Boolean) {
            dlgBinding.advLayoutVirtualIp.visibility = if (enabled) View.VISIBLE else View.GONE
            dlgBinding.advSwitchVpnDualTun.visibility = if (enabled) View.VISIBLE else View.GONE
        }
        syncAdvVpnVisibility(cfg.useVirtualIpVpn)
        dlgBinding.advSwitchVirtualIpVpn.setOnCheckedChangeListener { _, isChecked ->
            syncAdvVpnVisibility(isChecked)
        }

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
                val useVpn = dlgBinding.advSwitchVirtualIpVpn.isChecked
                val rawVirtualIp = dlgBinding.advEditVirtualIp.text?.toString()?.trim().orEmpty()
                val virtualIp = if (useVpn) {
                    val check = VirtualIpValidator.validate(rawVirtualIp)
                    if (!check.valid) {
                        Toast.makeText(this, check.error ?: "Invalid Virtual Public IP.", Toast.LENGTH_LONG).show()
                        return@setPositiveButton
                    }
                    check.normalized
                } else {
                    cfg.normalizedVirtualPublicIp()
                }
                val dualTun = dlgBinding.advSwitchVpnDualTun.isChecked
                val rawFrontend = dlgBinding.advEditFrontendUrl.text?.toString()?.trim().orEmpty()
                val vpnSettingsChanged = useVpn != cfg.useVirtualIpVpn ||
                    virtualIp != cfg.normalizedVirtualPublicIp() ||
                    dualTun != cfg.vpnDualTunBypass
                val updated = cfg.copy(
                    port = portNum.coerceIn(1024, 65535),
                    workerToken = tok,
                    manualIpOverride = dlgBinding.advEditManualIp.text?.toString()?.trim().orEmpty(),
                    useVirtualIpVpn = useVpn,
                    virtualPublicIp = virtualIp,
                    vpnDualTunBypass = dualTun,
                    frontendUrl = rawFrontend.ifBlank { WorkerConfig.DEFAULT_FRONTEND_URL },
                    autoSyncDns = dlgBinding.advSwitchAutoSyncDns.isChecked,
                    autoRenewCert = dlgBinding.advSwitchAutoRenewCert.isChecked,
                    autoStartOnLaunch = dlgBinding.advSwitchAutoStart.isChecked,
                    accessLog = dlgBinding.advSwitchAccessLog.isChecked,
                    useStaging = dlgBinding.advSwitchStaging.isChecked,
                )
                prefs.save(updated)
                populateWizardFromConfig(updated)
                refreshLocalDiagnostics()
                val isRunning = WorkerRuntimeState.state.value.status == WorkerRunStatus.RUNNING
                val toastMsg = if (isRunning && updated.dnsProvider.isLocalTlsMode && vpnSettingsChanged) {
                    "Settings saved. Stop & Start the Worker to apply Virtual IP VPN changes."
                } else {
                    "Settings saved."
                }
                Toast.makeText(this, toastMsg, Toast.LENGTH_LONG).show()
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
        val isTunnel = cfg.dnsProvider.isTunnelMode
        val isQuick = cfg.dnsProvider.isQuickTunnel
        val usesVpn = !isTunnel && cfg.useVirtualIpVpn
        val virtualIp = cfg.normalizedVirtualPublicIp()
        val domain = cfg.normalizedDomain()
        val activeUrl = cfg.activePublicUrl(snap.publicUrl)
        val urlText = when {
            activeUrl.isNotBlank() -> activeUrl
            isQuick -> "Tap Start to generate https://*.trycloudflare.com"
            cfg.dnsProvider.isNamedTunnel -> "Configure Public Hostname in Setup Wizard"
            else -> "Configure a domain"
        }
        val cert = snap.certStatus ?: CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, domain)

        val certOk = isTunnel || (cert.exists && cert.valid && cert.matchesDomain && !cert.isStaging)
        val hotspotOk = snap.detectedIp.isNotBlank()
        val networkOk = isTunnel || hotspotOk
        val dnsOrTunnelOk = if (isTunnel) {
            snap.tunnelConnected && snap.status == WorkerRunStatus.RUNNING
        } else {
            snap.dnsSynced || (cfg.dnsProvider == DnsProvider.MANUAL && domain.isNotBlank())
        }
        val workerOk = snap.status == WorkerRunStatus.RUNNING
        val vpnOk = !usesVpn || (snap.vpnActive && workerOk)
        val healthOk = snap.lastHealthOk && workerOk
        val allGreenStep5 = networkOk && dnsOrTunnelOk && certOk && workerOk && vpnOk && healthOk
        val allGreenDash = networkOk && dnsOrTunnelOk && certOk && workerOk && vpnOk

        val hotspotText = if (isTunnel) {
            if (hotspotOk) {
                val tag = if (snap.isHotspotInterface) "Hotspot" else "Wi-Fi"
                "Phone internet ready ($tag: ${snap.detectedIp})"
            } else {
                "Phone internet ready (Hotspot optional)"
            }
        } else {
            if (hotspotOk) {
                val tag = if (snap.isHotspotInterface) "Hotspot" else "Local Wi-Fi"
                "${snap.detectedIp} (${snap.detectedInterface} · $tag)"
            } else {
                "Turn on Android Wi-Fi Hotspot"
            }
        }

        val logsText = if (snap.logs.isEmpty()) {
            "No logs yet."
        } else {
            snap.logs.joinToString("\n")
        }

        // --- Update Step 4 (Certificate — Local TLS only) ---
        val certIssuing = snap.busyAction?.contains("certificate", ignoreCase = true) == true
        binding.step4CertProgress.visibility = if (certIssuing) View.VISIBLE else View.GONE
        binding.btnStep4IssueCert.isEnabled = !certIssuing
        binding.txtStep4CertStatus.text = if (certIssuing) snap.busyAction else cert.formatSummary(domain)

        val certDotRes = when {
            isTunnel -> R.drawable.bg_dot_green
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
        binding.bannerStep5AllGreen.visibility = if (allGreenStep5) View.VISIBLE else View.GONE
        binding.txtStep5AllGreenBody.text = when {
            isTunnel -> "Cloudflare Tunnel is live over public HTTPS! Open the URL below in your Tesla browser or scan the QR code in Tesla Player."
            usesVpn -> "Hotspot, Virtual IP VPN ($virtualIp/32), DNS, HTTPS certificate, and /health check are all green. Connect Tesla Wi-Fi to your Hotspot and open the URL below!"
            else -> "Hotspot, DNS, HTTPS certificate, and /health check are all green. Scan the QR code in Tesla Player or open the magic link in the car browser!"
        }
        binding.txtStep5ConnectHint.text = when {
            isTunnel -> "Open this public HTTPS URL directly in your Tesla browser (works over car LTE or Hotspot — no private IP block!), or scan the QR code inside Tesla Player:"
            usesVpn -> "Connect your Tesla Wi-Fi to this phone's Hotspot and open this URL directly in the Tesla browser ($virtualIp/32 bypasses Tesla's private IP block):"
            else -> "Open this URL directly in your Tesla browser (Same-Origin avoids local network block). Use the magic link below or scan the QR code inside Tesla Player:"
        }

        binding.txtCheckTitleHotspot.text = if (isTunnel) "1. Internet (Hotspot optional)" else "1. Wi-Fi Hotspot"
        binding.dotCheckHotspot.setBackgroundResource(
            if (networkOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.txtCheckHotspot.text = hotspotText

        binding.txtCheckTitleDns.text = when {
            isTunnel -> "2. Cloudflare Tunnel"
            usesVpn -> "2. DNS pointed to Virtual IP ($virtualIp)"
            else -> "2. DNS pointed to local IP"
        }
        binding.btnStep5SyncDns.visibility = if (isTunnel) View.GONE else View.VISIBLE
        val dnsOrTunnelDotRes = if (isTunnel) {
            when {
                dnsOrTunnelOk -> R.drawable.bg_dot_green
                snap.status == WorkerRunStatus.STARTING -> R.drawable.bg_dot_yellow
                snap.status == WorkerRunStatus.ERROR -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            }
        } else {
            if (dnsOrTunnelOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow
        }
        binding.dotCheckDns.setBackgroundResource(dnsOrTunnelDotRes)
        binding.txtCheckDns.text = if (isTunnel) snap.tunnelSummary else snap.dnsSyncSummary

        binding.txtCheckTitleWorker.text = when {
            isTunnel && isQuick -> "3. Worker + Quick Tunnel"
            isTunnel -> "3. Worker + Fixed Tunnel"
            usesVpn -> "3. HTTPS Worker + Virtual IP VPN"
            else -> "3. HTTPS Worker running"
        }
        val vpnRevokedWhileRunning = usesVpn && workerOk && !snap.vpnActive
        binding.dotCheckWorker.setBackgroundResource(
            when {
                vpnRevokedWhileRunning -> R.drawable.bg_dot_red
                snap.status == WorkerRunStatus.RUNNING -> R.drawable.bg_dot_green
                snap.status == WorkerRunStatus.STARTING -> R.drawable.bg_dot_yellow
                snap.status == WorkerRunStatus.ERROR -> R.drawable.bg_dot_red
                else -> R.drawable.bg_dot_gray
            },
        )
        binding.txtCheckWorker.text = if (vpnRevokedWhileRunning) {
            snap.vpnSummary
        } else {
            snap.busyAction ?: snap.statusDetail
        }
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
        val startStoppedLabel = when {
            isQuick -> "Start Quick Tunnel"
            cfg.dnsProvider.isNamedTunnel -> "Start Cloudflare Tunnel"
            usesVpn -> "Start Worker + Virtual IP VPN"
            else -> "Start HTTPS Worker"
        }
        val (badgeText, badgeColor, startLabel) = when (snap.status) {
            WorkerRunStatus.RUNNING -> when {
                isTunnel -> Triple("TUNNEL ACTIVE", R.color.status_ok, "Stop Tunnel")
                vpnRevokedWhileRunning -> Triple("VPN REVOKED", R.color.status_error, "Stop Worker")
                usesVpn -> Triple("VPN + HTTPS", R.color.status_ok, "Stop Worker")
                else -> Triple("ACTIVE (HTTPS)", R.color.status_ok, "Stop Worker")
            }
            WorkerRunStatus.STARTING -> Triple("STARTING...", R.color.status_warn, "Cancel / Stop")
            WorkerRunStatus.ERROR -> Triple("ERROR", R.color.status_error, "Retry Start")
            WorkerRunStatus.STOPPED -> Triple("STOPPED", R.color.status_muted, startStoppedLabel)
        }
        binding.dashStatusBadge.text = badgeText
        binding.dashStatusBadge.backgroundTintList =
            ColorStateList.valueOf(ContextCompat.getColor(this, badgeColor))
        binding.dashPublicUrl.text = urlText
        binding.dashStatusDetail.text = if (vpnRevokedWhileRunning) {
            snap.vpnSummary
        } else {
            snap.busyAction ?: snap.statusDetail
        }
        binding.dashAllGreenBanner.visibility = if (allGreenDash) View.VISIBLE else View.GONE
        binding.dashAllGreenTitle.text = when {
            isTunnel -> "All green — Cloudflare Tunnel is live!"
            usesVpn -> "All green — Direct Hotspot HTTPS + Virtual IP ($virtualIp)!"
            else -> "All green and running over HTTPS!"
        }
        binding.dashAllGreenBody.text = when {
            isTunnel -> "Open the URL above in your Tesla browser (works on Tesla LTE or Hotspot) or pair via QR code."
            usesVpn -> "Connect your Tesla Wi-Fi to this phone's Hotspot and open the URL above directly in the car browser."
            else -> "Connect your Tesla Wi-Fi to this phone's Hotspot and open Tesla Player."
        }

        binding.dashLabelRow1.text = if (isTunnel) "Network" else "Hotspot"
        binding.dashDotHotspot.setBackgroundResource(
            if (networkOk) R.drawable.bg_dot_green else R.drawable.bg_dot_yellow,
        )
        binding.dashTxtHotspot.text = hotspotText

        binding.dashRowVpn.visibility = if (usesVpn) View.VISIBLE else View.GONE
        if (usesVpn) {
            val vpnDotRes = when {
                snap.vpnActive -> R.drawable.bg_dot_green
                vpnRevokedWhileRunning || snap.vpnSummary.contains("error", ignoreCase = true) ||
                    snap.vpnSummary.contains("revoked", ignoreCase = true) ||
                    snap.vpnSummary.contains("denied", ignoreCase = true) -> R.drawable.bg_dot_red
                snap.status == WorkerRunStatus.STARTING -> R.drawable.bg_dot_yellow
                else -> R.drawable.bg_dot_gray
            }
            binding.dashDotVpn.setBackgroundResource(vpnDotRes)
            val modeTag = if (cfg.vpnDualTunBypass) "Dual-TUN" else "Single-TUN"
            binding.dashTxtVpn.text = when {
                snap.vpnActive -> snap.vpnSummary
                snap.status == WorkerRunStatus.STOPPED && snap.vpnSummary == "Off" ->
                    "Ready ($virtualIp/32 · $modeTag · tap Start)"
                else -> snap.vpnSummary
            }
        }

        binding.dashLabelRow2.text = if (isTunnel) "Tunnel" else "DNS"
        binding.dashDotDns.setBackgroundResource(dnsOrTunnelDotRes)
        binding.dashTxtDns.text = if (isTunnel) snap.tunnelSummary else snap.dnsSyncSummary

        binding.dashLabelRow3.text = if (isTunnel) "TLS" else "Certificate"
        binding.dashDotCert.setBackgroundResource(certDotRes)
        binding.dashTxtCert.text = if (isTunnel) {
            "Cloudflare Edge HTTPS (automatic)"
        } else {
            cert.formatSummary(domain)
        }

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
        binding.dashBtnSyncDns.visibility = if (isTunnel) View.GONE else View.VISIBLE
        binding.dashBtnRenewCert.visibility = if (isTunnel) View.GONE else View.VISIBLE
        binding.dashBtnSyncDns.isEnabled = !isBusy
        binding.dashBtnRenewCert.isEnabled = !isBusy

        binding.dashTxtLogs.text = logsText
        if (dashLogsExpanded) {
            binding.dashScrollLogs.post { binding.dashScrollLogs.fullScroll(View.FOCUS_DOWN) }
        }
        updatePairingBanners()

        // If the user triggered "Start Tunnel & Send" from a QR code while Quick Tunnel was stopped,
        // automatically deliver the fresh public URL + token the moment the tunnel becomes RUNNING.
        if (autoSendPairingOnceRunning && snap.status == WorkerRunStatus.RUNNING && activeUrl.isNotBlank()) {
            autoSendPairingOnceRunning = false
            PairingStore.pending?.let { pending ->
                if (!pending.isExpired()) sendPairing(pending)
            }
        } else if (autoSendPairingOnceRunning && snap.status == WorkerRunStatus.ERROR) {
            autoSendPairingOnceRunning = false
        }
    }

    // =========================================================================
    // SHARED ACTIONS
    // =========================================================================

    private fun startWorkerWithVpnCheck(cfg: WorkerConfig) {
        if (cfg.dnsProvider.isLocalTlsMode && cfg.useVirtualIpVpn) {
            val validation = VirtualIpValidator.validate(cfg.virtualPublicIp)
            if (!validation.valid) {
                Toast.makeText(this, validation.error ?: "Invalid Virtual Public IP.", Toast.LENGTH_LONG).show()
                return
            }
            val vpnIntent = VpnService.prepare(this)
            if (vpnIntent != null) {
                pendingStartAfterVpnConsent = true
                WorkerRuntimeState.appendLog(
                    "Requesting Android VPN permission for Virtual Public IP (${validation.normalized}/32)...",
                )
                vpnConsentLauncher.launch(vpnIntent)
                return
            }
        }
        WorkerService.start(this)
    }

    private fun toggleStartStopWorker() {
        val status = WorkerRuntimeState.state.value.status
        if (status == WorkerRunStatus.RUNNING || status == WorkerRunStatus.STARTING) {
            autoSendPairingOnceRunning = false
            pendingStartAfterVpnConsent = false
            WorkerService.stop(this)
            WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Worker stopped") }
            return
        }
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        if (cfg.workerToken.length < 16) {
            Toast.makeText(this, "WORKER_TOKEN must be at least 16 characters long.", Toast.LENGTH_LONG).show()
            return
        }
        if (!cfg.isConfiguredForStart()) {
            val msg = when (cfg.dnsProvider) {
                DnsProvider.CF_NAMED -> "Paste your Cloudflare Tunnel token first."
                else -> "Configure a domain first."
            }
            Toast.makeText(this, msg, Toast.LENGTH_LONG).show()
            showWizard(startStep = if (cfg.dnsProvider.isNamedTunnel) 3 else 2)
            return
        }
        startWorkerWithVpnCheck(cfg)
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

        val expectedDnsIp = cfg.effectiveLocalDnsTargetIp(ip)
        val savedDnsDomain = prefs.lastSyncedDomain()
        val savedDnsIp = prefs.lastSyncedIp()
        val dnsMatchesNow = savedDnsDomain == domain &&
            savedDnsIp.isNotBlank() &&
            (expectedDnsIp.isBlank() || savedDnsIp == expectedDnsIp)
        val dnsFallback = when {
            savedDnsDomain.isNotBlank() && savedDnsIp.isNotBlank() && dnsMatchesNow ->
                "$savedDnsDomain -> $savedDnsIp"
            savedDnsDomain == domain && savedDnsIp.isNotBlank() && expectedDnsIp.isNotBlank() ->
                "$savedDnsDomain -> $savedDnsIp (tap Sync to update to $expectedDnsIp)"
            else -> "Not synced yet"
        }

        WorkerRuntimeState.update { current ->
            val preserveLiveQuickUrl = cfg.dnsProvider.isQuickTunnel &&
                (current.status == WorkerRunStatus.RUNNING || current.status == WorkerRunStatus.STARTING)
            val nextUrl = if (preserveLiveQuickUrl) current.publicUrl else cfg.publicUrl()
            val nextDnsSummary = if (dnsMatchesNow) {
                if (current.dnsSyncSummary == "Not synced yet") dnsFallback else current.dnsSyncSummary
            } else {
                dnsFallback
            }
            current.copy(
                publicUrl = nextUrl,
                detectedIp = ip,
                detectedInterface = iface,
                isHotspotInterface = isHotspot,
                allInterfacesSummary = det.summary(),
                certStatus = cert,
                dnsSyncSummary = nextDnsSummary,
                dnsSynced = dnsMatchesNow,
            )
        }
    }

    private fun testHttpsHealth() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val baseUrl = cfg.activePublicUrl(WorkerRuntimeState.state.value.publicUrl)
        if (baseUrl.isBlank()) {
            val hint = if (cfg.dnsProvider.isQuickTunnel) {
                "Start the Quick Tunnel first to get its public URL."
            } else {
                "Configure your Public Hostname / domain first."
            }
            Toast.makeText(this, hint, Toast.LENGTH_SHORT).show()
            return
        }
        WorkerRuntimeState.appendLog("Testing $baseUrl/health (verifying HTTPS + worker)...")
        WorkerRuntimeState.update { it.copy(lastHealthOk = false, lastHealthDetail = "Testing $baseUrl/health...") }
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val targetUrl = URL("$baseUrl/health")
                    val resolvedIp = runCatching {
                        InetAddress.getByName(targetUrl.host).hostAddress
                    }.getOrNull().orEmpty()
                    if (resolvedIp.isNotBlank()) {
                        WorkerRuntimeState.appendLog("DNS resolved ${targetUrl.host} -> $resolvedIp")
                    }
                    val conn = (targetUrl.openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 10_000
                        readTimeout = 10_000
                    }
                    try {
                        val code = conn.responseCode
                        val body = (if (code in 200..299) conn.inputStream else conn.errorStream)
                            ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                        if (code != 200) throw IllegalStateException("HTTP $code: $body")
                        if (resolvedIp.isNotBlank()) {
                            "HTTPS OK (HTTP 200 · resolved $resolvedIp)"
                        } else {
                            "HTTPS OK (HTTP 200 · valid TLS)"
                        }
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
        val link = cfg.magicLink(WorkerRuntimeState.state.value.publicUrl)
        if (link.isBlank()) {
            val msg = if (cfg.dnsProvider.isQuickTunnel) {
                "Start the Quick Tunnel first to get its public link."
            } else {
                "Configure domain and token first."
            }
            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
            return
        }
        copyToClipboard("Tesla Player Worker Link", link)
        Toast.makeText(this, "Tesla magic link copied!", Toast.LENGTH_SHORT).show()
    }

    private fun shareTeslaMagicLink() {
        val cfg = if (isWizardMode) saveWizardFields() else prefs.load()
        val link = cfg.magicLink(WorkerRuntimeState.state.value.publicUrl)
        if (link.isBlank()) {
            val msg = if (cfg.dnsProvider.isQuickTunnel) {
                "Start the Quick Tunnel first to get its public link."
            } else {
                "Configure domain and token first."
            }
            Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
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
            autoSendPairingOnceRunning = false
            binding.bannerWizardPairing.visibility = View.GONE
            binding.bannerDashPairing.visibility = View.GONE
            return
        }

        val cfg = prefs.load()
        val activeUrl = cfg.activePublicUrl(WorkerRuntimeState.state.value.publicUrl)
        val ready = activeUrl.isNotBlank() && cfg.workerToken.trim().length >= 16

        binding.bannerWizardPairing.visibility = View.VISIBLE
        binding.btnWizardPairingSend.visibility = if (ready) View.VISIBLE else View.GONE
        binding.txtWizardPairingDetail.text = when {
            ready -> "Address ready ($activeUrl). Tap Send or finish the wizard to send to the player."
            cfg.dnsProvider.isQuickTunnel -> "Start Quick Tunnel on the final step — its URL will be sent to Tesla Player."
            else -> "Finish the wizard. When you tap Finish, settings will be sent automatically."
        }

        binding.bannerDashPairing.visibility = View.VISIBLE
        binding.btnDashPairingSend.visibility = if (ready) View.VISIBLE else View.GONE
        binding.txtDashPairingDetail.text = when {
            ready -> "Tap Send to Player to push $activeUrl + encrypted token."
            cfg.dnsProvider.isQuickTunnel -> "Tap Start Quick Tunnel first to generate a URL, then send to Tesla Player."
            else -> "Finish setup in the Wizard to send the Worker settings."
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
        val url = cfg.activePublicUrl(WorkerRuntimeState.state.value.publicUrl)
        val token = cfg.workerToken.trim()

        if (url.isBlank() || token.length < 16) {
            if (cfg.dnsProvider.isQuickTunnel && token.length >= 16) {
                MaterialAlertDialogBuilder(this)
                    .setTitle("Start Quick Tunnel & pair?")
                    .setMessage(
                        "Quick Tunnel generates a fresh public HTTPS address each time it starts.\n\n" +
                            "Tap \"Start & Send\" to start the tunnel now and automatically send its address + token to Tesla Player.",
                    )
                    .setPositiveButton("Start & Send") { _, _ ->
                        autoSendPairingOnceRunning = true
                        if (isWizardMode) saveWizardFields(markCompleted = true)
                        showDashboard()
                        WorkerService.start(this)
                    }
                    .setNegativeButton("Cancel") { _, _ ->
                        autoSendPairingOnceRunning = false
                        PairingStore.pending = null
                        updatePairingBanners()
                    }
                    .show()
                return
            }
            MaterialAlertDialogBuilder(this)
                .setTitle("Tesla Player is waiting")
                .setMessage(
                    "We received the pairing QR code, but the Worker is not configured on this phone yet.\n\n" +
                        "Complete the setup wizard. When you tap \"Finish\" on the last step, " +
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

        val certWarning = if (cfg.dnsProvider.isTunnelMode) {
            ""
        } else {
            val cert = CertInspector.inspect(prefs.fullchainFile, prefs.privkeyFile, cfg.normalizedDomain())
            val certOk = cert.exists && cert.valid && cert.matchesDomain && !cert.isStaging
            if (certOk) {
                ""
            } else {
                "\n\n⚠ The HTTPS certificate is not valid yet. Tesla Player will receive the settings, " +
                    "but will only connect once the certificate is valid (wizard step 4)."
            }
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
            autoSendPairingOnceRunning = false
            updatePairingBanners()
            MaterialAlertDialogBuilder(this)
                .setTitle("QR Code expired")
                .setMessage("In Tesla Player, tap \"New QR code\" and scan it again with your phone camera.")
                .setPositiveButton("OK", null)
                .show()
            return
        }
        val cfg = prefs.load()
        val url = cfg.activePublicUrl(WorkerRuntimeState.state.value.publicUrl)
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
                autoSendPairingOnceRunning = false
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
        val cfg = prefs.load()
        val snap = WorkerRuntimeState.state.value
        val workerRunning = snap.status == WorkerRunStatus.RUNNING || snap.status == WorkerRunStatus.STARTING
        val hotspotOn = snap.detectedIp.isNotBlank()
        val next = buildList {
            if (cfg.dnsProvider.isLocalTlsMode && !hotspotOn) {
                add("• Turn on Mobile Hotspot and connect your Tesla Wi-Fi to it.")
            }
            if (!workerRunning) {
                add(if (cfg.dnsProvider.isTunnelMode) "• Start the Cloudflare Tunnel in this app." else "• Start the Worker in this app.")
            }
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
        if (cfg.dnsProvider.isLocalTlsMode && !hotspotOn) {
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
