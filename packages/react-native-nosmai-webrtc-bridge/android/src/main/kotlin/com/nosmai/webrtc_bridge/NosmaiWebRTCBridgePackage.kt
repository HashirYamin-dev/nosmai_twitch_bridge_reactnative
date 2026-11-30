package com.nosmai.webrtc_bridge

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider

class NosmaiWebRTCBridgePackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == NosmaiWebRTCBridgeModule.NAME) NosmaiWebRTCBridgeModule(reactContext) else null

    override fun getReactModuleInfoProvider() = ReactModuleInfoProvider {
        mapOf(
            NosmaiWebRTCBridgeModule.NAME to ReactModuleInfo(
                NosmaiWebRTCBridgeModule.NAME,
                NosmaiWebRTCBridgeModule::class.java.name,
                false, // canOverrideExistingModule
                false, // needsEagerInit
                false, // isCxxModule
                false, // isTurboModule: a legacy module, served through the interop layer on the new architecture
            ),
        )
    }
}
