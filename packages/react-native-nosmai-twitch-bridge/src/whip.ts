import { RTCRtpSender, type MediaStream, type RTCPeerConnection } from 'react-native-webrtc';

/**
 * Limits the advertised H.264 level to 3.1 (enough for 720x1280 at 30 fps). iOS offers level 5.2, which Twitch's ingest does not
 * accept ("h264 codec is missing in the SDP offer"); Android already offers 3.1.
 */
export function limitH264Level(sdp: string): string {
  return sdp.replace(/(profile-level-id=[0-9a-fA-F]{4})([0-9a-fA-F]{2})/g, (match, prefix: string, level: string) =>
    parseInt(level, 16) > 0x1f ? `${prefix}1f` : match,
  );
}

/** The video section of an SDP, reduced to what matters for codec negotiation (no addresses, no keys). */
export function describeVideoCodecs(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  const start = lines.findIndex(line => line.startsWith('m=video'));
  if (start < 0) return 'no video section';
  const out: string[] = [lines[start]];
  for (let i = start + 1; i < lines.length && !lines[i].startsWith('m='); i += 1) {
    if (/^a=(rtpmap|fmtp):/.test(lines[i]) && !/rtx|red|ulpfec|flexfec/i.test(lines[i])) out.push(lines[i]);
  }
  return out.join(' | ');
}

/** The server rejected the offer (wrong key, unsupported codec, a stream already live, ...). */
export class WhipError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'WhipError';
    this.status = status;
  }
}

export interface WhipSession {
  /** The server-side resource of this session (from the `Location` header), if it sent one. */
  resourceUrl: string | null;
  /** Ends the session on the server (HTTP DELETE). Never throws. */
  close(): Promise<void>;
}

export interface WhipOptions {
  /** The WHIP endpoint. */
  url: string;
  /** The bearer token (for Twitch: the stream key). */
  token: string;
  /** Upper bound for the video bitrate in kbps (default 2500). */
  maxBitrateKbps?: number;
  /** Sends the video this many times smaller (1 = as produced). Use factors that keep both sides even (1.5, 2): hardware H.264 encoders refuse odd sizes and send nothing. */
  scaleDownBy?: number;
  /** Returns true when the caller has stopped meanwhile: the session is then abandoned instead of applying the answer. */
  isCancelled?: () => boolean;
  /** Wait at most this long for ICE gathering before sending the offer (default 4000 ms). */
  gatheringTimeoutMs?: number;
}

/** Whether `pc.close()` already ran (the typings of react-native-webrtc leave `closed` out of the signalling states). */
function isClosed(pc: RTCPeerConnection): boolean {
  return (pc.signalingState as string) === 'closed' || pc.connectionState === 'closed';
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  return new Promise<void>(resolve => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, timeoutMs);
    pc.addEventListener('icegatheringstatechange', () => {
      if (pc.iceGatheringState === 'complete') {
        clearTimeout(timer);
        resolve();
      }
    });
  });
}

/** Puts H.264 first for the video transceivers: Twitch's WebRTC ingest only takes H.264 video. */
function preferH264(pc: RTCPeerConnection): void {
  try {
    const capabilities = RTCRtpSender.getCapabilities('video');
    if (!capabilities) return;
    const h264 = capabilities.codecs.filter(codec => codec.mimeType.toLowerCase() === 'video/h264');
    const others = capabilities.codecs.filter(codec => codec.mimeType.toLowerCase() !== 'video/h264');
    if (h264.length === 0) return;
    for (const transceiver of pc.getTransceivers()) {
      if (transceiver.sender.track?.kind === 'video') transceiver.setCodecPreferences([...h264, ...others]);
    }
  } catch {
    /* Keep the default order. */
  }
}

async function tuneVideo(pc: RTCPeerConnection, kbps: number, scaleDownBy: number): Promise<void> {
  for (const sender of pc.getSenders()) {
    if (sender.track?.kind !== 'video') continue;
    try {
      const parameters = sender.getParameters();
      if (!parameters.encodings?.length) parameters.encodings = [{ active: true }];
      parameters.encodings[0].maxBitrate = kbps * 1000;
      if (scaleDownBy > 1) parameters.encodings[0].scaleResolutionDownBy = scaleDownBy;
      await sender.setParameters(parameters);
    } catch {
      /* The default (adaptive) bitrate is fine. */
    }
  }
}

/**
 * Publishes `stream` on `pc` to a WHIP endpoint (RFC 9725): the offer goes out in one HTTP POST, the answer comes back in the
 * response. Resolves once the answer is applied (the media then connects through the peer connection's own state changes).
 */
export async function publishWhip(pc: RTCPeerConnection, stream: MediaStream, options: WhipOptions): Promise<WhipSession> {
  stream.getTracks().forEach(track => pc.addTrack(track, stream));
  // Twitch's ingest refuses an offer without an Opus audio section ("opus codec is missing"). With no audio track to send, add an
  // audio transceiver that only announces the codec: no microphone is opened and no audio is sent.
  if (stream.getAudioTracks().length === 0) pc.addTransceiver('audio', { direction: 'sendonly' });
  preferH264(pc);
  await tuneVideo(pc, options.maxBitrateKbps ?? 2500, options.scaleDownBy ?? 1);

  const offer = await pc.createOffer({});
  await pc.setLocalDescription({ type: 'offer', sdp: limitH264Level(offer.sdp) } as never);
  await waitForIceGathering(pc, options.gatheringTimeoutMs ?? 4000);
  if (options.isCancelled?.() || isClosed(pc)) throw new WhipError(0, 'cancelled');
  const sdp = pc.localDescription?.sdp ?? offer.sdp;

  const response = await fetch(options.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/sdp', Authorization: `Bearer ${options.token}` },
    body: sdp,
  });
  const body = await response.text();
  const location = response.headers.get('location');
  let resourceUrl: string | null = null;
  if (location) {
    try {
      resourceUrl = new URL(location, options.url).toString();
    } catch {
      resourceUrl = location;
    }
  }
  // Stopped (and the peer connection closed) while the request was in flight: applying the answer to a closed peer connection
  // crashes the native module, so end the server-side session and give up.
  if (options.isCancelled?.() || isClosed(pc)) {
    if (resourceUrl && (response.status === 201 || response.status === 200)) {
      try {
        await fetch(resourceUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${options.token}` } });
      } catch {
        /* The session times out on its own. */
      }
    }
    throw new WhipError(0, 'cancelled');
  }
  if (response.status !== 201 && response.status !== 200) {
    throw new WhipError(response.status, `The server answered ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`);
  }
  await pc.setRemoteDescription({ type: 'answer', sdp: body } as never);

  return {
    resourceUrl,
    async close() {
      if (!resourceUrl) return;
      try {
        await fetch(resourceUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${options.token}` } });
      } catch {
        /* Closing the peer connection ends the session anyway. */
      }
    },
  };
}
