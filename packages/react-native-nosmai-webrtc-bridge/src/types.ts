/** Thrown for setup and native problems the app can fix. */
export class NosmaiWebRTCException extends Error {
  /** Stable identifier, e.g. `missing_license_key`, `license_rejected`, `SHARE_CTX` or `START_FAILED`. */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'NosmaiWebRTCException';
    this.code = code;
  }

  toString(): string {
    return `NosmaiWebRTCException(${this.code}): ${this.message}`;
  }
}

/** Frame-pipeline numbers measured by the native bridge. */
export interface NosmaiWebRTCStats {
  /** Whether frames are currently being published. */
  streaming: boolean;
  /** Processed frames Nosmai delivered. */
  framesFromNosmai: number;
  /** Frames handed to WebRTC. */
  framesSent: number;
  /** Frames skipped because the pipeline was busy. */
  framesDropped: number;
  /** Frames per second Nosmai rendered (the preview's frame rate). */
  nosmaiFps: number;
  /** Frames per second handed to WebRTC. */
  sendFps: number;
  /** Size of the frames handed to WebRTC. */
  width: number;
  height: number;
  /** `texture` (Android GPU, zero copy) or `pixelBuffer` (iOS). */
  transport: string;
  /** Why the pipeline dropped frames or failed, if it did. */
  lastError: string;
}

export const emptyStats: NosmaiWebRTCStats = Object.freeze({
  streaming: false,
  framesFromNosmai: 0,
  framesSent: 0,
  framesDropped: 0,
  nosmaiFps: 0,
  sendFps: 0,
  width: 0,
  height: 0,
  transport: '',
  lastError: '',
});

/** Parses the native `stats()` sample. */
export function statsFromNative(raw: unknown): NosmaiWebRTCStats {
  const m: Record<string, unknown> = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const num = (k: string): number => {
    const v = m[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  return {
    streaming: m.streaming === true,
    framesFromNosmai: Math.round(num('framesIn')),
    framesSent: Math.round(num('sent')),
    framesDropped: Math.round(num('dropped')),
    nosmaiFps: num('inputFps'),
    sendFps: num('txFps'),
    width: Math.round(num('width')),
    height: Math.round(num('height')),
    transport: m.transport == null ? '' : String(m.transport),
    lastError: m.lastError == null ? '' : String(m.lastError),
  };
}

/** What `startStreaming` returns: the id of the WebRTC track registered in `react-native-webrtc`. */
export interface NosmaiTrackInfo {
  trackId: string;
  label: string;
}
