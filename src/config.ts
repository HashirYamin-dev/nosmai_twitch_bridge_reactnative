import localConfig from '../config/local.json';

/**
 * Build-time configuration of this example (config/local.json, git-ignored).
 *
 * TWITCH_STREAM_KEY is a secret: anyone with it can broadcast on your channel. Keep it only in config/local.json (never commit it)
 * and reset it in the Twitch dashboard if it ever leaks. A key placed in a built app can be read out of that app, so a real
 * product must fetch a short-lived credential from its own server instead.
 */
export interface AppConfig {
  /** Nosmai key for Android (bound to the application id). */
  nosmaiLicenseKey: string;
  /** Nosmai key for iOS (bound to the bundle identifier). Empty: the Android key is used. */
  nosmaiIosLicenseKey: string;
  /** The channel's primary stream key (Twitch dashboard → Settings → Stream). */
  twitchStreamKey: string;
  /** The channel's login name (the part of twitch.tv/<name>): what the viewer watches. Not secret. */
  twitchChannel: string;
  /** Twitch's WebRTC (WHIP) ingest endpoint. */
  twitchWhipUrl: string;
  /** Upper bound for the video bitrate sent to Twitch, in kbps. */
  maxBitrateKbps: number;
  /** Sends the video this many times smaller. 1: as produced. Use factors that keep both sides even (2): hardware H.264 encoders refuse odd sizes. */
  scaleDownBy: number;
  /** Test automation: open the `host` or `viewer` screen at launch. Empty: show the home screen. */
  autoRole: '' | 'host' | 'viewer';
  /** Test automation: go live as soon as the preview is ready. */
  autoStart: boolean;
  /** Test automation: stop this many seconds after going live (0: never). */
  autoStopAfter: number;
}

type Raw = Record<string, string | undefined>;

export const DEFAULT_WHIP_URL = 'https://g.webrtc.live-video.net:4443/v2/offer';

/** A channel login from what a person typed or pasted (a name or a twitch.tv URL). */
export function cleanChannel(text: string): string {
  return text.trim().replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').replace(/[^A-Za-z0-9_]/g, '');
}

export function configFrom(raw: Raw): AppConfig {
  return {
    nosmaiLicenseKey: raw.NOSMAI_LICENSE_KEY ?? '',
    nosmaiIosLicenseKey: raw.NOSMAI_IOS_LICENSE_KEY || raw.NOSMAI_LICENSE_KEY || '',
    twitchStreamKey: (raw.TWITCH_STREAM_KEY ?? '').trim(),
    twitchChannel: cleanChannel(raw.TWITCH_CHANNEL ?? ''),
    twitchWhipUrl: (raw.TWITCH_WHIP_URL || DEFAULT_WHIP_URL).trim(),
    maxBitrateKbps: Number(raw.TWITCH_MAX_BITRATE_KBPS) > 0 ? Number(raw.TWITCH_MAX_BITRATE_KBPS) : 2500,
    scaleDownBy: Number(raw.TWITCH_SCALE_DOWN) >= 1 ? Number(raw.TWITCH_SCALE_DOWN) : 1,
    autoRole: raw.AUTO_ROLE === 'host' || raw.AUTO_ROLE === 'viewer' ? raw.AUTO_ROLE : '',
    autoStart: raw.AUTO_START === '1',
    autoStopAfter: Number(raw.AUTO_STOP_AFTER) > 0 ? Number(raw.AUTO_STOP_AFTER) : 0,
  };
}

export const appConfig: AppConfig = configFrom(localConfig as Raw);

/** A hint when the viewer cannot work, else null. */
export function viewerHint(config: AppConfig): string | null {
  return config.twitchChannel ? null : 'No channel name. Go back and type your Twitch channel name (the part after twitch.tv/) on the Home screen, or set TWITCH_CHANNEL in config/local.json.';
}

/** A hint when the broadcaster cannot work, else null. */
export function configHint(config: AppConfig): string | null {
  if (!config.twitchStreamKey) return 'TWITCH_STREAM_KEY is not set in config/local.json.';
  if (!/^https:\/\//.test(config.twitchWhipUrl)) return 'TWITCH_WHIP_URL must be an https:// URL.';
  return null;
}

