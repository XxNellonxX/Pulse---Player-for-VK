# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Uncomment this to preserve the line number information for
# debugging stack traces.
#-keepattributes SourceFile,LineNumberTable

# If you keep the line number information, uncomment this to
# hide the original source file name.
#-renamesourcefileattribute SourceFile

# Rust calls these Activity methods through JNI (src-tauri/src/window_present.rs).
# Kotlin never references them directly, so R8 would rename or remove them in
# release builds and every call would fail with NoSuchMethodError.
-keep class ru.vkplayer.desktop.PulseWebActivity { *; }
-keep class ru.vkplayer.desktop.WebviewActivity { *; }
-keep class ru.vkplayer.desktop.YandexWebviewActivity { *; }
