import { limitH264Level, publishWhip, WhipError } from '../src/whip';

const KEY = 'live_000_exampleKey';

jest.mock('react-native-webrtc', () => ({
  RTCRtpSender: {
    getCapabilities: () => ({ codecs: [{ mimeType: 'video/VP8' }, { mimeType: 'video/H264' }] }),
  },
}));

function fakePeer() {
  const transceiver = { sender: { track: { kind: 'video' } }, setCodecPreferences: jest.fn() };
  return {
    transceiver,
    pc: {
      iceGatheringState: 'complete',
      signalingState: 'have-local-offer',
      connectionState: 'new',
      localDescription: { sdp: 'v=0 offer' },
      addEventListener: jest.fn(),
      addTrack: jest.fn(),
      addTransceiver: jest.fn(),
      getTransceivers: () => [transceiver],
      getSenders: () => [],
      createOffer: jest.fn(async () => ({ type: 'offer', sdp: 'v=0 offer' })),
      setLocalDescription: jest.fn(async () => {}),
      setRemoteDescription: jest.fn(async () => {}),
    },
  };
}
const stream = { getTracks: () => [{ kind: 'video' }], getAudioTracks: () => [] };

test('posts the offer with the bearer token, prefers H.264, adds an Opus section and applies the answer', async () => {
  const { pc, transceiver } = fakePeer();
  const calls: Array<{ url: string; init: Record<string, unknown> }> = [];
  global.fetch = jest.fn(async (url: string, init: Record<string, unknown>) => {
    calls.push({ url, init });
    if (init.method === 'POST') return { status: 201, text: async () => 'v=0 answer', headers: { get: () => '/v2/session/abc' } };
    return { status: 200, text: async () => '', headers: { get: () => null } };
  }) as never;

  const session = await publishWhip(pc as never, stream as never, { url: 'https://ingest.example/v2/offer', token: KEY });
  expect(calls[0].init).toMatchObject({ method: 'POST', body: 'v=0 offer' });
  expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
  expect((calls[0].init.headers as Record<string, string>)['Content-Type']).toBe('application/sdp');
  expect(transceiver.setCodecPreferences.mock.calls[0][0][0].mimeType).toBe('video/H264');
  expect(pc.addTransceiver).toHaveBeenCalledWith('audio', { direction: 'sendonly' });
  expect(pc.setRemoteDescription).toHaveBeenCalledWith({ type: 'answer', sdp: 'v=0 answer' });
  expect(session.resourceUrl).toBe('https://ingest.example/v2/session/abc');

  await session.close();
  expect(calls[1]).toMatchObject({ url: 'https://ingest.example/v2/session/abc', init: { method: 'DELETE' } });
});

test('a rejected offer becomes a WhipError without the key', async () => {
  const { pc } = fakePeer();
  global.fetch = jest.fn(async () => ({ status: 401, text: async () => 'unauthorized', headers: { get: () => null } })) as never;
  const failure = publishWhip(pc as never, stream as never, { url: 'https://ingest.example/v2/offer', token: KEY });
  await expect(failure).rejects.toBeInstanceOf(WhipError);
  await expect(failure).rejects.toMatchObject({ status: 401 });
  await failure.catch(e => expect(String(e.message)).not.toContain(KEY));
});

test('stopping while the request is in flight ends the session and never applies the answer', async () => {
  const { pc } = fakePeer();
  let cancelled = false;
  const calls: string[] = [];
  global.fetch = jest.fn(async (_url: string, init: Record<string, unknown>) => {
    calls.push(String(init.method));
    if (init.method === 'POST') {
      cancelled = true;
      return { status: 201, text: async () => 'v=0 answer', headers: { get: () => '/v2/session/abc' } };
    }
    return { status: 200, text: async () => '', headers: { get: () => null } };
  }) as never;
  const result = publishWhip(pc as never, stream as never, { url: 'https://ingest.example/v2/offer', token: KEY, isCancelled: () => cancelled });
  await expect(result).rejects.toMatchObject({ status: 0, message: 'cancelled' });
  expect(pc.setRemoteDescription).not.toHaveBeenCalled();
  expect(calls).toEqual(['POST', 'DELETE']);
});

test('H.264 level is limited to 3.1, lower levels stay as they are', () => {
  const sdp = 'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c34\r\na=fmtp:98 packetization-mode=1;profile-level-id=42e034\r\na=fmtp:99 profile-level-id=42e01f\r\na=fmtp:100 profile-level-id=420015';
  expect(limitH264Level(sdp)).toBe(
    'a=fmtp:96 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f\r\na=fmtp:98 packetization-mode=1;profile-level-id=42e01f\r\na=fmtp:99 profile-level-id=42e01f\r\na=fmtp:100 profile-level-id=420015',
  );
});
