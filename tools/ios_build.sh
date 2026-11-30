#!/usr/bin/env bash
# Builds the example for one iPhone and installs it:
#   DEVELOPMENT_TEAM=YOURTEAMID BUNDLE_ID=your.licensed.bundle.id tools/ios_build.sh DEVICE_UDID [host|viewer|""] [AUTO_START] [AUTO_STOP_AFTER]
# The role is baked into the JS bundle through config/local.json (AUTO_ROLE / AUTO_START / AUTO_STOP_AFTER), for test
# automation. BUNDLE_ID overrides the placeholder bundle identifier on the command line only (Nosmai iOS keys are bound
# to the bundle identifier), so it never has to be written into a file.
set -euo pipefail
cd "$(dirname "$0")/.."
UDID=$1; ROLE=${2:-}; START=${3:-}; STOP_AFTER=${4:-}
: "${DEVELOPMENT_TEAM:?Set DEVELOPMENT_TEAM to your Apple Developer Team ID (the team that owns the app id)}"
BUNDLE_ARG=()
[ -n "${BUNDLE_ID:-}" ] && BUNDLE_ARG=("PRODUCT_BUNDLE_IDENTIFIER=$BUNDLE_ID")
python3 - "$ROLE" "$START" "$STOP_AFTER" <<'PY'
import json, sys
p = 'config/local.json'
d = json.load(open(p)); d['AUTO_ROLE'] = sys.argv[1]; d['AUTO_START'] = sys.argv[2]; d['AUTO_STOP_AFTER'] = sys.argv[3]
open(p, 'w').write(json.dumps(d, indent=2) + '\n')
PY
mkdir -p ios/build
xcodebuild -workspace ios/NosmaiTwitchLive.xcworkspace -scheme NosmaiTwitchLive -configuration Release \
  -destination "id=$UDID" -derivedDataPath ios/build -allowProvisioningUpdates \
  DEVELOPMENT_TEAM=$DEVELOPMENT_TEAM CODE_SIGN_STYLE=Automatic ARCHS=arm64 ONLY_ACTIVE_ARCH=YES ${BUNDLE_ARG[@]+"${BUNDLE_ARG[@]}"} build \
  | tee "ios/build/xcodebuild_$UDID.log" | tail -3
xcrun devicectl device install app --device "$UDID" ios/build/Build/Products/Release-iphoneos/NosmaiTwitchLive.app
