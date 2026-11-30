package com.nosmai.webrtc_bridge

import android.os.SystemClock
import com.oney.WebRTCModule.EglUtils
import com.oney.WebRTCModule.WebRTCModuleOptions
import com.oney.WebRTCModule.webrtcutils.H264AndSoftwareVideoDecoderFactory
import com.oney.WebRTCModule.webrtcutils.H264AndSoftwareVideoEncoderFactory
import org.webrtc.EncodedImage
import org.webrtc.VideoCodecInfo
import org.webrtc.VideoCodecStatus
import org.webrtc.VideoEncoder
import org.webrtc.VideoEncoderFactory
import org.webrtc.VideoFrame

/**
 * WebRTC's hardware encoder only produces a key frame at the start and when the receiver asks for one (its periodic interval is
 * an hour). Live-streaming ingests that cut HLS segments at key frames (Twitch wants one every 2 seconds or less) then wait a very
 * long time for the next segment, which shows up as many seconds of delay and stalls on the viewer.
 *
 * This wraps an encoder and forces a key frame every [intervalMs]. Everything else is passed through untouched.
 */
internal class NosmaiKeyFrameEncoder(private val delegate: VideoEncoder, private val intervalMs: Long) : VideoEncoder {
    private var lastKeyFrameAt = 0L

    override fun createNative(webrtcEnvRef: Long): Long = delegate.createNative(webrtcEnvRef)

    override fun isHardwareEncoder(): Boolean = delegate.isHardwareEncoder

    override fun initEncode(settings: VideoEncoder.Settings, callback: VideoEncoder.Callback): VideoCodecStatus {
        lastKeyFrameAt = 0L
        return delegate.initEncode(settings, callback)
    }

    override fun release(): VideoCodecStatus = delegate.release()

    override fun encode(frame: VideoFrame, info: VideoEncoder.EncodeInfo): VideoCodecStatus {
        val now = SystemClock.elapsedRealtime()
        var effective = info
        if (info.frameTypes.any { it == EncodedImage.FrameType.VideoFrameKey }) {
            lastKeyFrameAt = now
        } else if (lastKeyFrameAt == 0L) {
            lastKeyFrameAt = now
        } else if (now - lastKeyFrameAt >= intervalMs) {
            effective = VideoEncoder.EncodeInfo(Array(info.frameTypes.size) { EncodedImage.FrameType.VideoFrameKey })
            lastKeyFrameAt = now
        }
        return delegate.encode(frame, effective)
    }

    override fun setRateAllocation(allocation: VideoEncoder.BitrateAllocation, framerate: Int): VideoCodecStatus =
        delegate.setRateAllocation(allocation, framerate)

    override fun setRates(parameters: VideoEncoder.RateControlParameters): VideoCodecStatus = delegate.setRates(parameters)

    override fun getScalingSettings(): VideoEncoder.ScalingSettings = delegate.scalingSettings

    override fun getResolutionBitrateLimits(): Array<VideoEncoder.ResolutionBitrateLimits> = delegate.resolutionBitrateLimits

    override fun getImplementationName(): String = delegate.implementationName

    override fun getEncoderInfo(): VideoEncoder.EncoderInfo = delegate.encoderInfo
}

internal class NosmaiKeyFrameEncoderFactory(private val base: VideoEncoderFactory, private val intervalMs: Long) : VideoEncoderFactory {
    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? = base.createEncoder(info)?.let { NosmaiKeyFrameEncoder(it, intervalMs) }

    override fun getSupportedCodecs(): Array<VideoCodecInfo> = base.supportedCodecs
}

/** Entry points for the app's `Application`. */
object NosmaiWebRTC {
    /**
     * Makes WebRTC's video encoders emit a key frame at least every [intervalMs] (default 2 s), which live-streaming ingests such
     * as Twitch need. Call it in `Application.onCreate`, **before** `react-native-webrtc` starts (before `super.onCreate()`).
     */
    @JvmStatic
    @JvmOverloads
    fun installKeyFrameEncoder(intervalMs: Long = 2000L) {
        val options = WebRTCModuleOptions.getInstance()
        if (options.videoEncoderFactory != null) return
        val egl = EglUtils.getRootEglBaseContext() ?: return
        // react-native-webrtc replaces BOTH factories unless both are set.
        options.videoEncoderFactory = NosmaiKeyFrameEncoderFactory(H264AndSoftwareVideoEncoderFactory(egl), intervalMs)
        options.videoDecoderFactory = H264AndSoftwareVideoDecoderFactory(egl)
    }
}
