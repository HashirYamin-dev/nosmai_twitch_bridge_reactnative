# Native contract

`react-native-nosmai-twitch-bridge` has **no native code of its own**. Everything native is the contract of
[`react-native-nosmai-webrtc-bridge`](../react-native-nosmai-webrtc-bridge/NATIVE_CONTRACT.md): `registerShareContext`, `startStreaming`,
`stopStreaming`, `isStreaming`, `setRotation`, `stats`, `version`, `setKeepScreenOn`, `debugLog`.

What this package adds is JavaScript on top of `react-native-webrtc`:

| Piece | What it does |
|---|---|
| `whip.ts` | WHIP (RFC 9725) publisher: H.264 first, level 3.1, Opus section without audio, bitrate cap, ICE gathering, one HTTP POST, DELETE on stop, abort when stopped meanwhile |
| `nosmaiTwitchBridge.ts` | The broadcast state machine (`idle`, `connecting`, `live`, `stopping`, `stopped`, `failed`), the cleanup order, `stats()`, error mapping, stream-key redaction |
| `types.ts` | Options, stats, state and error types, `TWITCH_WHIP_URL` |

The one native requirement specific to Twitch lives in the WebRTC bridge on Android: `NosmaiWebRTC.installKeyFrameEncoder()` (a wrapper around WebRTC's
hardware encoder that forces a key frame every 2 seconds).
