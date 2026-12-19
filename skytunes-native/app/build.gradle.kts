plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

android {
    namespace = "app.skytunes.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.skytunes.android"
        minSdk = 26
        targetSdk = 35
        versionCode = 40
        versionName = "2.0.0-native"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        create("release") {
            val ks = rootProject.file("../android-keystore/skytunes-release.jks")
            storeFile = ks
            storePassword = System.getenv("SKYTUNES_KS_PASS") ?: "skytunes2026"
            keyAlias = System.getenv("SKYTUNES_KEY_ALIAS") ?: "skytunes"
            keyPassword = System.getenv("SKYTUNES_KEY_PASS") ?: "skytunes2026"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            signingConfig = signingConfigs.getByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            signingConfig = signingConfigs.getByName("release")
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
        compose = true
        buildConfig = true
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    sourceSets {
        getByName("main") {
            if (file("/tmp/ytdlp-jni/arm64-v8a").exists()) {
                jniLibs.srcDirs("/tmp/ytdlp-jni")
            }
        }
    }

    testOptions {
        unitTests {
            isReturnDefaultValues = true
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.10.01")
    implementation(composeBom)

    // Core AndroidX & Jetpack Compose Material 3
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.documentfile:documentfile:1.0.1")
    implementation("androidx.palette:palette-ktx:1.0.0")
    implementation("androidx.core:core-splashscreen:1.0.1")

    // Media3 ExoPlayer + MediaSession + OkHttp DataSource (100% Native Playback)
    val media3Version = "1.5.1"
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-session:$media3Version")
    implementation("androidx.media3:media3-datasource-okhttp:$media3Version")
    implementation("androidx.media3:media3-common:$media3Version")

    // Room Local SQLite Database
    val roomVersion = "2.6.1"
    implementation("androidx.room:room-runtime:$roomVersion")
    implementation("androidx.room:room-ktx:$roomVersion")
    ksp("androidx.room:room-compiler:$roomVersion")

    // DataStore Preferences
    implementation("androidx.datastore:datastore-preferences:1.1.1")

    // Coil Native Artwork Loader (Memory + Disk Cache, Row-Sized Thumbnails)
    implementation("io.coil-kt:coil-compose:2.7.0")

    // WorkManager Background Downloads, Conversion & Updates
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    // Networking & Coroutines
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.9.0")

    // Real On-Phone yt-dlp + FFmpeg Converter (youtubedl-android 0.18.1)
    if (file("/tmp/ytdlp-aar/library-0.18.1.aar").exists()) {
        implementation(files(
            "/tmp/ytdlp-aar/library-0.18.1.aar",
            "/tmp/ytdlp-aar/ffmpeg-0.18.1.aar",
            "/tmp/ytdlp-aar/common-0.18.1.aar"
        ))
        implementation("commons-io:commons-io:2.5")
        implementation("org.apache.commons:commons-compress:1.12")
        implementation("com.fasterxml.jackson.core:jackson-databind:2.11.1")
    } else {
        implementation("io.github.junkfood02.youtubedl-android:library:0.18.1")
        implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1")
        implementation("io.github.junkfood02.youtubedl-android:common:0.18.1")
    }

    // Unit Testing (JVM)
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
    testImplementation("org.json:json:20240303")
}
