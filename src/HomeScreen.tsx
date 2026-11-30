import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { cleanChannel, configHint, type AppConfig } from './config';
import { BigButton, colors } from './ui';

interface Props {
  config: AppConfig;
  onOpen: (host: boolean, channel: string) => void;
}

export function HomeScreen({ config, onOpen }: Props) {
  const [channel, setChannel] = useState(config.twitchChannel);
  const hostHint = configHint(config);
  const watchHint = cleanChannel(channel) ? null : 'Type your channel name above (the part after twitch.tv/) to watch it.';
  return (
    <SafeAreaView style={styles.root}>
      <Text style={styles.title}>Nosmai × Twitch</Text>
      <View style={styles.body}>
        <Text style={styles.text}>Host sends the Nosmai-processed camera to your Twitch channel. Viewer plays that channel back, so you can check what Twitch received.</Text>
        <Text style={styles.label}>Channel to watch (twitch.tv/…)</Text>
        <TextInput
          style={styles.input}
          value={channel}
          onChangeText={setChannel}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="channel name"
          placeholderTextColor="#667085"
        />
        {hostHint ? <Text style={styles.hint}>{hostHint}</Text> : null}
        {watchHint ? <Text style={styles.hint}>{watchHint}</Text> : null}
        <View style={styles.buttons}>
          <BigButton label="Host (Nosmai filters → Twitch)" onPress={() => onOpen(true, cleanChannel(channel))} />
          <BigButton label="Viewer (watch the channel)" outline onPress={() => onOpen(false, cleanChannel(channel))} />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  title: { color: '#fff', fontSize: 20, fontWeight: '600', padding: 16 },
  body: { padding: 16, gap: 10 },
  text: { color: '#9AA4B2', fontSize: 13 },
  hint: { color: colors.warn, fontSize: 12 },
  label: { color: '#9AA4B2', fontSize: 12, marginTop: 12 },
  input: { borderWidth: 1, borderColor: '#3A414D', borderRadius: 8, color: '#fff', paddingHorizontal: 12, height: 46 },
  buttons: { gap: 12, marginTop: 24 },
});
