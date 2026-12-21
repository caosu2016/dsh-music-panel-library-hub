import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Private default connection values for this user's build. They live in the
// git-ignored local.properties and are compiled into this APK only as a
// convenience; source control never contains the password.
val localBuildProperties = Properties()
rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use { localBuildProperties.load(it) }
fun privateBuildValue(name: String): String = localBuildProperties.getProperty(name).orEmpty().trim()
fun quotedBuildValue(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r") + "\""

android {
    namespace = "com.breezeshaw.musiclibrary"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.breezeshaw.musiclibrary"
        minSdk = 29
        targetSdk = 36
        versionCode = 35
        versionName = "0.12.0-poc20"
        buildConfigField("String", "DEFAULT_PC_SERVER", quotedBuildValue(privateBuildValue("shiyinku.pc.server")))
        buildConfigField("String", "DEFAULT_PC_USERNAME", quotedBuildValue(privateBuildValue("shiyinku.pc.username")))
        buildConfigField("String", "DEFAULT_PC_PASSWORD", quotedBuildValue(privateBuildValue("shiyinku.pc.password")))
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
        resources.excludes += setOf("META-INF/{AL2.0,LGPL2.1}", "META-INF/DEPENDENCIES")
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.10.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
    implementation("androidx.core:core-ktx:1.17.0")
    implementation("androidx.media3:media3-exoplayer:1.8.0")
    implementation("androidx.media3:media3-session:1.8.0")
    implementation("androidx.work:work-runtime-ktx:2.10.5")
    implementation("androidx.datastore:datastore-preferences:1.1.7")
    implementation("com.google.zxing:core:3.5.3")
    testImplementation("junit:junit:4.13.2")
    debugImplementation("androidx.compose.ui:ui-tooling")
}
