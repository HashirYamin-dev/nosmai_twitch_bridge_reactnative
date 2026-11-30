package com.nosmai.webrtc_bridge

import android.content.Context
import android.util.Log
import com.nosmai.effect.api.NosmaiSDK
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import org.webrtc.CapturerObserver
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoCapturer
import org.webrtc.YuvConverter

/**
 * A WebRTC [VideoCapturer] whose frames come from Nosmai, not from a camera.
 *
 * MODEL: Nosmai owns the camera AND the on-screen preview; WebRTC only encodes and transports. WebRTC must NEVER capture:
 * a second capture path means a second Nosmai pipeline contending for the one GL worker.
 *
 * The WebRTC module creates the source and the [SurfaceTextureHelper] (on the engine's root EGL context, i.e. in the
 * share group Nosmai joined in [NosmaiWebRTCPump.registerShareContext]) and calls [initialize] / [startCapture] /
 * [stopCapture] / [dispose] in that order.
 */
internal class NosmaiVideoCapturer : VideoCapturer {
    private var helper: SurfaceTextureHelper? = null
    private var observer: CapturerObserver? = null
    private var yuvConverter: YuvConverter? = null
    private var bridge: NosmaiTextureBridge? = null

    @Volatile private var armed = false
    @Volatile private var started = false
    private var disposed = false

    /** Frames Nosmai delivered, whether or not they were passed on. */
    val framesIn = AtomicLong()

    val textureBridge: NosmaiTextureBridge? get() = bridge
    override fun isCapturing(): Boolean = started

    var rotationDegrees: Int = 0
        set(value) {
            field = value
            bridge?.rotationDegrees = value
        }

    override fun initialize(helper: SurfaceTextureHelper, context: Context, observer: CapturerObserver) {
        this.helper = helper
        this.observer = observer
        // YuvConverter allocates GL objects, so it is constructed ON the helper's GL thread. SurfaceTextureHelper exposes
        // none of its own, and TextureBufferImpl needs one only if something later calls toI420().
        var converter: YuvConverter? = null
        val latch = CountDownLatch(1)
        helper.handler.post {
            try {
                converter = YuvConverter()
            } catch (t: Throwable) {
                Log.e(TAG, "YuvConverter init failed", t)
            } finally {
                latch.countDown()
            }
        }
        latch.await(2, TimeUnit.SECONDS)
        val yc = converter
        if (yc == null) {
            NosmaiWebRTCPump.lastInitError = "YuvConverter unavailable"
            return
        }
        yuvConverter = yc
        bridge = NosmaiTextureBridge(helper, observer, yc).also { it.rotationDegrees = rotationDegrees }
    }

    override fun startCapture(width: Int, height: Int, framerate: Int) {
        val obs = observer
        val br = bridge
        if (obs == null || br == null) {
            Log.e(TAG, "startCapture before a successful initialize")
            return
        }
        if (started) return
        started = true
        armed = true
        // Load-bearing: without this every frame is dropped silently, which is indistinguishable from "the track never
        // published".
        obs.onCapturerStarted(true)
        // TWO INDEPENDENT NATIVE GATES. Arming only one produces ZERO frames with no error:
        //   1) the render mode must permit a streaming pass
        //   2) the texture callback must be registered
        // DUAL_OUTPUT (not STREAMING_ONLY) because Nosmai owns the VISIBLE preview in this model.
        NosmaiSDK.setRenderMode(NosmaiSDK.RenderMode.DUAL_OUTPUT)
        NosmaiSDK.setTextureFrameCallback { texId, w, h, tsNs, _ ->
            // Runs on the Nosmai GL worker: hand off and return. releaseStreamSlot is lock-free and needs no GL context, but
            // it MUST run exactly once per frame or the producer ring starves and the stream freezes silently.
            framesIn.incrementAndGet()
            if (!armed) {
                NosmaiSDK.releaseStreamSlot(texId)
            } else {
                br.pushCopy(texId, w, h, tsNs) { NosmaiSDK.releaseStreamSlot(texId) }
            }
        }
        Log.i(TAG, "capture started (${width}x$height@$framerate requested; rotation=$rotationDegrees)")
    }

    /** Stop PRODUCING first, so the Nosmai worker is uncontended when the helper's GL thread is torn down. */
    override fun stopCapture() {
        armed = false
        if (!started) return
        started = false
        try { NosmaiSDK.setTextureFrameCallback(null) } catch (_: Throwable) {}
        try { NosmaiSDK.setRenderMode(NosmaiSDK.RenderMode.PREVIEW_ONLY) } catch (_: Throwable) {}
        try { observer?.onCapturerStopped() } catch (_: Throwable) {}
        Log.i(TAG, "capture stopped")
    }

    override fun changeCaptureFormat(width: Int, height: Int, framerate: Int) {
        // Nosmai decides the frame size (720x1280); WebRTC scales it to the encoder's target.
    }

    override fun dispose() {
        if (disposed) return
        disposed = true
        stopCapture()
        try { bridge?.release() } catch (_: Throwable) {}
        val yc = yuvConverter
        if (yc != null) {
            try { helper?.handler?.post { yc.release() } } catch (_: Throwable) {}
        }
        bridge = null
        yuvConverter = null
        if (NosmaiWebRTCPump.current === this) NosmaiWebRTCPump.current = null
    }

    override fun isScreencast(): Boolean = false

    private companion object {
        const val TAG = "NosmaiVideoCapturer"
    }
}
