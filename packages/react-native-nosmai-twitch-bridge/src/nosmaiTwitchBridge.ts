import { NosmaiWebRTCBridge } from 'react-native-nosmai-webrtc-bridge';
import type { MediaStream, RTCPeerConnection } from 'react-native-webrtc';

import { NosmaiTwitchException, TWITCH_WHIP_URL, type GoLiveOptions, type TwitchState, type TwitchStats } from './types';
import { publishWhip, WhipError, type WhipSession } from './whip';

type StateListener = (state: TwitchState, detail?: string) => void;

const DEFAULT_ICE = [{ urls: 'stun:stun.l.google.com:19302' }];

/** react-native-webrtc, loaded on first use so this library never fails at import time. */
function webrtc(): { RTCPeerConnection: new (configuration: object) => RTCPeerConnection } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('react-native-webrtc');
}

function redact(text: string, key: string): string {
  return key ? text.split(key).join('<stream-key>') : text;
}

/**
 * Go live on Twitch with Nosmai-processed video.
 *
 * Nosmai owns the camera and the preview (show a `NosmaiCameraView` and keep it mounted). This bridge turns Nosmai's frames into a
 * WebRTC video track (through `react-native-nosmai-webrtc-bridge`) and publishes it to Twitch's WebRTC ingest (WHIP) with your stream
 * key. Audio is not sent.
 *
 * ```ts
 * await NosmaiTwitchBridge.initialize({ androidLicenseKey, iosLicenseKey });
 * // <NosmaiCameraView … />, then NosmaiTwitchBridge.effects.startProcessing()
 * await NosmaiTwitchBridge.goLive({ streamKey });      // resolves once the media is connected
 * const stats = await NosmaiTwitchBridge.stats();      // fps, resolution, bitrate, key frames
 * await NosmaiTwitchBridge.stop();
 * ```
 */
class NosmaiTwitchBridgeApi {
  private current: TwitchState = 'idle';
  private listeners = new Set<StateListener>();
  private pc: RTCPeerConnection | null = null;
  private session: WhipSession | null = null;
  private stream: MediaStream | null = null;
  private key = '';
  private screenOn = false;
  /** Bumped by `stop()` and by every new `goLive()`, so a stale attempt can tell it was abandoned. */
  private generation = 0;
  private lastBytes: { bytes: number; at: number } | null = null;

  /** Nosmai's effects API: beauty, makeup, filters, AR effects, backgrounds, cloud filters, camera switching. */
  get effects() {
    return NosmaiWebRTCBridge.effects;
  }

  /** The WebRTC bridge underneath, for apps that also need its lower-level API. */
  get webrtc() {
    return NosmaiWebRTCBridge;
  }

  get state(): TwitchState {
    return this.current;
  }

  get isLive(): boolean {
    return this.current === 'live';
  }

  get isInitialized(): boolean {
    return NosmaiWebRTCBridge.isInitialized;
  }

  /** Initializes Nosmai with the license key of the platform (see `NosmaiWebRTCBridge.initialize`). Call once, before the preview. */
  initialize(keys: { androidLicenseKey?: string; iosLicenseKey?: string }): Promise<void> {
    return NosmaiWebRTCBridge.initialize(keys);
  }

  /** Camera permission (Android runtime permission; iOS asks on first use). The microphone is not needed: no audio is sent. */
  requestPermissions(): Promise<{ camera: boolean }> {
    return NosmaiWebRTCBridge.requestPermissions({ microphone: false }).then(({ camera }) => ({ camera }));
  }

  /** Keeps the screen on (or lets it lock again). `goLive` does it by itself; a viewer screen can use it too. */
  keepScreenOn(on: boolean): Promise<void> {
    return NosmaiWebRTCBridge.keepScreenOn(on);
  }

  /** Subscribes to state changes. Returns the unsubscribe function. */
  onStateChange(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setState(next: TwitchState, detail?: string): void {
    this.current = next;
    this.listeners.forEach(listener => listener(next, detail));
  }

  /**
   * Starts the broadcast. Needs `initialize` and a processing `NosmaiCameraView`. Resolves when Twitch accepted the stream and the
   * media is connected (state `live`). Rejects with `NosmaiTwitchException`: `missing_stream_key`, `already_live`, `rejected` (Twitch
   * refused the offer: wrong key, a stream already live, ...), `connection_timeout`, `connection_failed`, `cancelled` (`stop()` was
   * called meanwhile) or `native_error`.
   */
  async goLive(options: GoLiveOptions): Promise<void> {
    const key = options.streamKey?.trim() ?? '';
    if (!key) throw new NosmaiTwitchException('missing_stream_key', 'Pass the Twitch stream key.');
    if (this.current === 'connecting' || this.current === 'live' || this.current === 'stopping') {
      throw new NosmaiTwitchException('already_live', 'A broadcast is already running; call stop() first.');
    }
    const generation = (this.generation += 1);
    const cancelled = () => this.generation !== generation;
    this.key = key;
    this.lastBytes = null;
    this.setState('connecting');
    if (options.keepScreenOn !== false) {
      this.screenOn = true;
      void NosmaiWebRTCBridge.keepScreenOn(true);
    }
    try {
      const stream = await NosmaiWebRTCBridge.createVideoStream();
      this.stream = stream;
      if (cancelled()) throw new NosmaiTwitchException('cancelled', 'Stopped while starting.');

      const pc = new (webrtc().RTCPeerConnection)({ iceServers: options.iceServers ?? DEFAULT_ICE, bundlePolicy: 'max-bundle' });
      this.pc = pc;
      const connected = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new NosmaiTwitchException('connection_timeout', 'The media did not connect to Twitch in time.')),
          options.connectTimeoutMs ?? 20_000,
        );
        pc.addEventListener('connectionstatechange', () => {
          if (this.pc !== pc) return;
          if (pc.connectionState === 'connected') {
            clearTimeout(timer);
            if (this.current === 'connecting') this.setState('live');
            resolve();
          } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
            clearTimeout(timer);
            if (this.current === 'connecting' || this.current === 'live') this.setState('failed', 'The connection to Twitch was lost.');
            reject(new NosmaiTwitchException('connection_failed', 'The connection to Twitch was lost.'));
          }
        });
      });
      connected.catch(() => {});

      this.session = await publishWhip(pc, stream, {
        url: options.whipUrl ?? TWITCH_WHIP_URL,
        token: key,
        maxBitrateKbps: options.maxBitrateKbps ?? 1500,
        scaleDownBy: options.scaleDownBy ?? 1,
        isCancelled: cancelled,
      });
      await connected;
      if (cancelled()) throw new NosmaiTwitchException('cancelled', 'Stopped while starting.');
    } catch (e) {
      const wasCancelled = cancelled() || (e instanceof WhipError && e.status === 0) || (e instanceof NosmaiTwitchException && e.code === 'cancelled');
      if (wasCancelled) {
        // stop() owns the cleanup and the final state.
        throw e instanceof NosmaiTwitchException ? e : new NosmaiTwitchException('cancelled', 'Stopped while starting.');
      }
      await this.release();
      const message = redact(e instanceof Error ? e.message : String(e), key);
      this.setState('failed', message);
      if (e instanceof NosmaiTwitchException) throw new NosmaiTwitchException(e.code, message, e.status);
      if (e instanceof WhipError) throw new NosmaiTwitchException('rejected', message, e.status);
      throw new NosmaiTwitchException('native_error', message);
    }
  }

  /** Ends the broadcast (Twitch first, then the video source, then the peer connection). Safe to call at any time and twice. */
  async stop(): Promise<void> {
    this.generation += 1;
    if (this.current === 'idle' || this.current === 'stopped') {
      await this.release();
      return;
    }
    this.setState('stopping');
    await this.release();
    this.setState('stopped');
  }

  private async release(): Promise<void> {
    const session = this.session;
    const pc = this.pc;
    this.session = null;
    this.pc = null;
    this.stream = null;
    this.lastBytes = null;
    // Tell Twitch, stop producing frames, then close the peer connection: in that order.
    await session?.close();
    try {
      await NosmaiWebRTCBridge.stopStreaming();
    } catch {
      /* Already stopped. */
    }
    pc?.close();
    if (this.screenOn) {
      this.screenOn = false;
      void NosmaiWebRTCBridge.keepScreenOn(false);
    }
  }

  /** Numbers measured natively and by WebRTC. Call about once a second while live. Bitrate is measured between two calls. */
  async stats(): Promise<TwitchStats> {
    const native = await NosmaiWebRTCBridge.stats();
    const pc = this.pc;
    let out: Record<string, number> | undefined;
    if (pc) {
      try {
        const report = await pc.getStats();
        report.forEach((entry: Record<string, unknown>) => {
          if (entry.type === 'outbound-rtp' && (entry.kind === 'video' || entry.mediaType === 'video')) out = entry as Record<string, number>;
        });
      } catch {
        out = undefined;
      }
    }
    const now = Date.now();
    let kbps = 0;
    if (out?.bytesSent != null) {
      if (this.lastBytes && now > this.lastBytes.at) kbps = ((out.bytesSent - this.lastBytes.bytes) * 8) / (now - this.lastBytes.at);
      this.lastBytes = { bytes: out.bytesSent, at: now };
    }
    return {
      state: this.current,
      connection: pc?.connectionState ?? 'closed',
      fps: out?.framesPerSecond ?? 0,
      width: out?.frameWidth ?? native.width,
      height: out?.frameHeight ?? native.height,
      bitrateKbps: Math.max(0, kbps),
      keyFrames: out?.keyFramesEncoded ?? 0,
      nosmaiFps: native.nosmaiFps,
      sendFps: native.sendFps,
      framesSent: native.framesSent,
      framesDropped: native.framesDropped,
      transport: native.transport,
      lastError: redact(native.lastError, this.key),
    };
  }

  /** @internal Tests only. */
  resetForTesting(): void {
    this.current = 'idle';
    this.listeners.clear();
    this.pc = null;
    this.session = null;
    this.stream = null;
    this.key = '';
    this.screenOn = false;
    this.generation = 0;
    this.lastBytes = null;
  }
}

export const NosmaiTwitchBridge = new NosmaiTwitchBridgeApi();
