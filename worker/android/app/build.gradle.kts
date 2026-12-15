plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.chaquo.python")
}

val generatedWorkerPythonDir = layout.buildDirectory.dir("generated/worker-python")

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

android {
    namespace = "com.jvitor83.teslaworker"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.jvitor83.teslaworker"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        ndk {
            // Python 3.12 no Chaquopy suporta ABIs 64-bit.
            // arm64-v8a cobre todos os celulares Android modernos; passe -PincludeX86_64=true para emuladores x86_64.
            abiFilters += "arm64-v8a"
            if (project.findProperty("includeX86_64")?.toString()?.toBoolean() == true) {
                abiFilters += "x86_64"
            }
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

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
