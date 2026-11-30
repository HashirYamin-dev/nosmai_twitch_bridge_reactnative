/**
 * Go live on Twitch with Nosmai effects (beauty, filters, AR, backgrounds) from React Native.
 *
 * 1. `NosmaiTwitchBridge.initialize(...)` with your Nosmai license key.
 * 2. Show `NosmaiCameraView`, apply effects with `NosmaiTwitchBridge.effects`.
 * 3. `NosmaiTwitchBridge.goLive({ streamKey })`, `stats()`, `stop()`.
 */
export { NosmaiTwitchBridge } from './nosmaiTwitchBridge';
export {
  NosmaiTwitchException,
  TWITCH_WHIP_URL,
  type GoLiveOptions,
  type TwitchErrorCode,
  type TwitchState,
  type TwitchStats,
} from './types';
export { limitH264Level, describeVideoCodecs } from './whip';

// Nosmai's own API, so apps import everything from one place.
export { NosmaiCameraSdk, NosmaiCameraView } from '@nosmai/react-native-effects-sdk';
export type * from '@nosmai/react-native-effects-sdk';
