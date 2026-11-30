package com.nosmai.webrtc_bridge

import android.util.Log
import com.nosmai.effect.api.NosmaiSDK
import com.oney.WebRTCModule.EglUtils
import com.oney.WebRTCModule.WebRTCModule

/**
 * Process-wide state of the bridge: the one Nosmai-fed track at a time, and the one-shot EGL share-context registration.
 */
internal object NosmaiWebRTCPump {
    private const val TAG = "NosmaiWebRTCPump"

    /** Share-context registration is process-wide and one-shot: Nosmai consumes the handle when its context is created. */
    private var shareCtxRegistered = false
    private var cachedHandle: Long = 0

    @Volatile var current: NosmaiVideoCapturer? = null
    @Volatile var trackId: String? = null
    @Volatile var lastInitError: String = ""
    @Volatile var rotationDegrees: Int = 0
        set(value) {
            field = value
            current?.rotationDegrees = value
        }

    val isStreaming: Boolean get() = current?.isCapturing() == true

    /**
     * Join the WebRTC engine's EGL share group. MUST run BEFORE Nosmai's GL context exists (before Nosmai initializes),
     * otherwise Nosmai gets a standalone context, its texture ids are meaningless to the encoder, and the remote goes black
     * with NO error anywhere. The context comes from [EglUtils], the root EGL base `react-native-webrtc` creates
     * its PeerConnectionFactory and every SurfaceTextureHelper on.
     */
    @Synchronized
    fun registerShareContext(): Long? {
        if (shareCtxRegistered) return cachedHandle
        return try {
            // Force the native library up first: setAgoraShareContext is a native method.
            System.loadLibrary("nosmai")
            val ctx = EglUtils.getRootEglBaseContext()
            if (ctx == null) {
                Log.e(TAG, "root EglBase context is null")
                return null
            }
            val handle = ctx.nativeEglContext
            // The name is Agora-historical; the native side is generic: it is the share argument to eglCreateContext.
            NosmaiSDK.setAgoraShareContext(handle)
            shareCtxRegistered = true
            cachedHandle = handle
            Log.i(TAG, "EGL share context registered handle=$handle")
            handle
        } catch (t: Throwable) {
            Log.e(TAG, "registerShareContext failed: ${t.message}", t)
            null
        }
    }

    /** Creates the Nosmai-fed track in react-native-webrtc's module and returns its id. */
    fun start(webRTC: WebRTCModule): String? {
        if (isStreaming) stop(webRTC)
        lastInitError = ""
        val controller = NosmaiVideoCaptureController(720, 1280, 30)
        val track = webRTC.createVideoTrack(controller)
        if (track == null) {
            current = null
            return null
        }
        current?.rotationDegrees = rotationDegrees
        trackId = track.id()
        Log.i(TAG, "streaming: track ${track.id()} armed (rotation=$rotationDegrees)")
        return track.id()
    }

    /**
     * Disarm Nosmai at once (synchronously), then release the track in the WebRTC module, which stops the capturer,
     * disposes the helper, the source and the track in the right order. Safe to call twice, and when JavaScript already
     * released the track.
     */
    fun stop(webRTC: WebRTCModule?) {
        val capturer = current
        try { capturer?.stopCapture() } catch (_: Throwable) {}
        val id = trackId
        trackId = null
        if (id != null) {
            try { webRTC?.mediaStreamTrackRelease(id) } catch (t: Throwable) { Log.w(TAG, "track release failed", t) }
        }
        Log.i(TAG, "stopped")
    }
}
