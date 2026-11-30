#import <React/RCTBridgeModule.h>

/// React Native side of react-native-nosmai-webrtc-bridge on iOS: module `NosmaiWebRTCBridge`.
///
/// Nosmai owns the camera and the preview; your app owns the peer connection. This module only mints a WebRTC video track in
/// `react-native-webrtc` (see NosmaiWebRTCFramePump) and feeds it with Nosmai's processed frames.
@interface NosmaiWebRTCBridge : NSObject <RCTBridgeModule>
@end
