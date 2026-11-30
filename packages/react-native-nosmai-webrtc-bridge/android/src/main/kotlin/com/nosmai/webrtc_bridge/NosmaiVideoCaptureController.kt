package com.nosmai.webrtc_bridge

import com.oney.WebRTCModule.AbstractVideoCaptureController
import org.webrtc.VideoCapturer

/**
 * The capture controller `react-native-webrtc` manages for a Nosmai-fed track: it creates the video source and the
 * track, initializes [NosmaiVideoCapturer] and starts and stops it with the track.
 */
internal class NosmaiVideoCaptureController(width: Int, height: Int, fps: Int) :
    AbstractVideoCaptureController(width, height, fps) {

    override fun getDeviceId(): String = "nosmai"

    override fun createVideoCapturer(): VideoCapturer =
        NosmaiVideoCapturer().also { NosmaiWebRTCPump.current = it }
}
