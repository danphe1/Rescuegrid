plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.devtools.ksp")
    id("org.jetbrains.kotlin.kapt")
}

android {
    namespace = "org.nepalscouts.rescuer"
    compileSdk = 36

    defaultConfig {
        applicationId = "org.nepalscouts.rescuer"
        minSdk = 24 // The push-to-talk library needs Android 7.
        targetSdk = 36
        versionCode = 2
        versionName = "1.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "PTT_COMMAND_CHANNEL", "\"RescueGrid Command\"")
    }

    // Debug builds talk to staging and install beside the real app. Only a release build talks to the live server.
    buildTypes {
        debug {
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            buildConfigField("String", "TRACKER_API_URL", "\"https://rnfenybrgqhtsxnpouzw.supabase.co/functions/v1/rescue-tracker-api\"")
        }
        release {
            isMinifyEnabled = false
            buildConfigField("String", "TRACKER_API_URL", "\"https://fkxbohbrfotbwmqalzyw.supabase.co/functions/v1/rescue-tracker-api\"")
        }
    }

    buildFeatures { buildConfig = true; viewBinding = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    packaging {
        resources.excludes += setOf("META-INF/AL2.0", "META-INF/LGPL2.1")
        jniLibs.useLegacyPackaging = true
    }
}

kotlin { compilerOptions { jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17 } }

kapt { correctErrorTypes = true }

dependencies {
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.9.1")
    implementation("androidx.work:work-runtime-ktx:2.10.2")
    implementation("androidx.room:room-runtime:2.7.2")
    implementation("androidx.room:room-ktx:2.7.2")
    ksp("androidx.room:room-compiler:2.7.2")
    implementation("com.google.android.gms:play-services-location:21.3.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    implementation("com.zello:sdk:3.0.0")
    // The push-to-talk library fixes this version. Its Gradle plugin needs a newer Android build tool,
    // so the two Hilt classes name their generated base class themselves.
    implementation("com.google.dagger:hilt-android:2.59.2")
    // Hilt must see this class of the push-to-talk library. The app itself does not use Firebase.
    implementation(platform("com.google.firebase:firebase-bom:34.12.0"))
    implementation("com.google.firebase:firebase-messaging")
    // KSP cannot read some nested classes of the push-to-talk library, so Hilt uses the Java processor.
    kapt("com.google.dagger:hilt-android-compiler:2.59.2")

    testImplementation("junit:junit:4.13.2")
}
