/**
 * Send Nosmai effects (beauty, filters, AR, backgrounds) over WebRTC from React Native.
 *
 * 1. `NosmaiWebRTCBridge.initialize(...)` with your Nosmai license key.
 * 2. Show `NosmaiCameraView`, apply effects with `NosmaiWebRTCBridge.effects`.
 * 3. `createVideoStream()` and add its tracks to your own `RTCPeerConnection`.
 */
export { NosmaiWebRTCBridge } from './nosmaiWebRTCBridge';
export {
  emptyStats,
  NosmaiWebRTCException,
  statsFromNative,
  type NosmaiWebRTCStats,
  type NosmaiTrackInfo,
} from './types';
export type { NativeBridge } from './nativeBridge';

// Nosmai's own API, so apps import everything from one place.
export { NosmaiCameraSdk, NosmaiCameraView } from '@nosmai/react-native-effects-sdk';
export type * from '@nosmai/react-native-effects-sdk';
