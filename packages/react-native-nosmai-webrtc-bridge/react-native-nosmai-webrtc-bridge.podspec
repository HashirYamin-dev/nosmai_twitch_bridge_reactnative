require 'json'
package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'react-native-nosmai-webrtc-bridge'
  s.version      = package['version']
  s.summary      = package['description']
  s.description  = <<-DESC
Exposes Nosmai's processed camera frames to react-native-webrtc as a video track, so React Native apps can send
Nosmai effects over any WebRTC peer connection.
                   DESC
  s.homepage     = 'https://nosmai.com'
  s.license      = { :type => 'Proprietary', :text => 'Nosmai and WebRTC are governed by their own licenses.' }
  s.author       = { 'Nosmai' => 'admin@nosmai.com' }
  s.source       = { :path => '.' }
  s.platform     = :ios, '15.0'

  s.source_files = 'ios/**/*.{h,m}'
  s.private_header_files = 'ios/**/*.h'
  s.resource_bundles = {
    'react-native-nosmai-webrtc-bridge_privacy' => ['ios/Resources/PrivacyInfo.xcprivacy']
  }

  s.dependency 'React-Core'
  # The track is created in (and registered with) react-native-webrtc's module: its pod brings JitsiWebRTC and exposes
  # WebRTCModule.h to dependents.
  s.dependency 'react-native-webrtc'
  # Same pod (and version) as @nosmai/react-native-effects-sdk: one copy of Nosmai in the app.
  s.dependency 'NosmaiCameraSDK', '3.0.7'

  s.frameworks = 'AVFoundation', 'CoreVideo', 'QuartzCore', 'UIKit', 'Accelerate'
  s.requires_arc = true
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
