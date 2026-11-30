/**
 * @format
 */

import { registerGlobals } from 'react-native-webrtc';
import { AppRegistry } from 'react-native';
import App from './App';
import { name as appName } from './app.json';

// WebRTC's JS API (RTCPeerConnection, mediaDevices, ...) as globals.
registerGlobals();

AppRegistry.registerComponent(appName, () => App);
