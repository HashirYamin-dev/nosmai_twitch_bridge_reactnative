# Nosmai × Twitch for React Native

Go live on **Twitch** with **Nosmai** beauty filters, AR effects and virtual backgrounds from a React Native app. Nosmai processes the camera on
the GPU; the bridge hands the processed frames to WebRTC and publishes them to Twitch's WebRTC ingest (WHIP) with your stream key. Android and iOS,
tested on devices.

- **`packages/react-native-nosmai-twitch-bridge`**: the Twitch bridge (`goLive`, `stop`, `stats`, state). Its
  [README](packages/react-native-nosmai-twitch-bridge/README.md) is the API reference.
- **`packages/react-native-nosmai-webrtc-bridge`**: the native layer underneath (Nosmai frames as a WebRTC video track), see its
  [README](packages/react-native-nosmai-webrtc-bridge/README.md).
- **Root app**: an example app (Home, Host, Viewer) that uses the Twitch bridge. The Viewer plays the channel back with Twitch's own player so you can
  check what Twitch received (frame rate, size, delay).

It follows the same model as the other Nosmai bridges: **Nosmai owns the camera and the on-screen preview; the bridge only exposes Nosmai's output to the
streaming service as a video track.** Frames never cross into JavaScript.

## How it works

```
Camera ─► Nosmai (beauty / filter / AR, GPU) ─┬─► NosmaiCameraView        (what the host sees)
                                              └─► WebRTC bridge (native) ─► WebRTC video track
                                                    Android: GL texture in a shared EGL group (no copy)
                                                    iOS:     IOSurface-backed CVPixelBuffer
                                                           ▼
                       Twitch bridge: H.264, WHIP offer + stream key ─► Twitch ─► HLS ─► viewers
```

## Requirements

| | |
|---|---|
| React Native | 0.81+ (tested on 0.81.5, new architecture on) |
| Packages | `react-native-webrtc` ^155, `@nosmai/react-native-effects-sdk` ^2.0.1; the example viewer also uses `react-native-webview` |
| Android | minSdk 24, JDK 17, Android SDK 36. The example builds `arm64-v8a` only |
| iOS | iOS 15.1+, a recent Xcode, CocoaPods, a real iPhone |
| Accounts | A **Nosmai license key** (bound to the app id) and a **Twitch** channel with its stream key |

Expo Go is not supported (custom native code).

## Quick start (example app)

```bash
npm install

# 1. Nosmai Android SDK (proprietary, git-ignored)
tools/fetch-nosmai-android.sh

# 2. Configuration (git-ignored): Nosmai keys, Twitch stream key and channel name
cp config/local.example.json config/local.json

# 3a. Android: build with an app id your Nosmai key was issued for. A release build has the JavaScript inside and needs no Metro or USB
cd android && ./gradlew :app:assembleRelease -PNOSMAI_APP_ID=your.licensed.app.id && cd ..
adb install -r -g android/app/build/outputs/apk/release/app-release.apk

# 3b. iOS (a real iPhone; the Nosmai iOS key and a signing team are needed)
cd ios && pod install && cd ..
DEVELOPMENT_TEAM=YOUR_TEAM_ID BUNDLE_ID=your.licensed.bundle.id tools/ios_build.sh <device-udid>
```

On the Home screen type your channel name, open **Host** on one phone (pick a filter, **Start Live**) and **Viewer** on another (or watch on twitch.tv).
The stream appears on your channel after Twitch has processed it, a few seconds to about half a minute.

### Configuration (`config/local.json`)

| Key | Meaning |
|---|---|
| `NOSMAI_LICENSE_KEY` | Nosmai key for Android, bound to the Android application id |
| `NOSMAI_IOS_LICENSE_KEY` | Nosmai key for iOS, bound to the iOS bundle identifier (falls back to the Android key if empty) |
| `TWITCH_STREAM_KEY` | Your channel's primary stream key (Twitch dashboard, Settings, Stream). **A secret** |
| `TWITCH_CHANNEL` | Your channel's name, the part after `twitch.tv/`. Not secret. Used by the example Viewer |
| `TWITCH_WHIP_URL` | Twitch's WebRTC ingest endpoint (default `https://g.webrtc.live-video.net:4443/v2/offer`) |
| `TWITCH_MAX_BITRATE_KBPS`, `TWITCH_SCALE_DOWN` | Video bitrate cap (default 2500 here; the library default is 1500) and an optional size reduction (keep both sides even, for example 2) |
| `AUTO_ROLE`, `AUTO_START`, `AUTO_STOP_AFTER` | Test automation only: open `host` / `viewer` at launch, go live automatically (`"1"`), and stop the host N seconds after going live. Leave empty for a normal build |

## Stream key, app ids and secrets

- **The stream key is a secret** and the example bakes it into the app's bundle, so anyone with the app can read it. Use it for your own tests only, never
  publish a build, and reset the key in the Twitch dashboard when you are done. A real product fetches a short-lived credential from its own server.
- **The example app ids are placeholders** (Android `applicationId` and iOS bundle identifier are both `com.example.nosmaitwitchlive`).
  **Nosmai license keys are bound to the app id**, so build with the id your key was issued for: `-PNOSMAI_APP_ID=your.licensed.id` on Android, and
  `BUNDLE_ID=your.licensed.bundle.id` plus `DEVELOPMENT_TEAM` for `tools/ios_build.sh`.
- **Nothing secret is committed.** `config/local.json` and `android/app/libs/*.aar` are git-ignored.

## Repository layout

| Path | What |
|---|---|
| `packages/react-native-nosmai-twitch-bridge/src` | TypeScript API: `goLive`, `stop`, `stats`, state, WHIP publisher |
| `packages/react-native-nosmai-webrtc-bridge` | Native layer: Android (Kotlin/Java), iOS (Objective-C), TypeScript API, `NATIVE_CONTRACT.md` |
| `App.tsx`, `src/` | Example app (Home, Host, Viewer with Twitch's player) |
| `__tests__/`, `packages/*/__tests__/` | Jest tests |
| `tools/` | `fetch-nosmai-android.sh`, `ios_build.sh` |
| `android/`, `ios/` | The example app's native projects |

## Testing

```bash
npx tsc --noEmit        # types
npx jest                # tests: WHIP publisher, the broadcast state machine, config, stats overlay

# iOS: bake a role into the bundle (AUTO_ROLE / AUTO_START / AUTO_STOP_AFTER), install, and read the native log
DEVELOPMENT_TEAM=... BUNDLE_ID=... tools/ios_build.sh <host-udid> host 1 90        # goes live by itself, stops after 90 s
DEVELOPMENT_TEAM=... BUNDLE_ID=... tools/ios_build.sh <viewer-udid> viewer
xcrun devicectl device process launch --device <udid> --console --terminate-existing YOUR.BUNDLE.ID
```

The example logs `twitch state=… preview=… send=… webrtc=…fps … keyframes=…` and `viewer state=… fps=… latency=…` once per second (to the native log on iOS).
`tools/ios_build.sh` rewrites `AUTO_*` in `config/local.json`; clear them again for a normal build.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `rejected`, status 401/403 | The stream key is wrong or was reset |
| `rejected`: "h264 codec is missing" | The offer has no H.264 at an accepted level (the bridge limits it to 3.1) or you changed the codec list |
| `rejected`: "opus codec is missing" | The offer has no audio section (the bridge adds one) |
| The viewers see 5-30 s of delay and stalls (Android) | `NosmaiWebRTC.installKeyFrameEncoder()` is not called in `MainApplication.onCreate`: WebRTC then sends almost no key frames |
| The stream sends nothing (0 fps) with `scaleDownBy` | Hardware H.264 encoders refuse odd sizes: use a factor that keeps both sides even (2) |
| Viewer shows "loading" forever | The channel name is wrong (the player never gets ready); the example shows a hint after 15 s |
| The stream stops when the screen locks | `goLive` keeps the screen on; a viewer screen should call `NosmaiTwitchBridge.keepScreenOn(true)` |
| `license_rejected` | The Nosmai key is not for this app id: build with the id of the key |
| Remote video is black (Android) | Use `initialize` (it registers the share context before Nosmai starts) and do not call `NosmaiCameraSdk.initialize` yourself |
| Android: `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | An app with the same id and another signing key is installed; uninstall it |
| iOS: build fails on missing `ios/build/generated/...` after deleting `ios/build` | Run `pod install` again |

## Status

Verified on devices, host and viewer on two phones (the Viewer plays the channel back with Twitch's own player):

- **Android** (OnePlus CPH2515 host, a second OnePlus as viewer; the debug build and the standalone release build): Twitch accepted the stream and the host sent
  **30 fps at 720x1280, about 1.2 Mbps** (key frame every 2 s). The viewer played it back at **about 28 fps, 720x1280**, with a delay of about 5 s (median) and up to
  15 s when the phone's weak Wi-Fi caused a stall. Stop and restart, stopping while the offer is in flight, and two phones in parallel were exercised.
- **iOS** (iPhone SE host, iPhone XR viewer, Release build): Twitch accepted the stream and the host sent **about 29 fps at 720x1280** (key frame every 2 s). The viewer
  played it at 720x1280 (see the open point below).

Open points:

- **Delay.** At best 2-5 s, which is what Twitch's HLS delivery gives (Twitch's WebRTC ingest is not documented and its delay cannot be changed from the app). On Android
  the measured delay was about 5 s (median); with the iPhone as host and viewer it was **15-20 s**, and it is not known whether the iOS host or the iOS viewer is the cause.
- Not verified: Android host with an iOS viewer and the other way round, audio (none is sent), TURN and restrictive networks, release/R8 builds beyond the one tested,
  long sessions, background and reconnect, and the Android build after the move of the Twitch logic into `react-native-nosmai-twitch-bridge` (iOS was re-tested after it).

## Licenses

The glue code is provided as is; see the library READMEs. The **Nosmai Effects SDK**, WebRTC and **Twitch** are third-party products under their own
licenses and terms, and are not included here.
