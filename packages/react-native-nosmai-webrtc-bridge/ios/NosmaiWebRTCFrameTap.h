#import <CoreVideo/CoreVideo.h>
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Receives Nosmai's processed frames without taking them away from anyone else.
///
/// Nosmai has ONE live-frame slot (`NosmaiCore.liveFrameStreamCallback`) and ONE on/off switch
/// (`-[NosmaiSDK setLiveFrameOutputEnabled:]`). @nosmai/react-native-effects-sdk owns that slot for
/// its preview-ready event and `startFrameStream`. Overwriting it would silently break both, so
/// this class chains: it installs a wrapper that calls the previous owner first and then the tap,
/// and puts the previous owner back on uninstall. Only the main thread installs or uninstalls.
@interface NosmaiWebRTCFrameTap : NSObject

/// Starts delivering frames to [tap] (Nosmai's processing thread) and makes sure Nosmai produces them.
+ (void)install:(void (^)(CVPixelBufferRef pixelBuffer, double timestamp))tap;

/// Stops the tap and restores the previous owner, unless someone else replaced the slot meanwhile.
+ (void)uninstall;

/// Turns Nosmai's live-frame output on again (other SDK code may have switched it off).
+ (void)ensureOutputEnabled;

@end

NS_ASSUME_NONNULL_END
