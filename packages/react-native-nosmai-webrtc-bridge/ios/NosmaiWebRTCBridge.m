#import "NosmaiWebRTCBridge.h"

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

#import <React/RCTBridge.h>

#import "NosmaiWebRTCFramePump.h"

#if __has_include(<react_native_webrtc/WebRTCModule.h>)
#import <react_native_webrtc/WebRTCModule.h>
#else
#import "WebRTCModule.h"
#endif

/// The WebRTC build the podspec pins (`JitsiWebRTC` ~> 155.0.0).
static NSString *const kWebRTCVersion = @"JitsiWebRTC 155.0.0";

@implementation NosmaiWebRTCBridge

// The React bridge (or its bridgeless proxy), used to reach react-native-webrtc's module.
@synthesize bridge = _bridge;

RCT_EXPORT_MODULE(NosmaiWebRTCBridge)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

/// Nosmai's callbacks and the tap's install/uninstall are simplest on the main thread; the per-frame work runs on
/// Nosmai's own thread, not here.
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}

/// JS reload or app teardown: never leave the frame stream running.
- (void)invalidate {
  NosmaiWebRTCFramePump *pump = NosmaiWebRTCFramePump.shared;
  if ([NSThread isMainThread]) {
    [pump stopStreaming];
  } else {
    dispatch_async(dispatch_get_main_queue(), ^{ [pump stopStreaming]; });
  }
}

#pragma mark - Methods

/// iOS needs no shared GPU context: Nosmai hands over IOSurface-backed CVPixelBuffers. Resolves 0 so app code can
/// call it on every platform.
RCT_EXPORT_METHOD(registerShareContext
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  resolve(@0);
}

RCT_EXPORT_METHOD(startStreaming
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  WebRTCModule *webrtc = nil;
  @try {
    webrtc = [self.bridge moduleForClass:[WebRTCModule class]];
  } @catch (NSException *exception) {
    reject(@"START_FAILED", [NSString stringWithFormat:@"Could not reach react-native-webrtc: %@", exception.reason], nil);
    return;
  }
  NSError *error = nil;
  NSString *trackId = [NosmaiWebRTCFramePump.shared startStreamingWithModule:webrtc error:&error];
  if (trackId == nil) {
    reject(@"START_FAILED", error.localizedDescription ?: @"unknown", error);
    return;
  }
  resolve(@{@"trackId" : trackId, @"label" : @"nosmai"});
}

RCT_EXPORT_METHOD(stopStreaming
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  [NosmaiWebRTCFramePump.shared stopStreaming];
  resolve([NSNull null]);
}

RCT_EXPORT_METHOD(isStreaming
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  resolve(@(NosmaiWebRTCFramePump.shared.isStreaming));
}

/// Metadata only: WebRTC rotates at the receiver, so a change applies from the next frame with no restart.
RCT_EXPORT_METHOD(setRotation
                  : (double)degrees resolve
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  NSInteger value = (NSInteger)degrees;
  NosmaiWebRTCFramePump.shared.rotationDegrees = (value == 90 || value == 180 || value == 270) ? value : 0;
  resolve([NSNull null]);
}

RCT_EXPORT_METHOD(stats
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  resolve([NosmaiWebRTCFramePump.shared stats]);
}

RCT_EXPORT_METHOD(version
                  : (RCTPromiseResolveBlock)resolve reject
                  : (RCTPromiseRejectBlock)reject) {
  resolve(@{@"webrtc" : kWebRTCVersion});
}

/// Lets an app write a line to the native log (visible with `devicectl ... --console`, where JS logs are not).
RCT_EXPORT_METHOD(debugLog : (NSString *)message) {
  NSLog(@"[NosmaiWebRTCExample] %@", message);
}

/// Keeps the screen on (no auto-lock) while a live is running: iOS suspends the app, and so the stream, when the phone locks.
RCT_EXPORT_METHOD(setKeepScreenOn : (BOOL)on) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [UIApplication sharedApplication].idleTimerDisabled = on;
  });
}

// NativeEventEmitter protocol: this module emits no events, but JS still registers the emitter.
RCT_EXPORT_METHOD(addListener : (NSString *)eventName) {
}

RCT_EXPORT_METHOD(removeListeners : (double)count) {
}

@end
