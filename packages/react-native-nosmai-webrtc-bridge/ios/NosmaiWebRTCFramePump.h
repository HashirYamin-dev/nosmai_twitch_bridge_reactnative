#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>

@class WebRTCModule;

NS_ASSUME_NONNULL_BEGIN

/// Owns the Nosmai → WebRTC video path on iOS.
///
/// Nosmai owns the camera and the preview; this class only mints a WebRTC video track in
/// `react-native-webrtc` and pushes Nosmai's already-processed CVPixelBuffers into it. the peer connection never
/// captures: a second capture path would mean a second Nosmai pipeline.
///
/// Per frame the work is O(1): wrap the pixel buffer (a refcount bump, it is IOSurface-backed) and hand it to the
/// video source. No copy, no conversion.
@interface NosmaiWebRTCFramePump : NSObject

@property(class, nonatomic, readonly) NosmaiWebRTCFramePump *shared;

/// Creates a video source and track from the WebRTC module's factory, registers the track in its `localTracks`
/// (so JavaScript can use it by id), then arms Nosmai's live-frame callback to feed it. Main thread.
/// Returns the track id, or nil with [outError] set.
- (nullable NSString *)startStreamingWithModule:(WebRTCModule *)module error:(NSError **)outError;

/// Disarms Nosmai first, then unregisters the track. Safe when not streaming.
- (void)stopStreaming;

@property(nonatomic, readonly) BOOL isStreaming;

/// Rotation stamped on outgoing frames (0, 90, 180 or 270). Written on the main thread, read on Nosmai's
/// processing thread.
@property(atomic, assign) NSInteger rotationDegrees;

/// `{streaming, framesIn, sent, dropped, inputFps, txFps, width, height, transport, lastError}`; the rates are
/// measured since the previous call.
- (NSDictionary<NSString *, id> *)stats;

@end

NS_ASSUME_NONNULL_END
