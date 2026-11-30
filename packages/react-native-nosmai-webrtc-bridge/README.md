# react-native-nosmai-webrtc-bridge

Send Nosmai-processed camera video (beauty, filters, AR effects, backgrounds) over a plain WebRTC peer connection from React Native. Android and iOS.
React Native 0.81+. See the [repository README](../../README.md) for the pipeline, an example app and troubleshooting.

> **Nosmai owns the camera and the on-screen preview; your app owns the peer connection, signalling, STUN/TURN and audio.** This bridge only
> turns Nosmai's output into a `react-native-webrtc` video track. Your app must show a `NosmaiCameraView` (and keep it mounted) and must **not**
> call `mediaDevices.getUserMedia` for video: that would open a second camera and a second Nosmai pipeline.

## Install

```bash
npm install react-native-nosmai-webrtc-bridge @nosmai/react-native-effects-sdk react-native-webrtc
```

1. **JavaScript entry** (`index.js`): call `registerGlobals()` from `react-native-webrtc` before registering your app.
2. **Android**
   - Put the Nosmai SDK AAR in your app (`android/app/libs/nosmai-sdk-3.0.7.aar`), add `implementation files('libs/nosmai-sdk-3.0.7.aar')` to
     `android/app/build.gradle`, and make `libs/nosmai-release.aar` an alias of the same file (`@nosmai/react-native-effects-sdk` compiles against it).
   - `minSdkVersion` 24 or higher. `INTERNET`, `CAMERA`, `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` permissions are merged from this library.
3. **iOS**: `cd ios && pod install`. Add `NSCameraUsageDescription` (and `NSMicrophoneUsageDescription` if you send audio) to `Info.plist`, and use a
   bundle identifier your Nosmai iOS key was issued for. If your signalling runs on your local network, also add `NSLocalNetworkUsageDescription`.

## Usage

```tsx
import { RTCPeerConnection } from 'react-native-webrtc';
import { NosmaiCameraView, NosmaiWebRTCBridge } from 'react-native-nosmai-webrtc-bridge';

// 1. Once, before showing the preview. On Android this also joins the WebRTC engine's EGL share group, which must happen before Nosmai starts.
await NosmaiWebRTCBridge.initialize({ androidLicenseKey: '…', iosLicenseKey: '…' });
const { camera } = await NosmaiWebRTCBridge.requestPermissions({ microphone: false });

// 2. Show the Nosmai preview in a 9:16 box, and start processing once it is mounted.
<View style={{ width: '100%', aspectRatio: 9 / 16 }}>
  <NosmaiCameraView style={StyleSheet.absoluteFill} cameraPosition="front" mirror onReady={...} />
</View>
await NosmaiWebRTCBridge.effects.startProcessing();

// 3. Add Nosmai's video to YOUR peer connection. Signalling (offer/answer/ICE) is yours.
const pc = new RTCPeerConnection({ iceServers });
const stream = await NosmaiWebRTCBridge.createVideoStream();      // or createVideoTrack()
stream.getTracks().forEach(track => pc.addTrack(track, stream));
const offer = await pc.createOffer({});
await pc.setLocalDescription(offer);
// ... send `offer` to the viewer, apply its answer and ICE candidates ...

// 4. Filters apply through the Nosmai SDK, live, while streaming. Camera switching goes through Nosmai, never WebRTC.
await NosmaiWebRTCBridge.effects.applyEffect(path);
await NosmaiWebRTCBridge.effects.switchCamera();

// 5. Teardown: stop producing BEFORE closing the peer connection.
await NosmaiWebRTCBridge.stopStreaming();
pc.close();
```

The viewer does not need this bridge or a Nosmai license: it is a normal `react-native-webrtc` receiver (`ontrack`, then `RTCView`).

## API

### `NosmaiWebRTCBridge`

| Member | |
|---|---|
| `initialize({ androidLicenseKey?, iosLicenseKey? })` | Registers the share context (Android), initializes Nosmai and waits for its license verdict (up to 10 s; no verdict continues with Nosmai's cached license). Rejects with `missing_license_key`, `license_rejected`, `unsupported_platform` or `SHARE_CTX`. Idempotent. |
| `isInitialized` | Whether `initialize` succeeded |
| `effects` | Nosmai's own API (`NosmaiCameraSdk`): filters, beauty, makeup, AR effects, backgrounds, cloud filters, camera switching, capture |
| `requestPermissions({ microphone? })` | `{ camera, microphone }`: Android runtime permissions; on iOS the system asks when the camera or microphone is first used, so it resolves granted |
| `createVideoTrack()` | A `react-native-webrtc` `MediaStreamTrack` carrying Nosmai's frames. Needs `initialize` and a processing preview. Rejects with `not_initialized` or `START_FAILED` |
| `createVideoStream()` | The same track wrapped in a `MediaStream` |
| `stopStreaming()` | Stops producing and releases the track. **Call before `pc.close()`.** Safe twice |
| `isStreaming()` | Whether frames are being produced |
| `setRotation(0, 90, 180 or 270)` | Rotation metadata for outgoing frames. The default 0 is correct |
| `stats()` | `{ streaming, framesFromNosmai, framesSent, framesDropped, nosmaiFps, sendFps, width, height, transport, lastError }` measured natively |
| `keepScreenOn(on)` | Keeps the screen on (iOS suspends a locked app, which stops the stream) |
| `registerShareContext()` | Android: join the WebRTC engine's EGL share group (called by `initialize`); iOS: no-op |
| `webrtcVersion()` | The WebRTC build in use |

### Errors

Async methods reject with `NosmaiWebRTCException` (`code`, `message`): `missing_license_key`, `license_rejected`, `unsupported_platform`,
`not_initialized`, `SHARE_CTX`, `START_FAILED`, `native_error`.

## Android: key frames for live-streaming ingests

WebRTC's Android hardware encoder emits a key frame only at the start and on request. Live-streaming ingests such as Twitch need one at least every
2 seconds. In `MainApplication.onCreate`, **before** `super.onCreate()`, call `com.nosmai.webrtc_bridge.NosmaiWebRTC.installKeyFrameEncoder()` (optional
`intervalMs`, default 2000). Not needed for a peer-to-peer call.

## Notes

- **Preview mirroring.** `mirror` on `NosmaiCameraView` makes the host's preview look like what viewers receive; with Nosmai's default the preview is
  flipped left-right against the stream. It changes the preview only, never the stream.
- **Show the whole frame.** Wrap the preview in a 9:16 box. A taller preview crops the sides and looks zoomed in.
- **Keep the preview mounted while live.** Nosmai produces frames only while it renders.
- **Do not call `NosmaiCameraSdk.initialize` yourself**: on Android the share context must be registered first, otherwise the remote sees black.
- **iOS shares Nosmai's single live-frame callback** with `@nosmai/react-native-effects-sdk`. The bridge chains to it and restores it on stop.
- WebRTC adapts resolution and frame rate to the network and the receiver (a stream typically starts small and ramps up to 720x1280).
- The native module is legacy (`NativeModules`): it runs on the old and new architectures through React Native's interop layer. See `NATIVE_CONTRACT.md`.

## License

The glue code in this package is proprietary to its owner unless a license file says otherwise. The Nosmai Effects SDK and WebRTC are third-party
products under their own licenses and are not included.
