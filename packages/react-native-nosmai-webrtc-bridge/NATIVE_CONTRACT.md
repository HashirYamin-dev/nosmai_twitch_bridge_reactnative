# Native contract (Android + iOS)

The native module behind `react-native-nosmai-webrtc-bridge`. Same model as the other bridges in this family: **Nosmai owns the camera and the
on-screen preview; the app owns the peer connection and signalling. This module only exposes Nosmai's already-processed frames to
`react-native-webrtc` as a WebRTC video track.** It never captures and never touches the app's `RTCPeerConnection`.

Legacy `NativeModules` (both architectures through React Native 0.81's interop). No codegen.

## Module `NosmaiWebRTCBridge`
Android: `NosmaiWebRTCBridgeModule` (`ReactContextBaseJavaModule`) in package `com.nosmai.webrtc_bridge`, registered by
`NosmaiWebRTCBridgePackage` (`BaseReactPackage`). iOS: `NosmaiWebRTCBridge : NSObject <RCTBridgeModule>`. All methods return a Promise.

| method | resolves with |
|---|---|
| `registerShareContext()` | A number (the share-context handle) on Android, `0` on iOS. **Android: must run before Nosmai initializes**: it joins the WebRTC engine's EGL share group (`EglUtils` of `react-native-webrtc`) so Nosmai's output textures are usable by the encoder; called late it is ignored and the remote sees black. Rejects `SHARE_CTX` |
| `startStreaming()` | `{ trackId: string, label: 'nosmai' }`: a live video track registered in `react-native-webrtc`; rejects `START_FAILED`. Calling it while streaming stops the previous track first |
| `stopStreaming()` | `null`: stop producing, unregister and release the track. Safe to call twice |
| `isStreaming()` | boolean |
| `setRotation(degrees)` | `null`: rotation metadata 0/90/180/270 applied to outgoing frames (default 0 is correct) |
| `stats()` | `{ streaming, framesIn, sent, dropped, inputFps, txFps, width, height, transport, lastError }` for diagnostics |
| `version()` | `{ webrtc: string }` (the WebRTC build in use, best effort) |
| `setKeepScreenOn(on)` | iOS: `UIApplication.idleTimerDisabled`; Android: `FLAG_KEEP_SCREEN_ON` on the activity window |
| `debugLog(message)` | iOS only: logs `[NosmaiWebRTCExample] <message>` natively (visible with `devicectl --console`) |
| `addListener(eventName)`, `removeListeners(count)` | no-ops |

Errors reject with `promise.reject(code, message)`: `SHARE_CTX`, `START_FAILED`, `native_error`.

## How the track reaches JavaScript
Android: `reactContext.getNativeModule(WebRTCModule::class.java).createVideoTrack(controller)` is a public entry point for other native modules
(`com.oney.WebRTCModule`): pass an `AbstractVideoCaptureController` whose `VideoCapturer` receives Nosmai's frames; the module creates the
`VideoSource`/`VideoTrack` and registers it. WebRTC classes are the unprefixed `org.webrtc.*` ones (`org.jitsi:webrtc`).
iOS: `WebRTCModule` (from `[bridge moduleForClass:]`) exposes `peerConnectionFactory` and the `localTracks` dictionary: create an `RTCVideoSource`
and `RTCVideoTrack` from the factory, deliver frames with `RTCCVPixelBuffer`/`RTCVideoFrame`, and put the track in `localTracks[trackId]`
(`JitsiWebRTC`).
JavaScript then wraps the id: `new MediaStreamTrack({ id, kind: 'video', remote: false, constraints: {}, enabled: true, settings, peerConnectionId: -1, readyState: 'live' })`
and, for convenience, `new MediaStream([track])`.

## Frame path
- **Android:** Nosmai's GL texture in a shared EGL group, handed to WebRTC as a texture frame (zero copy).
- **iOS:** IOSurface-backed `CVPixelBuffer` from Nosmai's live-frame callback. Nosmai's live-frame callback is one slot shared with
  `@nosmai/react-native-effects-sdk`: the bridge chains to the previous owner and restores it on stop (`NosmaiWebRTCFrameTap`).

## Lifecycle
`invalidate()` (JS reload / teardown): stop streaming and clear the Nosmai callbacks. Process singletons: Nosmai and the WebRTC module.

## Android: key frames for live-streaming ingests
`NosmaiWebRTC.installKeyFrameEncoder(intervalMs = 2000)` (Kotlin object in `NosmaiKeyFrameEncoder.kt`, call it in `Application.onCreate` before
`super.onCreate()`) installs a `VideoEncoderFactory` into `WebRTCModuleOptions` whose encoders are wrapped by `NosmaiKeyFrameEncoder`: it passes every call
through and, when `intervalMs` passed since the last key frame, replaces the `EncodeInfo` of the next frame with a key-frame request. WebRTC's hardware H.264
encoder otherwise emits a key frame only at the start and on request (its periodic interval is an hour). Both the encoder and decoder factories are set,
because `react-native-webrtc` replaces both when either one is missing.
