import java.io.File
import java.net.URI
import java.security.MessageDigest

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

val generatedWorkerPythonDir = layout.buildDirectory.dir("generated/worker-python")
val generatedCloudflaredJniDir = layout.buildDirectory.dir("generated/cloudflared-jni")
val cloudflaredVersion = "2026.12.2"
val includeX8664 = project.findProperty("includeX86_64")?.toString()?.toBoolean() == true

// Reutiliza diretamente o mesmo worker/server.py do Asuswrt-Merlin e do Docker,
// sem manter copia duplicada no repositorio.
val syncWorkerServerPy by tasks.registering(Copy::class) {
    val sourceScript = rootProject.file("../server.py")
    from(sourceScript)
    into(generatedWorkerPythonDir)
    doFirst {
        require(sourceScript.isFile) {
            "worker/server.py nao encontrado em: ${sourceScript.absolutePath}"
        }
    }
}

// Downloads official cloudflared Linux static binary at build time (verified by SHA-256)
// and packages it as jniLibs/<abi>/libcloudflared.so so Android 10+ extracts it to
// nativeLibraryDir with execute permissions (no root required, no 38MB binary in git).
val downloadCloudflaredBinaries by tasks.registering {
    val cacheRoot = rootProject.file(".gradle/cloudflared-cache/$cloudflaredVersion")
    val outDir = generatedCloudflaredJniDir.get().asFile

    val targets = buildList {
        add(
            Triple(
                "arm64-v8a",
                "cloudflared-linux-arm64",
                "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947",
            ),
        )
        if (includeX8664) {
            add(
                Triple(
                    "x86_64",
                    "cloudflared-linux-amd64",
                    "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2",
                ),
            )
        }
    }

    inputs.property("cloudflaredVersion", cloudflaredVersion)
    inputs.property("includeX8664", includeX8664)
    outputs.dir(outDir)

    doLast {
        fun sha256Hex(file: File): String {
            val md = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buf = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    md.update(buf, 0, n)
                }
            }
            return md.digest().joinToString("") { "%02x".format(it) }
        }

        cacheRoot.mkdirs()
        for ((abi, assetName, expectedSha) in targets) {
            val cached = File(cacheRoot, assetName)
            val validCached = cached.isFile && sha256Hex(cached).equals(expectedSha, ignoreCase = true)
            if (!validCached) {
                val url = "https://github.com/cloudflare/cloudflared/releases/download/$cloudflaredVersion/$assetName"
                logger.lifecycle("Downloading $assetName ($cloudflaredVersion) from $url ...")
                val tmp = File(cacheRoot, "$assetName.tmp")
                URI(url).toURL().openStream().use { input ->
                    tmp.outputStream().use { output -> input.copyTo(output) }
                }
                val actualSha = sha256Hex(tmp)
                if (!actualSha.equals(expectedSha, ignoreCase = true)) {
                    tmp.delete()
                    throw GradleException(
                        "SHA-256 mismatch for $assetName: expected $expectedSha, got $actualSha",
                    )
                }
                if (cached.exists()) cached.delete()
                check(tmp.renameTo(cached)) { "Failed to move ${tmp.absolutePath} to ${cached.absolutePath}" }
            }

            val destDir = File(outDir, abi)
            destDir.mkdirs()
            val destFile = File(destDir, "libcloudflared.so")
            if (!destFile.isFile || destFile.length() != cached.length() || !sha256Hex(destFile).equals(expectedSha, ignoreCase = true)) {
                cached.copyTo(destFile, overwrite = true)
            }
            destFile.setExecutable(true, false)
        }
    }
}

android {
    namespace = "com.jvitor83.teslaworker"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.jvitor83.teslaworker"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "1.1.0"

        ndk {
            // Python 3.12 no Chaquopy suporta ABIs 64-bit.
            // arm64-v8a cobre todos os celulares Android modernos; passe -PincludeX86_64=true para emuladores x86_64.
            abiFilters += "arm64-v8a"
            if (includeX8664) {
                abiFilters += "x86_64"
            }
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDir(generatedCloudflaredJniDir)
        }
    }

    packaging {
        jniLibs {
            // Required on Android 10+ so libcloudflared.so is extracted to nativeLibraryDir
            // with execute permission (bypassing W^X noexec on app data dirs).
            useLegacyPackaging = true
        }
    }

    val keystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    signingConfigs {
        if (!keystorePath.isNullOrBlank() && file(keystorePath).isFile) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: ""
                keyAlias = System.getenv("ANDROID_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            val releaseSigning = signingConfigs.findByName("release")
            if (releaseSigning != null) {
                signingConfig = releaseSigning
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
        buildConfig = true
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

chaquopy {
    defaultConfig {
        version = "3.12"
        // Permite sobrescrever via -PchaquopyBuildPython=/caminho/python3.12 se necessario
        val customBuildPython = project.findProperty("chaquopyBuildPython")?.toString()
        if (!customBuildPython.isNullOrBlank()) {
            buildPython(customBuildPython)
        }
    }
    sourceSets {
        getByName("main") {
            srcDir("src/main/python")
            srcDir(generatedWorkerPythonDir.get().asFile)
        }
    }
}

// Garante que worker/server.py seja copiado antes do Chaquopy empacotar os fontes Python.
tasks.matching { it.name.contains("PythonSources") || it.name.contains("Python") && it.name.startsWith("merge") }
    .configureEach {
        dependsOn(syncWorkerServerPy)
    }

// Ensure libcloudflared.so is downloaded before JNI libs are merged into the APK.
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }
    .configureEach {
        dependsOn(downloadCloudflaredBinaries)
    }

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
