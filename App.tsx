import React, { useState } from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { appConfig } from './src/config';
import { HomeScreen } from './src/HomeScreen';
import { TwitchScreen } from './src/TwitchScreen';
import { ViewerScreen } from './src/ViewerScreen';

type Route = 'home' | 'host' | 'viewer';

/** Three screens, one piece of state: Home, Host (Nosmai → Twitch) and Viewer (the channel played back). */
export default function App() {
  const [route, setRoute] = useState<Route>(appConfig.autoRole || 'home');
  const [channel, setChannel] = useState(appConfig.twitchChannel);
  const home = () => setRoute('home');
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor="#000" />
      {route === 'home' ? (
        <HomeScreen config={appConfig} onOpen={(host, chosen) => {
            setChannel(chosen);
            setRoute(host ? 'host' : 'viewer');
          }} />
      ) : route === 'host' ? (
        <TwitchScreen config={appConfig} autoStart={appConfig.autoStart} autoStopAfter={appConfig.autoStopAfter} onExit={home} />
      ) : (
        <ViewerScreen config={{ ...appConfig, twitchChannel: channel }} onExit={home} />
      )}
    </SafeAreaProvider>
  );
}
