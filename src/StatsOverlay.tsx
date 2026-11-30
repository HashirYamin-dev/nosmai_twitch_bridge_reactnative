import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

export interface OverlayStats {
  /** Host: frames per second Nosmai rendered / handed to WebRTC. */
  nosmaiFps?: number;
  sendFps?: number;
  /** WebRTC's measured send (host) or receive (viewer) frame rate and size. */
  fps: number;
  width: number;
  height: number;
  bitrateKbps: number;
  /** Key frames the encoder has produced so far (live ingests want one every 2 s or less). */
  keyFrames?: number;
  framesSent?: number;
  framesDropped?: number;
  transport?: string;
  note?: string;
  /** `new`, `connecting`, `connected`, ... */
  connection: string;
}

const f = (v: number, digits = 1) => v.toFixed(digits);

export function statsLines(stats: OverlayStats, host: boolean): { headline: string; lines: string[] } {
  const headline = host ? `preview ${f(stats.nosmaiFps ?? 0)} fps   send ${f(stats.sendFps ?? 0)} fps` : `fps ${f(stats.fps, 0)}`;
  const lines = [
    ...(host
      ? [
          `webrtc out ${f(stats.fps, 0)} fps  ${stats.width}x${stats.height}  ${f(stats.bitrateKbps, 0)} kbps`,
          `path ${stats.transport || '-'}  sent ${stats.framesSent ?? 0}  drop ${stats.framesDropped ?? 0}  keyframes ${stats.keyFrames ?? '-'}`,
          ...(stats.note ? [`note ${stats.note}`] : []),
        ]
      : [`${stats.width}x${stats.height}  ${f(stats.bitrateKbps, 0)} kbps`]),
    `connection ${stats.connection || '-'}`,
  ];
  return { headline, lines };
}

export function StatsOverlay({ stats, host }: { stats: OverlayStats; host: boolean }) {
  const { headline, lines } = statsLines(stats, host);
  return (
    <View style={styles.box}>
      <Text style={styles.headline}>{headline}</Text>
      <Text style={styles.body}>{lines.join('\n')}</Text>
    </View>
  );
}

const mono = { fontFamily: 'monospace', color: '#fff' } as const;
const styles = StyleSheet.create({
  box: { backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6 },
  headline: { ...mono, fontSize: 15, fontWeight: 'bold' },
  body: { ...mono, fontSize: 11, lineHeight: 15 },
});
