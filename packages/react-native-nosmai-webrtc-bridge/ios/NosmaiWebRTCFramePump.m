#import "NosmaiWebRTCFramePump.h"

#import <QuartzCore/QuartzCore.h>

#import <WebRTC/WebRTC.h>

#if __has_include(<react_native_webrtc/WebRTCModule.h>)
#import <react_native_webrtc/WebRTCModule.h>
#else
#import "WebRTCModule.h"
#endif

#import "NosmaiWebRTCFrameTap.h"

static NSString *const kErrDomain = @"NosmaiWebRTCFramePump";

@implementation NosmaiWebRTCFramePump {
  NSLock *_lock;

  // Under _lock.
  RTCVideoSource *_source;
  RTCVideoTrack *_track;
  // A capturer is a required argument of -capturer:didCaptureVideoFrame: but the source only uses it for
  // adaptation bookkeeping; it never captures. Held while streaming so the argument is never dangling.
  RTCVideoCapturer *_capturer;
  NSString *_trackId;
  __weak WebRTCModule *_module;
  BOOL _streaming;
  uint64_t _framesIn;
  uint64_t _sent;
  uint64_t _dropped;
  int64_t _startNs;  // First frame's time: timestamps handed to WebRTC are relative to it, like the real capturers'.
  size_t _lastWidth;
  size_t _lastHeight;
  NSString *_lastError;

  // Rate bookkeeping for -stats (under _lock).
  CFTimeInterval _lastStatsAt;
  uint64_t _lastStatsIn;
  uint64_t _lastStatsSent;
}

+ (NosmaiWebRTCFramePump *)shared {
  static NosmaiWebRTCFramePump *instance;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ instance = [[NosmaiWebRTCFramePump alloc] init]; });
  return instance;
}

- (instancetype)init {
  if ((self = [super init])) {
    _lock = [[NSLock alloc] init];
    _lastError = @"";
    // 0 is correct: Nosmai delivers upright portrait frames, so any other value ADDS a rotation.
    _rotationDegrees = 0;
  }
  return self;
}

- (BOOL)isStreaming {
  [_lock lock];
  BOOL streaming = _streaming;
  [_lock unlock];
  return streaming;
}

#pragma mark - Start / stop

- (nullable NSString *)startStreamingWithModule:(WebRTCModule *)module error:(NSError **)outError {
  if (self.isStreaming) [self stopStreaming];

  if (module == nil) {
    if (outError) {
      *outError = [NSError errorWithDomain:kErrDomain
                                      code:1
                                  userInfo:@{NSLocalizedDescriptionKey : @"react-native-webrtc is not linked."}];
    }
    return nil;
  }
  // Created when the WebRTC module itself is created, so some WebRTC use (registerGlobals, a Room) must come first.
  RTCPeerConnectionFactory *factory = module.peerConnectionFactory;
  if (factory == nil || module.localTracks == nil) {
    if (outError) {
      *outError = [NSError errorWithDomain:kErrDomain
                                      code:2
                                  userInfo:@{NSLocalizedDescriptionKey : @"The WebRTC peer connection factory is not ready."}];
    }
    return nil;
  }

  RTCVideoSource *source = [factory videoSource];
  NSString *trackId = [NSString stringWithFormat:@"nosmai-%@", [[NSUUID UUID] UUIDString]];
  RTCVideoTrack *track = [factory videoTrackWithSource:source trackId:trackId];

  // localTracks is a public property, but the module touches it on its own worker queue: register there. Calls
  // from JavaScript run on that same serial queue, so they cannot overtake this block.
  void (^registerTrack)(void) = ^{ module.localTracks[trackId] = track; };
  if (module.workerQueue != nil) {
    dispatch_async(module.workerQueue, registerTrack);
  } else {
    registerTrack();
  }

  [_lock lock];
  _source = source;
  _track = track;
  _capturer = [[RTCVideoCapturer alloc] initWithDelegate:nil];
  _trackId = trackId;
  _module = module;
  _framesIn = _sent = _dropped = 0;
  _startNs = -1;
  _lastWidth = _lastHeight = 0;
  _lastError = @"";
  _lastStatsAt = 0;
  _lastStatsIn = _lastStatsSent = 0;
  _streaming = YES;
  [_lock unlock];

  __weak NosmaiWebRTCFramePump *weakSelf = self;
  [NosmaiWebRTCFrameTap install:^(CVPixelBufferRef pixelBuffer, double timestamp) {
    [weakSelf onNosmaiFrame:pixelBuffer timestamp:timestamp];
  }];

  NSLog(@"[NosmaiWebRTC] streaming: track %@ armed (rotation=%ld)", trackId, (long)self.rotationDegrees);
  return trackId;
}

- (void)stopStreaming {
  // Disarm the producer first: with the callback still live, tearing down the source underneath it would race a
  // frame already in flight (the tap goes quiet at once; the lock below covers the rest).
  [NosmaiWebRTCFrameTap uninstall];

  [_lock lock];
  BOOL was = _streaming;
  NSString *trackId = _trackId;
  WebRTCModule *module = _module;
  uint64_t pushed = _sent;
  _streaming = NO;
  _track = nil;
  _source = nil;
  _capturer = nil;
  _trackId = nil;
  _module = nil;
  [_lock unlock];

  if (trackId != nil && module != nil) {
    void (^unregisterTrack)(void) = ^{
      RTCMediaStreamTrack *track = module.localTracks[trackId];
      if (track != nil) {
        track.isEnabled = NO;
        [module.localTracks removeObjectForKey:trackId];
      }
    };
    if (module.workerQueue != nil) {
      dispatch_async(module.workerQueue, unregisterTrack);
    } else {
      unregisterTrack();
    }
  }
  if (was) NSLog(@"[NosmaiWebRTC] stopped (pushed %llu frames)", (unsigned long long)pushed);
}

#pragma mark - Frame path

/// Called on Nosmai's processing thread, with the camera thread waiting behind it: do the minimum, wrap and hand off.
///
/// RTCCVPixelBuffer retains the buffer and the source/encoder retain the frame for as long as they need it, so
/// pushing synchronously is safe and no copy ring is needed. Nosmai's pool is only a few buffers deep and drops
/// silently when it is full, so holding a buffer beyond this call would risk a permanent, silent freeze.
- (void)onNosmaiFrame:(CVPixelBufferRef)pixelBuffer timestamp:(double)timestamp {
  if (pixelBuffer == NULL) return;

  [_lock lock];
  RTCVideoSource *source = _source;
  RTCVideoCapturer *capturer = _capturer;
  _framesIn++;
  _lastWidth = CVPixelBufferGetWidth(pixelBuffer);
  _lastHeight = CVPixelBufferGetHeight(pixelBuffer);
  if (!_streaming || source == nil || capturer == nil) {
    _dropped++;
    [_lock unlock];
    return;
  }
  [_lock unlock];

  RTCCVPixelBuffer *buffer = [[RTCCVPixelBuffer alloc] initWithPixelBuffer:pixelBuffer];

  RTCVideoRotation rotation = RTCVideoRotation_0;
  switch (self.rotationDegrees) {
    case 90:
      rotation = RTCVideoRotation_90;
      break;
    case 180:
      rotation = RTCVideoRotation_180;
      break;
    case 270:
      rotation = RTCVideoRotation_270;
      break;
    default:
      rotation = RTCVideoRotation_0;
      break;
  }

  // Nosmai's timestamp when it has one, else the clock; relative to the first frame so the values stay small.
  double seconds = timestamp > 0 ? timestamp : CACurrentMediaTime();
  int64_t nowNs = (int64_t)(seconds * NSEC_PER_SEC);
  [_lock lock];
  if (_startNs < 0) _startNs = nowNs;
  int64_t frameNs = nowNs - _startNs;
  [_lock unlock];

  RTCVideoFrame *frame = [[RTCVideoFrame alloc] initWithBuffer:buffer rotation:rotation timeStampNs:frameNs];
  [source capturer:capturer didCaptureVideoFrame:frame];

  [_lock lock];
  _sent++;
  [_lock unlock];
}

#pragma mark - Stats

- (NSDictionary<NSString *, id> *)stats {
  [_lock lock];
  CFTimeInterval now = CACurrentMediaTime();
  double elapsed = _lastStatsAt > 0 ? now - _lastStatsAt : 0;
  double inputFps = elapsed > 0.2 ? (double)(_framesIn - _lastStatsIn) / elapsed : 0;
  double txFps = elapsed > 0.2 ? (double)(_sent - _lastStatsSent) / elapsed : 0;
  if (_lastStatsAt == 0 || elapsed > 0.2) {
    _lastStatsAt = now;
    _lastStatsIn = _framesIn;
    _lastStatsSent = _sent;
  }
  NSDictionary<NSString *, id> *result = @{
    @"streaming" : @(_streaming),
    @"framesIn" : @(_framesIn),
    @"sent" : @(_sent),
    @"dropped" : @(_dropped),
    @"inputFps" : @(inputFps),
    @"txFps" : @(txFps),
    @"width" : @(_lastWidth),
    @"height" : @(_lastHeight),
    @"transport" : @"pixelBuffer",
    @"lastError" : _lastError ?: @"",
  };
  [_lock unlock];
  return result;
}

@end
