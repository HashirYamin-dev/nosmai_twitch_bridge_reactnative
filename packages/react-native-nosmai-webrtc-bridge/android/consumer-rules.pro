# Nosmai calls back from native code.
-keep class com.nosmai.** { *; }
-dontwarn com.nosmai.**
-keepclasseswithmembernames class * { native <methods>; }
