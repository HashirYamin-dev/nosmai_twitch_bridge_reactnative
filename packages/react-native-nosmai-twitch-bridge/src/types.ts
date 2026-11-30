/** Twitch's WebRTC (WHIP) ingest endpoint. The stream key is sent as the bearer token. */
export const TWITCH_WHIP_URL = 'https://g.webrtc.live-video.net:4443/v2/offer';

export type TwitchState = 'idle' | 'connecting' | 'live' | 'stopping' | 'stopped' | 'failed';

export interface GoLiveOptions {
  /** The channel's primary stream key (Twitch dashboard, Settings, Stream). A secret: never log or ship it in a public app. */
  streamKey: string;
  /** Override Twitch's WHIP endpoint (default {@link TWITCH_WHIP_URL}). */
  whipUrl?: string;
  /** Upper bound for the video bitrate in kbps (default 1500). */
  maxBitrateKbps?: number;
  /** Sends the video this many times smaller (default 1). Keep both sides even (2): hardware H.264 encoders refuse odd sizes. */
  scaleDownBy?: number;
  /** STUN/TURN servers (default: Google STUN). */
  iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }>;
  /** Keep the screen on while live (default true): a locked phone stops the camera and the stream. */
  keepScreenOn?: boolean;
  /** How long to wait for the media to connect after Twitch accepted the offer (default 20000 ms). */
  connectTimeoutMs?: number;
}

/** Numbers measured while live: the native Nosmai pipeline plus what WebRTC is actually sending to Twitch. */
export interface TwitchStats {
  state: TwitchState;
  /** `new`, `connecting`, `connected`, `disconnected`, `failed`, `closed`. */
  connection: string;
  /** Frames per second WebRTC sends, and the size of those frames. */
  fps: number;
  width: number;
  height: number;
  bitrateKbps: number;
  /** Key frames encoded so far. Twitch wants one at least every 2 seconds. */
  keyFrames: number;
  /** Nosmai's own render rate and the rate handed to WebRTC. */
  nosmaiFps: number;
  sendFps: number;
  framesSent: number;
  framesDropped: number;
  transport: string;
  lastError: string;
}

export type TwitchErrorCode =
  | 'missing_stream_key'
  | 'already_live'
  | 'rejected'
  | 'connection_timeout'
  | 'connection_failed'
  | 'cancelled'
  | 'native_error';

export class NosmaiTwitchException extends Error {
  readonly code: TwitchErrorCode;
  /** The HTTP status Twitch answered, for `rejected`. */
  readonly status?: number;

  constructor(code: TwitchErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'NosmaiTwitchException';
    this.code = code;
    this.status = status;
  }
}
