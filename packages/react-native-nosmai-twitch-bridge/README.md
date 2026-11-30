# react-native-nosmai-twitch-bridge

Go live on **Twitch** with Nosmai-processed camera video (beauty, filters, AR effects, backgrounds) from React Native. Android and iOS.
React Native 0.81+. See the [repository README](../../README.md) for the pipeline, an example app and troubleshooting.

> **Nosmai owns the camera and the on-screen preview; this bridge turns Nosmai's frames into a WebRTC video track and publishes it to
> Twitch's WebRTC ingest (WHIP) with your stream key.** Your app must show a `NosmaiCameraView` (and keep it mounted). Audio is not sent.

This package is JavaScript only. The native work (Nosmai frames to a WebRTC track) is done by
[`react-native-nosmai-webrtc-bridge`](../react-native-nosmai-webrtc-bridge/README.md), which it builds on and which must be installed too.

## Install

```bash
npm install react-native-nosmai-twitch-bridge react-native-nosmai-webrtc-bridge \
  @nosmai/react-native-effects-sdk react-native-webrtc
```

1. Follow the install steps of `react-native-nosmai-webrtc-bridge` (Nosmai AAR, `pod install`, permissions, `registerGlobals()` in `index.js`).
2. **Android: key frames.** Twitch cuts its HLS segments at key frames and wants one at least every 2 seconds, but WebRTC's Android hardware
   encoder only produces one at the start and on request. Without this the viewers see 5-30 seconds of delay and stalls. In `MainApplication.onCreate`,
   **before** `super.onCreate()`:

   ```kotlin
   com.nosmai.webrtc_bridge.NosmaiWebRTC.installKeyFrameEncoder()   // forces a key frame every 2 s
   ```

   iOS needs nothing: its encoder already produces one about every 2 seconds.
3. iOS and Android both: `INTERNET` (Android) is merged from the WebRTC bridge; the endpoint is HTTPS.

## Usage

```tsx
import { NosmaiCameraView, NosmaiTwitchBridge } from 'react-native-nosmai-twitch-bridge';

// 1. Once, before showing the preview.
await NosmaiTwitchBridge.initialize({ androidLicenseKey: '…', iosLicenseKey: '…' });
await NosmaiTwitchBridge.requestPermissions();

// 2. Show the Nosmai preview in a 9:16 box, then start processing once it is mounted.
<View style={{ width: '100%', aspectRatio: 9 / 16 }}>
  <NosmaiCameraView style={StyleSheet.absoluteFill} cameraPosition="front" mirror onReady={...} />
</View>
await NosmaiTwitchBridge.effects.startProcessing();

// 3. Go live. Resolves once Twitch accepted the stream and the media is connected.
const unsubscribe = NosmaiTwitchBridge.onStateChange((state, detail) => { /* connecting, live, stopping, stopped, failed */ });
await NosmaiTwitchBridge.goLive({ streamKey, maxBitrateKbps: 1500 });

// 4. While live: effects apply through Nosmai, stats come from WebRTC.
await NosmaiTwitchBridge.effects.applyEffect(path);
const stats = await NosmaiTwitchBridge.stats();   // fps, width, height, bitrateKbps, keyFrames, ...

// 5. Stop (it also runs when goLive failed or was cancelled).
await NosmaiTwitchBridge.stop();
unsubscribe();
```

## API

### `NosmaiTwitchBridge`

| Member | |
|---|---|
| `initialize({ androidLicenseKey?, iosLicenseKey? })` | Initializes Nosmai (see the WebRTC bridge). Idempotent |
| `isInitialized`, `effects`, `webrtc` | Whether `initialize` succeeded; Nosmai's own API (filters, beauty, makeup, AR effects, backgrounds, camera switching); the WebRTC bridge underneath |
| `requestPermissions()` | `{ camera }`. The microphone is not needed |
| `goLive(options)` | Starts the broadcast (below). Resolves when the media is connected (state `live`) |
| `stop()` | Ends the broadcast: tells Twitch, stops producing, closes the peer connection. Safe at any time and twice |
| `state`, `isLive` | `idle`, `connecting`, `live`, `stopping`, `stopped` or `failed` |
| `onStateChange(listener)` | `(state, detail?) => void`. Returns the unsubscribe function |
| `stats()` | `{ state, connection, fps, width, height, bitrateKbps, keyFrames, nosmaiFps, sendFps, framesSent, framesDropped, transport, lastError }`. Call about once a second; the bitrate is measured between two calls |
| `keepScreenOn(on)` | `goLive` already keeps the screen on; use it for a viewer screen |

`goLive` options: `streamKey` (required), `whipUrl` (default `TWITCH_WHIP_URL`), `maxBitrateKbps` (default 1500), `scaleDownBy` (default 1; keep
both sides even, for example 2), `iceServers`, `keepScreenOn` (default true), `connectTimeoutMs` (default 20000).

### Errors

Async methods reject with `NosmaiTwitchException` (`code`, `message`, `status`): `missing_stream_key`, `already_live`, `rejected` (Twitch refused the
offer; `status` is the HTTP code, for example 400 or 401), `connection_timeout`, `connection_failed`, `cancelled` (`stop()` was called while starting),
`native_error`. Messages never contain the stream key. Errors of `initialize` come from the WebRTC bridge (`NosmaiWebRTCException`).

## How it is tuned for Twitch

- **H.264 only.** The H.264 codecs go first in the offer. Twitch's ingest refuses an offer without H.264.
- **H.264 level 3.1.** iOS offers level 5.2, which Twitch rejects (`h264 codec is missing`). The offer advertises 3.1, enough for 720x1280 at 30 fps.
- **An Opus section without audio.** Twitch refuses an offer with no Opus (`opus codec is missing`). An audio transceiver announces the codec; no microphone is
  opened and no audio is sent.
- **Key frames.** See *Install, Android*.
- **Bitrate.** Capped at 1.5 Mbps by default. Channels without server-side transcoding (not Partner, not an Affiliate with transcoding) offer viewers a single
  quality, so a lower bitrate means fewer stalls on a weak connection.
- **Stopping.** Twitch gets an HTTP DELETE; a stop while the offer is in flight never applies the answer (that crashes the native WebRTC module).

## Notes

- **Twitch's WebRTC ingest (WHIP) is not part of Twitch's documented API.** The official ingest is RTMP. This works today (tested on devices) but may change.
- **Delay.** Twitch converts the stream to HLS, so the viewers' delay is at least 2-5 seconds. For sub-second delay use a WebRTC SFU instead.
- **The stream key is a secret.** Anyone with it can broadcast on your channel. Never commit it or put it in a public app; a real product fetches a short-lived
  credential from its own server. Reset the key in the Twitch dashboard if it leaks.
- Keep the Nosmai preview mounted while live; Nosmai produces frames only while it renders.

## License

The glue code in this package is proprietary to its owner unless a license file says otherwise. The Nosmai Effects SDK, WebRTC and Twitch are
third-party products under their own licenses and terms and are not included.
