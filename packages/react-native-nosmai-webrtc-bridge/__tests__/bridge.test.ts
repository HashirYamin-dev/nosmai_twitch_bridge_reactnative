import { Platform } from 'react-native';

import type { NativeBridge } from '../src/nativeBridge';

type LicenseListener = (status: string) => void;

// The native pieces are stood in for: Nosmai's SDK and react-native-webrtc.
const mockSdk = {
  initialize: jest.fn<Promise<boolean>, [string]>(),
  addLicenseStatusChangedListener: jest.fn<{ remove: () => void }, [LicenseListener]>(),
};
jest.mock('@nosmai/react-native-effects-sdk', () => ({ NosmaiCameraSdk: mockSdk }));

const mockCreated: Array<Record<string, unknown>> = [];
const mockStreams: Array<unknown[]> = [];
jest.mock('react-native-webrtc', () => ({
  MediaStreamTrack: class {
    info: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.info = options;
      mockCreated.push(options);
    }
  },
  MediaStream: class {
    tracks: unknown[];
    constructor(tracks: unknown[]) {
      this.tracks = tracks;
      mockStreams.push(tracks);
    }
    getTracks() {
      return this.tracks;
    }
  },
}));

import { NosmaiWebRTCBridge } from '../src/nosmaiWebRTCBridge';

let license: LicenseListener = () => {};
let removed = 0;
let order: string[];
let native: NativeBridge & { published: unknown[] };

function makeBridge(overrides: Partial<NativeBridge> = {}) {
  const bridge: NativeBridge & { published: unknown[] } = {
    published: [],
    registerShareContext: async () => {
      order.push('registerShareContext');
      return 7;
    },
    startStreaming: async () => {
      order.push('startStreaming');
      return { trackId: 'trk-1', label: 'nosmai' };
    },
    stopStreaming: async () => {
      order.push('stopStreaming');
    },
    isStreaming: async () => true,
    setRotation: async d => {
      order.push(`rotation:${d}`);
    },
    stats: async () => ({ streaming: true, framesIn: 300, sent: 290, dropped: 2, inputFps: 30.1, txFps: 29.7, width: 720, height: 1280, transport: 'texture', lastError: '' }),
    version: async () => 'JitsiWebRTC 155.0.0',
    ...overrides,
  };
  return bridge;
}

async function ready() {
  const init = NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  license('valid');
  await init;
}

beforeEach(() => {
  jest.useFakeTimers();
  NosmaiWebRTCBridge.resetForTesting();
  order = [];
  mockCreated.length = 0;
  mockStreams.length = 0;
  native = makeBridge();
  NosmaiWebRTCBridge.setBridgeForTesting(native);
  removed = 0;
  mockSdk.initialize.mockReset().mockImplementation(async () => {
    order.push('nosmai.initialize');
    return true;
  });
  mockSdk.addLicenseStatusChangedListener.mockReset().mockImplementation(listener => {
    license = listener;
    return { remove: () => void (removed += 1) };
  });
  jest.replaceProperty(Platform, 'OS', 'android');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('registers the share context before Nosmai initializes, then accepts a valid license', async () => {
  await ready();
  expect(order).toEqual(['registerShareContext', 'nosmai.initialize']);
  expect(mockSdk.initialize).toHaveBeenCalledWith('K');
  expect(NosmaiWebRTCBridge.isInitialized).toBe(true);
  expect(removed).toBe(1);
  await NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'x' });
  expect(mockSdk.initialize).toHaveBeenCalledTimes(1);
});

test('uses the iOS key on iOS', async () => {
  jest.replaceProperty(Platform, 'OS', 'ios');
  const init = NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'A', iosLicenseKey: 'I' });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  license('valid');
  await init;
  expect(mockSdk.initialize).toHaveBeenCalledWith('I');
});

test('requires a key, and rejects an invalid license or a native refusal', async () => {
  await expect(NosmaiWebRTCBridge.initialize({ iosLicenseKey: 'I' })).rejects.toMatchObject({ code: 'missing_license_key' });
  const init = NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' });
  const assertion = expect(init).rejects.toMatchObject({ code: 'license_rejected' });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  license('invalid');
  await assertion;
  expect(NosmaiWebRTCBridge.isInitialized).toBe(false);

  mockSdk.initialize.mockRejectedValueOnce(new Error('package mismatch'));
  await expect(NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' })).rejects.toMatchObject({ code: 'license_rejected', message: 'package mismatch' });
});

test('a failed share context stops initialization with its code', async () => {
  NosmaiWebRTCBridge.setBridgeForTesting(
    makeBridge({
      registerShareContext: async () => {
        throw Object.assign(new Error('see logcat'), { code: 'SHARE_CTX' });
      },
    }),
  );
  await expect(NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' })).rejects.toMatchObject({ code: 'SHARE_CTX' });
  expect(mockSdk.initialize).not.toHaveBeenCalled();
});

test('goes on when Nosmai gives no verdict in time (offline, cached license)', async () => {
  const init = NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' });
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  jest.advanceTimersByTime(10_001);
  await init;
  expect(NosmaiWebRTCBridge.isInitialized).toBe(true);
});

test('createVideoTrack wraps the native track id as a local video track', async () => {
  await ready();
  await NosmaiWebRTCBridge.createVideoTrack();
  expect(mockCreated[0]).toMatchObject({ id: 'trk-1', kind: 'video', remote: false, enabled: true, readyState: 'live', peerConnectionId: -1 });
  expect(mockCreated[0].settings).toMatchObject({ width: 720, height: 1280, frameRate: 30 });
});

test('createVideoStream puts that track in a MediaStream', async () => {
  await ready();
  const stream = (await NosmaiWebRTCBridge.createVideoStream()) as unknown as { getTracks(): unknown[] };
  expect(stream.getTracks()).toHaveLength(1);
  expect(mockStreams).toHaveLength(1);
  expect(order).toContain('startStreaming');
});

test('createVideoTrack needs initialize first and reports native failures', async () => {
  await expect(NosmaiWebRTCBridge.createVideoTrack()).rejects.toMatchObject({ code: 'not_initialized' });
  await ready();
  NosmaiWebRTCBridge.setBridgeForTesting(
    makeBridge({
      startStreaming: async () => {
        throw Object.assign(new Error('no frames'), { code: 'START_FAILED' });
      },
    }),
  );
  await expect(NosmaiWebRTCBridge.createVideoTrack()).rejects.toMatchObject({ code: 'START_FAILED', message: 'no frames' });
});

test('stop, rotation, stats and version go to the native side', async () => {
  await NosmaiWebRTCBridge.stopStreaming();
  await NosmaiWebRTCBridge.setRotation(90);
  expect(order).toEqual(['stopStreaming', 'rotation:90']);
  expect(await NosmaiWebRTCBridge.isStreaming()).toBe(true);
  expect(await NosmaiWebRTCBridge.stats()).toMatchObject({ streaming: true, framesFromNosmai: 300, framesSent: 290, nosmaiFps: 30.1, sendFps: 29.7, transport: 'texture' });
  expect(await NosmaiWebRTCBridge.webrtcVersion()).toBe('JitsiWebRTC 155.0.0');
  NosmaiWebRTCBridge.setBridgeForTesting(makeBridge({ stats: async () => { throw new Error('x'); } }));
  expect((await NosmaiWebRTCBridge.stats()).streaming).toBe(false);
});

test('refuses unsupported platforms', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  await expect(NosmaiWebRTCBridge.initialize({ androidLicenseKey: 'K' })).rejects.toMatchObject({ code: 'unsupported_platform' });
});
