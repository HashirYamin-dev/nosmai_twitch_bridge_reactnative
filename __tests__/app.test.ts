import { configFrom, configHint, viewerHint, DEFAULT_WHIP_URL } from '../src/config';
import { statsLines } from '../src/StatsOverlay';

const KEY = 'live_000_exampleKey';

test('maps the config and falls back to defaults', () => {
  const config = configFrom({ NOSMAI_LICENSE_KEY: 'a', TWITCH_STREAM_KEY: ` ${KEY} ` });
  expect(config.nosmaiIosLicenseKey).toBe('a');
  expect(config.twitchStreamKey).toBe(KEY);
  expect(config.twitchWhipUrl).toBe(DEFAULT_WHIP_URL);
  expect(configFrom({ AUTO_START: '1', AUTO_STOP_AFTER: '45' })).toMatchObject({ autoStart: true, autoStopAfter: 45 });
  expect(configFrom({ TWITCH_MAX_BITRATE_KBPS: '1200', TWITCH_SCALE_DOWN: '2' })).toMatchObject({ maxBitrateKbps: 1200, scaleDownBy: 2 });
});

test('explains a missing key or a non-https endpoint', () => {
  expect(configHint(configFrom({}))).toContain('TWITCH_STREAM_KEY');
  expect(configHint(configFrom({ TWITCH_STREAM_KEY: KEY, TWITCH_WHIP_URL: 'http://x' }))).toContain('https');
  expect(configHint(configFrom({ TWITCH_STREAM_KEY: KEY }))).toBeNull();
});

test('the viewer needs a channel name, and accepts a pasted channel URL', () => {
  expect(viewerHint(configFrom({}))).toContain('channel name');
  expect(viewerHint(configFrom({ TWITCH_CHANNEL: 'some_channel' }))).toBeNull();
  expect(configFrom({ TWITCH_CHANNEL: 'https://www.twitch.tv/some_channel' }).twitchChannel).toBe('some_channel');
  expect(configFrom({ AUTO_ROLE: 'viewer' }).autoRole).toBe('viewer');
  expect(configFrom({ AUTO_ROLE: 'nope' }).autoRole).toBe('');
});

test('stats overlay lines for the live view', () => {
  const lines = statsLines({ fps: 30, width: 720, height: 1280, bitrateKbps: 2100, connection: 'connected', nosmaiFps: 30, sendFps: 30 }, true);
  expect(lines.headline).toContain('30.0');
  expect(lines.lines.join('\n')).toContain('2100 kbps');
});
