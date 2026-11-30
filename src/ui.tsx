import React from 'react';
import { Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

export const colors = { blue: '#2D8CFF', red: '#E53935', bg: '#0E1013', card: 'rgba(255,255,255,0.14)', warn: '#FFB74D' };

/** Round icon-ish button; `label` is a glyph or short word. */
export function RoundButton(props: { label: string; onPress: () => void; active?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.round, props.active && styles.roundActive, pressed && styles.pressed, props.style]}>
      <Text style={styles.roundText}>{props.label}</Text>
    </Pressable>
  );
}

export function BigButton(props: {
  label: string;
  onPress: () => void;
  color?: string;
  outline?: boolean;
  disabled?: boolean;
}) {
  const color = props.color ?? colors.blue;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.big,
        props.outline ? { borderWidth: 1, borderColor: color } : { backgroundColor: color },
        props.disabled && styles.disabled,
        pressed && styles.pressed,
      ]}>
      <Text style={[styles.bigText, props.outline && { color }]}>{props.label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' },
  roundActive: { backgroundColor: colors.blue },
  roundText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  big: { height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  bigText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
});
