package com.nosmai.webrtc_bridge

import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.oney.WebRTCModule.WebRTCModule
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * React Native side of the Nosmai ↔ WebRTC bridge. Nosmai owns the camera and the preview; this module only exposes Nosmai's
 * processed frames to WebRTC as a WebRTC video track registered in `react-native-webrtc`. It never captures and
 * never touches the app's peer connection: the app does that.
 */
class NosmaiWebRTCBridgeModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName() = NAME

    private val commands: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "nosmai-webrtc-bridge") }
    private val diagnostics = ProcessDiagnostics()

    // stats(): rates are measured between two samples.
    private var lastSampleMs = 0L
    private var lastIn = 0L
    private var lastSent = 0L

    private fun webRTC(): WebRTCModule? = ctx.getNativeModule(WebRTCModule::class.java)

    private fun run(promise: Promise, block: () -> Any?) {
        commands.execute {
            try {
                promise.resolve(block())
            } catch (t: Throwable) {
                Log.e(TAG, "call failed", t)
                promise.reject("native_error", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    /** Must run before Nosmai initializes (see [NosmaiWebRTCPump.registerShareContext]). */
    @ReactMethod
    fun registerShareContext(promise: Promise) {
        commands.execute {
            val handle = NosmaiWebRTCPump.registerShareContext()
            if (handle == null) promise.reject("SHARE_CTX", "Could not join the WebRTC EGL share group; see logcat NosmaiWebRTCPump")
            else promise.resolve(handle.toDouble())
        }
    }

    @ReactMethod
    fun startStreaming(promise: Promise) {
        commands.execute {
            try {
                val module = webRTC()
                if (module == null) {
                    promise.reject(
                        "START_FAILED",
                        "The react-native-webrtc module is not available. Is react-native-webrtc installed and linked?",
                    )
                    return@execute
                }
                lastSampleMs = 0
                val id = NosmaiWebRTCPump.start(module)
                if (id == null) {
                    val why = NosmaiWebRTCPump.lastInitError.ifEmpty { "see logcat NosmaiVideoCapturer" }
                    promise.reject("START_FAILED", "Could not create the Nosmai video track: $why")
                } else {
                    promise.resolve(Arguments.createMap().apply {
                        putString("trackId", id)
                        putString("label", "nosmai")
                    })
                }
            } catch (t: Throwable) {
                Log.e(TAG, "startStreaming failed", t)
                NosmaiWebRTCPump.stop(webRTC())
                promise.reject("START_FAILED", t.message ?: t.javaClass.simpleName, t)
            }
        }
    }

    @ReactMethod
    fun stopStreaming(promise: Promise) = run(promise) {
        NosmaiWebRTCPump.stop(webRTC())
        null
    }

    @ReactMethod
    fun isStreaming(promise: Promise) = promise.resolve(NosmaiWebRTCPump.isStreaming)

    /** Metadata only: WebRTC rotates at the receiver, so this takes effect on the next frame. */
    @ReactMethod
    fun setRotation(degrees: Double, promise: Promise) {
        NosmaiWebRTCPump.rotationDegrees = degrees.toInt()
        promise.resolve(null)
    }

    @ReactMethod
    fun stats(promise: Promise) = run(promise) {
        val capturer = NosmaiWebRTCPump.current
        val bridge = capturer?.textureBridge
        val now = SystemClock.elapsedRealtime()
        val framesIn = capturer?.framesIn?.get() ?: 0L
        val sent = bridge?.sent?.get() ?: 0L
        val elapsed = if (lastSampleMs == 0L) 0L else now - lastSampleMs
        val inputFps = if (elapsed > 0) (framesIn - lastIn) * 1000.0 / elapsed else 0.0
        val txFps = if (elapsed > 0) (sent - lastSent) * 1000.0 / elapsed else 0.0
        lastSampleMs = now
        lastIn = framesIn
        lastSent = sent
        val process = diagnostics.sample()
        Arguments.createMap().apply {
            putBoolean("streaming", NosmaiWebRTCPump.isStreaming)
            putDouble("framesIn", framesIn.toDouble())
            putDouble("sent", sent.toDouble())
            putDouble("dropped", (bridge?.dropped?.get() ?: 0L).toDouble())
            putDouble("inputFps", inputFps)
            putDouble("txFps", txFps)
            putInt("width", bridge?.lastWidth ?: 0)
            putInt("height", bridge?.lastHeight ?: 0)
            putString("transport", "texture")
            putString("lastError", bridge?.lastError?.takeIf { it.isNotEmpty() } ?: NosmaiWebRTCPump.lastInitError)
            putMap("process", Arguments.createMap().apply {
                for ((key, value) in process) {
                    if (value is Number) putDouble(key, value.toDouble())
                }
            })
        }
    }

    @ReactMethod
    fun version(promise: Promise) = promise.resolve(Arguments.createMap().apply {
        putString("webrtc", "org.jitsi:webrtc (Android ${Build.VERSION.RELEASE})")
    })

    /** Keeps the screen on (no auto-lock) while a live runs: a locked phone stops the camera and the stream. */
    @ReactMethod
    fun setKeepScreenOn(on: Boolean) {
        val activity = ctx.currentActivity ?: return
        activity.runOnUiThread {
            if (on) activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    // NativeEventEmitter protocol: this module emits no events.
    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Double) {}

    /** JS reload or app teardown: never leave a Nosmai callback or a track running. */
    override fun invalidate() {
        try { NosmaiWebRTCPump.stop(webRTC()) } catch (_: Throwable) {}
        commands.shutdown()
        super.invalidate()
    }

    companion object {
        const val NAME = "NosmaiWebRTCBridge"
        private const val TAG = "NosmaiWebRTCBridge"
    }
}
