import { NativeModules, Platform } from 'react-native';

import type { NosmaiTrackInfo } from './types';

/** Thin wrapper over the native module; replaceable in tests. */
export interface NativeBridge {
  /** Android: joins the WebRTC engine's EGL share group (call before Nosmai initializes). iOS: no-op, resolves 0. */
  registerShareContext(): Promise<number>;
  startStreaming(): Promise<NosmaiTrackInfo>;
  stopStreaming(): Promise<void>;
  isStreaming(): Promise<boolean>;
  setRotation(degrees: number): Promise<void>;
  stats(): Promise<unknown>;
  version(): Promise<string>;
  /** Optional: keep the screen on (iOS suspends a locked app, which stops the stream). */
  setKeepScreenOn?(on: boolean): Promise<void>;
}

interface NativeModuleShape {
  registerShareContext(): Promise<number | null>;
  startStreaming(): Promise<{ trackId?: string; label?: string } | null>;
  stopStreaming(): Promise<unknown>;
  isStreaming(): Promise<boolean>;
  setRotation(degrees: number): Promise<unknown>;
  stats(): Promise<unknown>;
  version(): Promise<{ webrtc?: string } | null>;
  setKeepScreenOn?(on: boolean): void;
}

function nativeModule(): NativeModuleShape {
  const module = NativeModules.NosmaiWebRTCBridge as NativeModuleShape | undefined;
  if (!module) {
    throw new Error(
      `react-native-nosmai-webrtc-bridge is not linked on ${Platform.OS}. Rebuild the native app ` +
        '(it cannot run in Expo Go) and check that autolinking found the library.',
    );
  }
  return module;
}

class DefaultNativeBridge implements NativeBridge {
  async registerShareContext(): Promise<number> {
    return (await nativeModule().registerShareContext()) ?? 0;
  }

  async startStreaming(): Promise<NosmaiTrackInfo> {
    const result = await nativeModule().startStreaming();
    if (!result?.trackId) throw new Error('The native bridge returned no track id.');
    return { trackId: result.trackId, label: result.label ?? 'nosmai' };
  }

  async stopStreaming(): Promise<void> {
    await nativeModule().stopStreaming();
  }

  isStreaming(): Promise<boolean> {
    return nativeModule().isStreaming();
  }

  async setRotation(degrees: number): Promise<void> {
    await nativeModule().setRotation(degrees);
  }

  stats(): Promise<unknown> {
    return nativeModule().stats();
  }

  async setKeepScreenOn(on: boolean): Promise<void> {
    nativeModule().setKeepScreenOn?.(on);
  }

  async version(): Promise<string> {
    return (await nativeModule().version())?.webrtc ?? '';
  }
}

export const defaultBridge: NativeBridge = new DefaultNativeBridge();

/** Error shape of a rejected native promise. */
export function asNativeError(error: unknown): { code: string; message: string } {
  if (error && typeof error === 'object') {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return {
      code: typeof code === 'string' && code ? code : 'native_error',
      message: typeof message === 'string' && message ? message : String(error),
    };
  }
  return { code: 'native_error', message: String(error) };
}
