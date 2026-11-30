import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NosmaiCameraView, NosmaiTwitchBridge, NosmaiTwitchException, type NosmaiFilter, type TwitchState } from 'react-native-nosmai-twitch-bridge';

import { configHint, type AppConfig } from './config';
import { debugLog } from './debugLog';
import { StatsOverlay, type OverlayStats } from './StatsOverlay';
import { BigButton, colors, RoundButton } from './ui';

interface Props {
  config: AppConfig;
  onExit: () => void;
  /** Test automation: go live as soon as the preview is ready. */
  autoStart?: boolean;
  /** Test automation: stop this many seconds after going live (0 or omitted: never). */
  autoStopAfter?: number;
}

type Phase = TwitchState;

const NONE = 'none';
const EMPTY: OverlayStats = { fps: 0, width: 0, height: 0, bitrateKbps: 0, connection: '' };

/**
 * Full 9:16 Nosmai preview; Start Live sends exactly that processed video to Twitch over WebRTC (WHIP). Nosmai
 * owns the camera the whole time; the bridge only turns its frames into a WebRTC track.
 */
export function TwitchScreen({ config, onExit, autoStart, autoStopAfter }: Props) {
  const [nosmaiReady, setNosmaiReady] = useState(false);
  const [previewMounted, setPreviewMounted] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [status, setStatus] = useState('Starting…');
  const [phase, setPhase] = useState<Phase>('idle');
  const [showStats, setShowStats] = useState(true);
  // true: the host's preview looks like what viewers get; false (Nosmai's default) flips it left-right. Preview only.
  const [mirror, setMirror] = useState(true);
  const [filters, setFilters] = useState<NosmaiFilter[]>([]);
  const [activeFilter, setActiveFilter] = useState(NONE);
  const [applying, setApplying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [closing, setClosing] = useState(false);
  const [stats, setStats] = useState<OverlayStats>(EMPTY);
  const statsTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const autoStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoStarted = useRef(false);
  const phaseRef = useRef<Phase>('idle');
  const alive = useRef(true);
  const effects = NosmaiTwitchBridge.effects;

  const changePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    if (alive.current) setPhase(next);
  }, []);

  // Permissions, then Nosmai (the share context is registered inside initialize, before Nosmai starts).
  useEffect(() => {
    alive.current = true;
    (async () => {
      try {
        const permissions = await NosmaiTwitchBridge.requestPermissions();
        if (!permissions.camera) throw new Error('Camera permission is required to host.');
        await NosmaiTwitchBridge.initialize({
          androidLicenseKey: config.nosmaiLicenseKey,
          iosLicenseKey: config.nosmaiIosLicenseKey,
        });
        if (!alive.current) return;
        setNosmaiReady(true);
        setStatus('Opening camera…');
      } catch (e) {
        if (alive.current) setFatal(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive.current = false;
    };
  }, [config.nosmaiLicenseKey, config.nosmaiIosLicenseKey]);

  // Nosmai requires the preview to be mounted before processing starts.
  useEffect(() => {
    if (!nosmaiReady || !previewMounted) return;
    // The native view can lag behind the React layout on a cold start ("Mount NosmaiCameraView before starting"): retry briefly.
    let cancelled = false;
    (async () => {
      for (let attempt = 1; attempt <= 8 && !cancelled; attempt += 1) {
        try {
          await effects.startProcessing();
          return;
        } catch (e) {
          if (attempt === 8 || !alive.current) {
            if (alive.current) setStatus(`Camera error: ${e instanceof Error ? e.message : String(e)}`);
            return;
          }
          await new Promise(resolve => setTimeout(resolve, 400));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nosmaiReady, previewMounted, effects]);

  const loadFilters = useCallback(async () => {
    const found: NosmaiFilter[] = [];
    try {
      found.push(...(await effects.getLocalFilters()));
    } catch (e) {
      console.warn('[NosmaiWebRTCExample] local filters', e);
    }
    try {
      found.push(...(await effects.getCloudFilters({ page: 1, limit: 30 })).filters);
    } catch (e) {
      console.warn('[NosmaiWebRTCExample] cloud filters', e);
    }
    if (alive.current) setFilters(found);
  }, [effects]);

  const onCameraReady = useCallback(() => {
    // Nosmai calls this again after every camera switch; only the first one matters here.
    if (cameraReady) return;
    setCameraReady(true);
    setStatus('Preview ready');
    void loadFilters();
  }, [cameraReady, loadFilters]);

  const applyFilter = async (filter: NosmaiFilter | null) => {
    if (applying || !cameraReady) return;
    setApplying(true);
    try {
      if (filter == null) {
        await effects.clearAll();
        setActiveFilter(NONE);
        setStatus('Filters cleared');
      } else {
        let path = filter.path;
        if (filter.location === 'cloud' && (!filter.isDownloaded || !path)) {
          setStatus(`Downloading ${filter.displayName}…`);
          path = (await effects.downloadCloudFilter(filter)).path;
        }
        if (!path) throw new Error('No local .nosmai path');
        if (!(await effects.applyEffect(path))) throw new Error('Nosmai rejected the package');
        setActiveFilter(filter.id);
        setStatus(`Applied ${filter.displayName}`);
      }
    } catch (e) {
      setStatus(`Filter failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setApplying(false);
    }
  };

  const sample = useCallback(async () => {
    if (NosmaiTwitchBridge.state === 'idle') return;
    const live = await NosmaiTwitchBridge.stats();
    const next: OverlayStats = {
      nosmaiFps: live.nosmaiFps,
      sendFps: live.sendFps,
      fps: live.fps,
      width: live.width,
      height: live.height,
      bitrateKbps: live.bitrateKbps,
      keyFrames: live.keyFrames,
      framesSent: live.framesSent,
      framesDropped: live.framesDropped,
      transport: live.transport,
      note: live.lastError,
      connection: live.connection,
    };
    if (!alive.current) return;
    setStats(next);
    debugLog(
      `twitch state=${live.state} preview=${next.nosmaiFps?.toFixed(1)} send=${next.sendFps?.toFixed(1)} webrtc=${next.fps.toFixed(0)}fps ` +
        `${next.width}x${next.height} ${next.bitrateKbps.toFixed(0)}kbps keyframes=${next.keyFrames ?? '-'} sent=${next.framesSent} drop=${next.framesDropped} ` +
        `path=${next.transport || '-'} connection=${next.connection}`,
    );
  }, []);

  // The bridge owns the broadcast state; the screen only mirrors it.
  useEffect(
    () =>
      NosmaiTwitchBridge.onStateChange((state, detail) => {
        changePhase(state);
        debugLog(`twitch state-change ${state}${detail ? ` ${detail}` : ''}`);
        if (state === 'connecting') setStatus('Connecting to Twitch…');
        else if (state === 'live') setStatus('LIVE on Twitch');
        else if (state === 'failed') setStatus(`Failed: ${detail ?? 'the connection to Twitch was lost'}`);
        else if (state === 'stopped') setStatus('Live ended');
      }),
    [changePhase],
  );

  const stopLive = useCallback(async () => {
    if (statsTimer.current) clearInterval(statsTimer.current);
    statsTimer.current = null;
    if (autoStopTimer.current) clearTimeout(autoStopTimer.current);
    autoStopTimer.current = null;
    await NosmaiTwitchBridge.stop();
    debugLog('twitch state=stopped');
  }, []);

  const startLive = async () => {
    const hint = configHint(config);
    if (hint) {
      setStatus(hint);
      return;
    }
    setStarting(true);
    try {
      await NosmaiTwitchBridge.goLive({
        streamKey: config.twitchStreamKey,
        whipUrl: config.twitchWhipUrl,
        maxBitrateKbps: config.maxBitrateKbps,
        scaleDownBy: config.scaleDownBy,
      });
      debugLog('twitch whip=accepted');
      statsTimer.current = setInterval(() => void sample(), 1000);
      if (autoStopAfter) {
        autoStopTimer.current = setTimeout(() => {
          debugLog('twitch auto-stop');
          void stopLive();
        }, autoStopAfter * 1000);
      }
    } catch (e) {
      if (e instanceof NosmaiTwitchException && e.code === 'cancelled') return;
      if (statsTimer.current) clearInterval(statsTimer.current);
      debugLog(`twitch whip=failed ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (alive.current) setStarting(false);
    }
  };

  const toggleLive = async () => {
    if (NosmaiTwitchBridge.state === 'connecting' || NosmaiTwitchBridge.state === 'live') await stopLive();
    else await startLive();
  };

  useEffect(() => {
    if (!autoStart || !cameraReady || autoStarted.current) return;
    autoStarted.current = true;
    debugLog('twitch auto-start');
    void startLive();
    // Runs once when the preview becomes ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, cameraReady]);

  const exit = useCallback(async () => {
    debugLog('twitch exit requested');
    if (closing) return;
    setClosing(true);
    try {
      await stopLive();
      if (NosmaiTwitchBridge.isInitialized) await effects.stopProcessing();
    } catch {
      /* Leaving anyway. */
    }
    onExit();
  }, [closing, effects, onExit, stopLive]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void exit();
      return true;
    });
    return () => subscription.remove();
  }, [exit]);

  useEffect(
    () => () => {
      if (statsTimer.current) clearInterval(statsTimer.current);
      if (autoStopTimer.current) clearTimeout(autoStopTimer.current);
      void NosmaiTwitchBridge.stop();
    },
    [],
  );

  const isLive = phase === 'live';
  const active = phase === 'connecting' || phase === 'live';
  const busy = starting || phase === 'stopping';

  return (
    <View style={styles.root}>
      {fatal != null ? (
        <View style={styles.center}>
          <Text style={styles.message}>{fatal}</Text>
        </View>
      ) : nosmaiReady ? (
        // The whole 9:16 frame, exactly what viewers receive. Filling a taller screen would crop the sides.
        <View style={styles.previewBox}>
          <View style={styles.frame916}>
            <NosmaiCameraView
              style={StyleSheet.absoluteFill}
              cameraPosition="front"
              mirror={mirror}
              onLayout={() => setPreviewMounted(true)}
              onReady={onCameraReady}
              onError={e => setStatus(`Camera error: ${e.message}`)}
            />
          </View>
        </View>
      ) : (
        <View style={styles.center}>
          <ActivityIndicator color="#fff" />
        </View>
      )}

      <SafeAreaView style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <View style={styles.topRow} pointerEvents="box-none">
          <RoundButton label="‹" onPress={exit} />
          {isLive ? (
            <View style={styles.liveChip}>
              <Text style={styles.liveText}>LIVE</Text>
            </View>
          ) : null}
          {active ? (
            // The send frame rate at the very top, always visible while going live or live.
            <View style={styles.fpsChip}>
              <Text style={styles.fpsText}>
                {`${stats.fps.toFixed(0)} fps`}
                <Text style={styles.fpsSub}>{`  ${stats.width}x${stats.height}  ${(stats.bitrateKbps / 1000).toFixed(1)} Mbps`}</Text>
              </Text>
            </View>
          ) : null}
          <View style={styles.spacer} />
          <RoundButton label="🪞" active={mirror} onPress={() => setMirror(v => !v)} />
          <RoundButton label="📊" active={showStats} onPress={() => setShowStats(v => !v)} />
          <RoundButton label="🔄" onPress={() => void effects.switchCamera().catch(() => {})} />
        </View>
        {showStats && active ? (
          <View style={styles.stats} pointerEvents="none">
            <StatsOverlay stats={stats} host />
          </View>
        ) : null}
        <View style={styles.spacer} pointerEvents="none" />
        {nosmaiReady && cameraReady ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label="None" selected={activeFilter === NONE} onPress={() => void applyFilter(null)} />
            {filters.map(filter => (
              <Chip
                key={filter.id}
                label={filter.displayName || filter.name}
                selected={activeFilter === filter.id}
                onPress={() => void applyFilter(filter)}
              />
            ))}
          </ScrollView>
        ) : null}
        <Text style={styles.status}>{status}</Text>
        <View style={styles.bottom}>
          <BigButton
            label={active ? 'Stop Live' : 'Start Live'}
            color={active ? colors.red : colors.blue}
            disabled={busy || closing || !cameraReady}
            onPress={toggleLive}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}>
      <Text style={styles.chipText}>{selected ? `✓ ${label}` : label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', padding: 24 },
  message: { color: '#fff', textAlign: 'center' },
  previewBox: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame916: { width: '100%', aspectRatio: 9 / 16 },
  topRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, paddingTop: 4 },
  spacer: { flex: 1 },
  liveChip: { backgroundColor: colors.red, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  liveText: { color: '#fff', fontWeight: 'bold', fontSize: 12 },
  fpsChip: { backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  fpsText: { color: '#4ADE80', fontWeight: 'bold', fontSize: 18 },
  fpsSub: { color: '#fff', fontWeight: 'normal', fontSize: 11 },
  stats: { paddingHorizontal: 8, paddingTop: 8, alignSelf: 'flex-start' },
  chips: { paddingHorizontal: 8, gap: 8, paddingBottom: 8 },
  chip: { backgroundColor: colors.card, borderRadius: 8, paddingHorizontal: 14, height: 36, justifyContent: 'center' },
  chipSelected: { backgroundColor: 'rgba(45,140,255,0.55)' },
  chipText: { color: '#fff', fontSize: 13 },
  status: { color: '#fff', fontSize: 12, paddingHorizontal: 12, paddingBottom: 8 },
  bottom: { paddingHorizontal: 16, paddingBottom: 12 },
});
