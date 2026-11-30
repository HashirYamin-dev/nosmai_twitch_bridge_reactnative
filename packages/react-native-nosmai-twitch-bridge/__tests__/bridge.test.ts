import { NosmaiTwitchBridge } from '../src/nosmaiTwitchBridge';
import { NosmaiTwitchException, type TwitchState } from '../src/types';

const KEY = 'live_000_exampleKey';

// The WebRTC bridge underneath and react-native-webrtc are stood in for.
const mockOrder: string[] = [];
const mockNative = {
  isInitialized: true,
  effects: {},
  createVideoStream: jest.fn(),
  stopStreaming: jest.fn(),
  keepScreenOn: jest.fn(),
  stats: jest.fn(),
  initialize: jest.fn(),
  requestPermissions: jest.fn(),
};
// A getter: the mock is read when the bridge uses it, after `mockNative` is initialized.
jest.mock('react-native-nosmai-webrtc-bridge', () => ({
  get NosmaiWebRTCBridge() {
    return mockNative;
  },
}));

type Listener = () => void;
const mockPeers: Array<{ closed: boolean; connectionState: string; listeners: Listener[]; stats: Array<Record<string, unknown>> }> = [];
let mockConnectsOnAnswer = true;
jest.mock('react-native-webrtc', () => ({
  RTCRtpSender: { getCapabilities: () => ({ codecs: [{ mimeType: 'video/H264' }] }) },
  RTCPeerConnection: class {
    closed = false;
    connectionState = 'new';
    iceGatheringState = 'complete';
    signalingState = 'stable';
    localDescription = { sdp: 'v=0 offer' };
    listeners: Array<() => void> = [];
    stats: Array<Record<string, unknown>> = [];
    constructor() {
      mockPeers.push(this);
    }
    addEventListener(type: string, listener: () => void) {
      if (type === 'connectionstatechange') this.listeners.push(listener);
    }
    addTrack() {}
    addTransceiver() {}
    getTransceivers() {
      return [];
    }
    getSenders() {
      return [];
    }
    async createOffer() {
      return { type: 'offer', sdp: 'v=0 offer' };
    }
    async setLocalDescription() {}
    async setRemoteDescription() {
      if (mockConnectsOnAnswer) {
        Promise.resolve().then(() => {
          this.connectionState = 'connected';
          this.listeners.forEach(listener => listener());
        });
      }
    }
    async getStats() {
      return { forEach: (callback: (entry: Record<string, unknown>) => void) => this.stats.forEach(callback) };
    }
    close() {
      this.closed = true;
      this.connectionState = 'closed';
      mockOrder.push('pc.close');
    }
  },
}));

const calls: Array<{ method: string; url: string; auth?: string }> = [];
function mockFetch(post: () => Promise<unknown>) {
  global.fetch = jest.fn(async (url: string, init: { method: string; headers?: Record<string, string> }) => {
    calls.push({ method: init.method, url, auth: init.headers?.Authorization });
    if (init.method === 'POST') return post();
    return { status: 200, text: async () => '', headers: { get: () => null } };
  }) as never;
}
const accepted = async () => ({ status: 201, text: async () => 'v=0 answer', headers: { get: () => '/v2/session/abc' } });

beforeEach(() => {
  NosmaiTwitchBridge.resetForTesting();
  mockPeers.length = 0;
  mockOrder.length = 0;
  calls.length = 0;
  mockConnectsOnAnswer = true;
  mockNative.createVideoStream.mockReset().mockResolvedValue({ getTracks: () => [{ kind: 'video' }], getAudioTracks: () => [] });
  mockNative.stopStreaming.mockReset().mockImplementation(async () => void mockOrder.push('stopStreaming'));
  mockNative.keepScreenOn.mockReset().mockResolvedValue(undefined);
  mockNative.stats.mockReset().mockResolvedValue({
    streaming: true, framesFromNosmai: 300, framesSent: 290, framesDropped: 2, nosmaiFps: 30.1, sendFps: 29.7, width: 720, height: 1280, transport: 'texture', lastError: '',
  });
  mockFetch(accepted);
});

test('goLive publishes with the key, reports connecting then live, and keeps the screen on', async () => {
  const states: TwitchState[] = [];
  NosmaiTwitchBridge.onStateChange(state => states.push(state));
  await NosmaiTwitchBridge.goLive({ streamKey: KEY });
  expect(states).toEqual(['connecting', 'live']);
  expect(NosmaiTwitchBridge.isLive).toBe(true);
  expect(calls[0]).toMatchObject({ method: 'POST', auth: `Bearer ${KEY}` });
  expect(mockNative.createVideoStream).toHaveBeenCalledTimes(1);
  expect(mockNative.keepScreenOn).toHaveBeenCalledWith(true);
});

test('stop tells Twitch first, then stops producing, then closes the peer connection', async () => {
  await NosmaiTwitchBridge.goLive({ streamKey: KEY });
  await NosmaiTwitchBridge.stop();
  expect(calls.map(c => c.method)).toEqual(['POST', 'DELETE']);
  expect(mockOrder).toEqual(['stopStreaming', 'pc.close']);
  expect(NosmaiTwitchBridge.state).toBe('stopped');
  expect(mockNative.keepScreenOn).toHaveBeenLastCalledWith(false);
  await NosmaiTwitchBridge.stop(); // twice is fine
});

test('needs a key, and refuses a second broadcast', async () => {
  await expect(NosmaiTwitchBridge.goLive({ streamKey: '  ' })).rejects.toMatchObject({ code: 'missing_stream_key' });
  await NosmaiTwitchBridge.goLive({ streamKey: KEY });
  await expect(NosmaiTwitchBridge.goLive({ streamKey: KEY })).rejects.toMatchObject({ code: 'already_live' });
});

test('a refusal from Twitch becomes `rejected`, hides the key and releases everything', async () => {
  mockFetch(async () => ({ status: 400, text: async () => `bad offer for ${KEY}`, headers: { get: () => null } }));
  const failure = NosmaiTwitchBridge.goLive({ streamKey: KEY });
  await expect(failure).rejects.toBeInstanceOf(NosmaiTwitchException);
  await expect(failure).rejects.toMatchObject({ code: 'rejected', status: 400 });
  await failure.catch(e => expect(String(e.message)).not.toContain(KEY));
  expect(NosmaiTwitchBridge.state).toBe('failed');
  expect(mockNative.stopStreaming).toHaveBeenCalled();
  expect(mockPeers[0].closed).toBe(true);
});

test('stop() while the request is in flight cancels the attempt', async () => {
  let release: () => void = () => {};
  mockFetch(
    () =>
      new Promise(resolve => {
        release = () => resolve(accepted());
      }),
  );
  const attempt = NosmaiTwitchBridge.goLive({ streamKey: KEY });
  await new Promise(resolve => setTimeout(resolve, 0));
  const stopping = NosmaiTwitchBridge.stop();
  release();
  await expect(attempt).rejects.toMatchObject({ code: 'cancelled' });
  await stopping;
  expect(NosmaiTwitchBridge.state).toBe('stopped');
  expect(calls.map(c => c.method)).toEqual(['POST', 'DELETE']);
});

test('a media connection that never comes up times out', async () => {
  mockConnectsOnAnswer = false;
  await expect(NosmaiTwitchBridge.goLive({ streamKey: KEY, connectTimeoutMs: 30 })).rejects.toMatchObject({ code: 'connection_timeout' });
  expect(NosmaiTwitchBridge.state).toBe('failed');
});

test('stats combine the native numbers with what WebRTC sends, bitrate between two calls', async () => {
  await NosmaiTwitchBridge.goLive({ streamKey: KEY });
  const peer = mockPeers[0];
  peer.stats = [{ type: 'outbound-rtp', kind: 'video', framesPerSecond: 30, frameWidth: 720, frameHeight: 1280, bytesSent: 1000, keyFramesEncoded: 4 }];
  const first = await NosmaiTwitchBridge.stats();
  expect(first).toMatchObject({ state: 'live', connection: 'connected', fps: 30, width: 720, height: 1280, keyFrames: 4, nosmaiFps: 30.1, sendFps: 29.7, framesDropped: 2 });
  peer.stats = [{ type: 'outbound-rtp', kind: 'video', framesPerSecond: 30, frameWidth: 720, frameHeight: 1280, bytesSent: 251000, keyFramesEncoded: 5 }];
  await new Promise(resolve => setTimeout(resolve, 20));
  const second = await NosmaiTwitchBridge.stats();
  expect(second.bitrateKbps).toBeGreaterThan(0);
  expect(second.keyFrames).toBe(5);
});
