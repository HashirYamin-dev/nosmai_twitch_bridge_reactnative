#!/usr/bin/env bash
# Downloads the Nosmai Android SDK (proprietary; git-ignored) into android/app/libs.
set -euo pipefail
VERSION=${1:-3.0.7}
DEST="$(cd "$(dirname "$0")/.." && pwd)/android/app/libs"
mkdir -p "$DEST"
if [ ! -f "$DEST/nosmai-sdk-$VERSION.aar" ]; then
  curl -fL "https://github.com/nosmai/nosmai_effects_sdk_android/releases/download/v$VERSION/nosmai-sdk-$VERSION.aar" \
    -o "$DEST/nosmai-sdk-$VERSION.aar"
  echo "Saved $DEST/nosmai-sdk-$VERSION.aar"
else
  echo "Already present: nosmai-sdk-$VERSION.aar"
fi
# @nosmai/react-native-effects-sdk compiles against this exact file name.
ln -sf "nosmai-sdk-$VERSION.aar" "$DEST/nosmai-release.aar"
