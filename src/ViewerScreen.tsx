import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { NosmaiTwitchBridge } from 'react-native-nosmai-twitch-bridge';

import { viewerHint, type AppConfig } from './config';
import { debugLog } from './debugLog';
import { BigButton, colors, RoundButton } from './ui';

interface Props {
  config: AppConfig;
  onExit: () => void;
}

type Phase = 'loading' | 'ready' | 'playing' | 'offline' | 'blocked' | 'failed';

interface PlayerStats {
  fps?: number;
  videoResolution?: string;
  hlsLatencyBroadcaster?: number;
  bufferSize?: number;
  skippedFrames?: number;
  codecs?: string;
}

/**
 * Twitch's own embed player, driven through its JavaScript API so the viewer can read the playback statistics.
 *
 * After a stall the player resumes where it paused instead of jumping back to the live edge, so every rebuffer adds its length to
 * the delay. When the delay passes `catchUpAboveSeconds` the player is created again, which starts at the live edge.
 */
function playerHtml(channel: string, catchUpAboveSeconds: number): string {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body,#p{margin:0;height:100%;background:#000;overflow:hidden}</style></head><body><div id="p"></div>
<script src="https://player.twitch.tv/js/embed/v1.js"></script>
<script>
function post(o){window.ReactNativeWebView.postMessage(JSON.stringify(o));}
post({t: 'dbg', text: 'boot twitch=' + (typeof Twitch)});
var player = null, interval = null, lowSeconds = 0, downgraded = false, lastRecreate = 0, recreations = 0;
function smallestQuality() {
  var best = null, bestHeight = 1e9;
  (player.getQualities() || []).forEach(function(q){
    var m = /(\\d+)p/.exec(q.name || q.group || '');
    var h = m ? parseInt(m[1], 10) : null;
    if (h && h < bestHeight && !/auto/i.test(q.group || '')) { best = q; bestHeight = h; }
  });
  return best;
}
function create() {
  if (interval) clearInterval(interval);
  document.getElementById('p').innerHTML = '';
  lowSeconds = 0; downgraded = false;
  try {
    player = new Twitch.Player('p', {channel: ${JSON.stringify(channel)}, parent: ['localhost'], width: '100%', height: '100%',
      muted: true, autoplay: true, controls: false});
    ['READY','ONLINE','OFFLINE','PLAYING','PLAYBACK_BLOCKED','ENDED','PAUSE','PLAY'].forEach(function(name){
      player.addEventListener(Twitch.Player[name], function(){ post({t: 'event', name: name}); });
    });
    player.addEventListener(Twitch.Player.READY, function(){ player.setMuted(true); player.play(); });
    // iOS web views may refuse the first autoplay (PLAYBACK_BLOCKED): ask again, muted, until it plays.
    player.addEventListener(Twitch.Player.PLAYBACK_BLOCKED, function(){
      setTimeout(function(){ try { player.setMuted(true); player.play(); } catch (e) {} }, 1500);
    });
    interval = setInterval(function(){
      var s = {};
      try { s = player.getPlaybackStats(); } catch (e) {}
      var playing = !player.isPaused() && !player.getEnded();
      // A slow phone decodes the big rendition at a few frames per second: switch once to the smallest one, if there is one.
      if (playing && !downgraded && s.fps !== undefined && s.fps < 12 && s.videoResolution) { lowSeconds++; } else { lowSeconds = 0; }
      if (lowSeconds >= 6 && !downgraded) {
        downgraded = true;
        var q = smallestQuality();
        if (q) { try { player.setQuality(q.group); post({t: 'dbg', text: 'low fps: switched to ' + (q.name || q.group)}); } catch (e) {} }
      }
      var latency = s.hlsLatencyBroadcaster || 0;
      if (latency > ${catchUpAboveSeconds} && Date.now() - lastRecreate > 30000) {
        lastRecreate = Date.now(); recreations++;
        post({t: 'dbg', text: 'catch-up: latency ' + latency.toFixed(1) + 's, back to the live edge (#' + recreations + ')'});
        create();
        return;
      }
      post({t: 'stats', s: s, paused: player.isPaused(), ended: player.getEnded(), catchUps: recreations});
    }, 1000);
  } catch (e) { post({t: 'error', message: String(e)}); }
}
create();
</script></body></html>`;
}

/** Watches the channel the host broadcasts to, and reports what Twitch actually delivers (frame rate, size, latency). */
export function ViewerScreen({ config, onExit }: Props) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [status, setStatus] = useState('Loading the Twitch player…');
  const [stats, setStats] = useState<PlayerStats>({});
  const phaseRef = useRef<Phase>('loading');
  const hint = viewerHint(config);

  // A locked phone suspends the app (iOS) or turns the screen off: keep it on while watching.
  useEffect(() => {
    void NosmaiTwitchBridge.keepScreenOn(true);
    return () => {
      void NosmaiTwitchBridge.keepScreenOn(false);
    };
  }, []);
  useEffect(() => {
    debugLog(`viewer channel=${config.twitchChannel || '(none)'}`);
  }, [config.twitchChannel]);

  const changePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const onMessage = useCallback(
    (event: WebViewMessageEvent) => {
      let message: { t: string; text?: string; name?: string; s?: PlayerStats; paused?: boolean; ended?: boolean; message?: string; catchUps?: number };
      try {
        message = JSON.parse(event.nativeEvent.data);
      } catch {
        return;
      }
      if (message.t === 'event') {
        if (message.name === 'READY') changePhase('ready');
        else if (message.name === 'PLAYING') changePhase('playing');
        else if (message.name === 'OFFLINE' || message.name === 'ENDED') changePhase('offline');
        else if (message.name === 'PLAYBACK_BLOCKED') changePhase('blocked');
        debugLog(`viewer event=${message.name}`);
      } else if (message.t === 'dbg') {
        debugLog(`viewer dbg ${(message as { text?: string }).text}`);
      } else if (message.t === 'error') {
        changePhase('failed');
        setStatus(`Player error: ${message.message}`);
        debugLog(`viewer error=${message.message}`);
      } else if (message.t === 'stats') {
        const s = message.s ?? {};
        setStats(s);
        debugLog(
          `viewer state=${phaseRef.current} fps=${(s.fps ?? 0).toFixed(0)} ${s.videoResolution ?? '-'} latency=${(s.hlsLatencyBroadcaster ?? 0).toFixed(1)}s ` +
            `buffer=${(s.bufferSize ?? 0).toFixed(1)}s skipped=${s.skippedFrames ?? 0} paused=${message.paused} ended=${message.ended} catchups=${message.catchUps ?? 0}`,
        );
      }
    },
    [changePhase],
  );

  // A channel that does not exist never makes the embed ready: say so instead of showing "loading" forever.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (phaseRef.current === 'loading') {
        setStatus(`The Twitch player did not start. Check that "${config.twitchChannel}" is the right channel name (twitch.tv/<name>) and that the phone is online.`);
        debugLog('viewer no-ready-after-15s');
      }
    }, 15000);
    return () => clearTimeout(timer);
  }, [config.twitchChannel]);

  useEffect(() => {
    if (phase === 'playing') setStatus(`Watching twitch.tv/${config.twitchChannel}`);
    else if (phase === 'offline') setStatus('The channel is offline (no stream received yet)');
    else if (phase === 'blocked') setStatus('Playback was blocked by the player');
    else if (phase === 'ready') setStatus('Player ready, waiting for the stream…');
  }, [phase, config.twitchChannel]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onExit();
      return true;
    });
    return () => subscription.remove();
  }, [onExit]);

  return (
    <View style={styles.root}>
      {hint ? null : (
        <WebView
          style={styles.web}
          originWhitelist={['*']}
          source={{ html: playerHtml(config.twitchChannel, 9), baseUrl: 'https://localhost' }}
          javaScriptEnabled
          domStorageEnabled
          mediaPlaybackRequiresUserAction={false}
          allowsInlineMediaPlayback
          onMessage={onMessage}
          onError={() => {
            changePhase('failed');
            setStatus('The player could not load (network?)');
          }}
        />
      )}
      <SafeAreaView style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <RoundButton label="‹" onPress={onExit} />
          <View style={styles.stateChip}>
            <Text style={styles.stateText}>{phase}</Text>
          </View>
          {phase === 'playing' ? (
            <View style={styles.fpsChip}>
              <Text style={styles.fpsText}>
                {`${(stats.fps ?? 0).toFixed(0)} fps`}
                <Text style={styles.fpsSub}>{`  ${stats.videoResolution ?? ''}  ${(stats.hlsLatencyBroadcaster ?? 0).toFixed(1)}s behind`}</Text>
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.spacer} pointerEvents="none" />
        <Text style={styles.status}>{hint ?? status}</Text>
        <View style={styles.bottom}>
          <BigButton label="Leave" color={colors.red} onPress={onExit} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8 },
  spacer: { flex: 1 },
  stateChip: { backgroundColor: colors.card, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  stateText: { color: '#fff', fontSize: 12 },
  fpsChip: { backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  fpsText: { color: '#4ADE80', fontWeight: 'bold', fontSize: 18 },
  fpsSub: { color: '#fff', fontWeight: 'normal', fontSize: 11 },
  status: { color: '#fff', fontSize: 12, padding: 12 },
  bottom: { paddingHorizontal: 16, paddingBottom: 12 },
});
