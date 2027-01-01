import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Release signing is supplied from the environment so that secrets and machine
// paths never live in the repository. Without these variables the release
// build stays unsigned (useful for local verification).
val pulseKeystore = System.getenv("PULSE_ANDROID_KEYSTORE")?.takeIf { it.isNotBlank() && file(it).exists() }

android {
    // Android 17 minor API level used by the current AndroidX Compose line.
    compileSdkVersion("android-37.1")
    namespace = "ru.vkplayer.desktop"
    defaultConfig {
        applicationId = "ru.vkplayer.desktop"
        minSdk = 24
        targetSdk = 37
        versionCode = 2100100
        versionName = "2.1.1"
    }
    signingConfigs {
        if (pulseKeystore != null) {
            create("release") {
                storeFile = file(pulseKeystore)
                storePassword = System.getenv("PULSE_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PULSE_ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("PULSE_ANDROID_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            isMinifyEnabled = false
        }
        getByName("release") {
            if (pulseKeystore != null) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "META-INF/*.kotlin_module")
        jniLibs.useLegacyPackaging = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
        freeCompilerArgs.add("-opt-in=kotlin.RequiresOptIn")
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.compose.runtime:runtime")
    implementation("androidx.activity:activity-compose:1.13.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
}

