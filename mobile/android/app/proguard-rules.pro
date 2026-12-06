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

# ---- Confi-D --------------------------------------------------------------
# The release build is shrunk (see build.gradle for why). Everything below is
# reached by name rather than by a call R8 can see, so it is kept explicitly
# instead of trusting the defaults to cover it.

# The page calls NativeBridge's methods by name through addJavascriptInterface.
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keep class id.cuanison.pharmacyledger.NativeBridge { *; }

# Capacitor finds plugins and their methods through annotations and reflection.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}
-keep class com.getcapacitor.** { *; }

# The app's own classes are few and small; keeping them whole costs little
# and keeps every manifest component (MainActivity, ApkInstaller,
# UpdatedReceiver, DutyService) and every name a stack trace shows intact.
-keep class id.cuanison.pharmacyledger.** { *; }
