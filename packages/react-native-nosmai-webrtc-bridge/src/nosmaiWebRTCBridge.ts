import { PermissionsAndroid, Platform } from 'react-native';
import type { NosmaiCameraApi } from '@nosmai/react-native-effects-sdk';
import type { MediaStream, MediaStreamTrack } from 'react-native-webrtc';

import { asNativeError, defaultBridge, type NativeBridge } from './nativeBridge';
import { emptyStats, NosmaiWebRTCException, statsFromNative, type NosmaiWebRTCStats, type NosmaiTrackInfo } from './types';

/** Nosmai's license check runs asynchronously after `initialize`; wait this long for its verdict. */
const LICENSE_VERDICT_TIMEOUT_MS = 10_000;

/** Nosmai renders portrait frames of this size. */
const FRAME = { width: 720, height: 1280, frameRate: 30 } as const;

/** The Nosmai effects SDK, loaded on first use so this library never fails at import time. */
function nosmaiSdk(): { NosmaiCameraSdk: NosmaiCameraApi } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('@nosmai/react-native-effects-sdk');
}

/** react-native-webrtc, loaded on first use for the same reason. */
function webrtc(): {
  MediaStreamTrack: new (info: Record<string, unknown>) => MediaStreamTrack;
  MediaStream: new (tracks?: MediaStreamTrack[]) => MediaStream;
} {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('react-native-webrtc');
}

/**
 * Send Nosmai-processed camera video over a WebRTC peer connection.
 *
 * Nosmai owns the camera and the on-screen preview (show a `NosmaiCameraView` and keep it mounted); **your app** owns the peer connection,
 * signalling, STUN/TURN and audio. This bridge only turns Nosmai's output into a `react-native-webrtc` video track.
 *
 * ```ts
 * await NosmaiWebRTCBridge.initialize({ androidLicenseKey, iosLicenseKey });   // before the preview
 * // <NosmaiCameraView … />, then NosmaiWebRTCBridge.effects.startProcessing()
 * const stream = await NosmaiWebRTCBridge.createVideoStream();
 * stream.getTracks().forEach(track => pc.addTrack(track, stream));              // pc = your RTCPeerConnection
 * // ... offer/answer through your signalling ...
 * await NosmaiWebRTCBridge.stopStreaming();                                     // before pc.close()
 * ```
 */
class NosmaiWebRTCBridgeApi {
  private bridge: NativeBridge = defaultBridge;
  private initializing: Promise<void> | null = null;
  private ready = false;

  /** Nosmai's effects API: beauty, makeup, filters, AR effects, backgrounds, cloud filters, camera switching. */
  get effects(): NosmaiCameraApi {
    return nosmaiSdk().NosmaiCameraSdk;
  }

  /**
   * Asks for camera and microphone access if not already decided (Android runtime permissions; on iOS the system asks when Nosmai or
   * WebRTC first uses the camera or microphone, so this resolves granted there).
   */
  async requestPermissions(options: { microphone?: boolean } = {}): Promise<{ camera: boolean; microphone: boolean }> {
    if (Platform.OS !== 'android') return { camera: true, microphone: true };
    const wanted = [PermissionsAndroid.PERMISSIONS.CAMERA];
    if (options.microphone !== false) wanted.push(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO);
    const result = await PermissionsAndroid.requestMultiple(wanted);
    return {
      camera: result[PermissionsAndroid.PERMISSIONS.CAMERA] === PermissionsAndroid.RESULTS.GRANTED,
      microphone:
        options.microphone === false || result[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] === PermissionsAndroid.RESULTS.GRANTED,
    };
  }

  /** Whether `initialize` has completed successfully. */
  get isInitialized(): boolean {
    return this.ready;
  }

  /**
   * Initializes Nosmai with the license key for the current platform. Call once, before showing `NosmaiCameraView`.
   * Do not call `NosmaiCameraSdk.initialize` yourself: on Android the share context must be registered first (this does it),
   * otherwise Nosmai's textures are unusable by the encoder and the remote sees black.
   *
   * Nosmai keys are bound to the app: Android to the applicationId, iOS to the bundle identifier. Rejects with
   * `NosmaiWebRTCException` if the key is missing or rejected, or the share context cannot be registered.
   */
  initialize(keys: { androidLicenseKey?: string; iosLicenseKey?: string }): Promise<void> {
    if (this.ready) return Promise.resolve();
    this.initializing ??= this.doInitialize(keys).finally(() => {
      this.initializing = null;
    });
    return this.initializing;
  }

  private async doInitialize(keys: { androidLicenseKey?: string; iosLicenseKey?: string }): Promise<void> {
    const ios = Platform.OS === 'ios';
    if (!ios && Platform.OS !== 'android') {
      throw new NosmaiWebRTCException('unsupported_platform', 'react-native-nosmai-webrtc-bridge runs on Android and iOS devices only.');
    }
    const key = (ios ? keys.iosLicenseKey : keys.androidLicenseKey)?.trim() ?? '';
    if (key.length === 0) {
      throw new NosmaiWebRTCException('missing_license_key', `Pass the Nosmai ${ios ? 'iOS' : 'Android'} license key.`);
    }
    await this.registerShareContext();

    const sdk = this.effects;
    let verdict: ((status: string) => void) | null = null;
    const licenseVerdict = new Promise<string>(resolve => {
      verdict = resolve;
    });
    const subscription = sdk.addLicenseStatusChangedListener(status => {
      if (status === 'valid' || status === 'invalid' || status === 'expired') verdict?.(status);
    });
    const timer = setTimeout(() => verdict?.('timeout'), LICENSE_VERDICT_TIMEOUT_MS);
    try {
      let accepted = false;
      try {
        accepted = await sdk.initialize(key);
      } catch (e) {
        throw new NosmaiWebRTCException('license_rejected', e instanceof Error ? e.message : String(e));
      }
      if (!accepted) throw new NosmaiWebRTCException('license_rejected', licenseMessage('rejected'));
      const status = await licenseVerdict;
      if (status === 'invalid' || status === 'expired') {
        throw new NosmaiWebRTCException('license_rejected', licenseMessage(status));
      }
      // 'timeout': offline or still verifying. Nosmai may run from a cached license, so go on.
    } finally {
      clearTimeout(timer);
      subscription.remove();
    }
    this.ready = true;
  }

  /**
   * Android: joins the WebRTC engine's EGL share group so Nosmai's output textures are usable by the encoder. **Must run before Nosmai
   * initializes** (`initialize` does it). iOS: a no-op. Resolves the share-context handle (0 on iOS).
   */
  async registerShareContext(): Promise<number> {
    try {
      return await this.bridge.registerShareContext();
    } catch (e) {
      const error = asNativeError(e);
      throw new NosmaiWebRTCException(error.code, error.message);
    }
  }

  /**
   * Creates a video track that carries Nosmai's processed frames, ready for `pc.addTrack`. Needs `initialize` and a mounted
   * `NosmaiCameraView` that is processing.
   */
  async createVideoTrack(): Promise<MediaStreamTrack> {
    const info = await this.start();
    const { MediaStreamTrack: Track } = webrtc();
    return new Track({
      id: info.trackId,
      kind: 'video',
      remote: false,
      constraints: {},
      enabled: true,
      settings: { ...FRAME },
      peerConnectionId: -1,
      readyState: 'live',
    });
  }

  /** Like `createVideoTrack`, wrapped in a `MediaStream` (what `pc.addTrack(track, stream)` and most signalling code expect). */
  async createVideoStream(): Promise<MediaStream> {
    const track = await this.createVideoTrack();
    const { MediaStream: Stream } = webrtc();
    try {
      return new Stream([track]);
    } catch (e) {
      await this.stopStreaming().catch(() => {});
      throw e;
    }
  }

  private async start(): Promise<NosmaiTrackInfo> {
    if (!this.ready) {
      throw new NosmaiWebRTCException('not_initialized', 'Call NosmaiWebRTCBridge.initialize before creating a video track.');
    }
    try {
      return await this.bridge.startStreaming();
    } catch (e) {
      const error = asNativeError(e);
      throw new NosmaiWebRTCException(error.code, error.message);
    }
  }

  /** Stops producing and releases the track. Call **before** closing the peer connection. Safe to call twice. */
  async stopStreaming(): Promise<void> {
    try {
      await this.bridge.stopStreaming();
    } catch (e) {
      const error = asNativeError(e);
      throw new NosmaiWebRTCException(error.code, error.message);
    }
  }

  /** Whether frames are currently being published. */
  isStreaming(): Promise<boolean> {
    return this.bridge.isStreaming();
  }

  /** Rotation metadata for outgoing frames (0, 90, 180 or 270). The default 0 is correct; the receiver applies it. */
  setRotation(degrees: 0 | 90 | 180 | 270): Promise<void> {
    return this.bridge.setRotation(degrees);
  }

  /** Frame-pipeline numbers measured natively. */
  async stats(): Promise<NosmaiWebRTCStats> {
    try {
      return statsFromNative(await this.bridge.stats());
    } catch {
      return emptyStats;
    }
  }

  /** Keeps the screen on (or lets it lock again). iOS suspends a locked app and the stream with it, so turn it on while live. */
  async keepScreenOn(on: boolean): Promise<void> {
    await this.bridge.setKeepScreenOn?.(on);
  }

  /** The WebRTC build in use, for logs and support requests. */
  webrtcVersion(): Promise<string> {
    return this.bridge.version();
  }

  /** @internal Tests only. */
  setBridgeForTesting(bridge: NativeBridge): void {
    this.bridge = bridge;
  }

  /** @internal Tests only. */
  resetForTesting(): void {
    this.bridge = defaultBridge;
    this.initializing = null;
    this.ready = false;
  }
}

function licenseMessage(status: string): string {
  return (
    `Nosmai ${status === 'expired' ? 'reports the license as expired' : 'rejected the license key'}. ` +
    'Check that it was issued for this platform and this applicationId (Android) or bundle identifier (iOS).'
  );
}

export const NosmaiWebRTCBridge = new NosmaiWebRTCBridgeApi();
