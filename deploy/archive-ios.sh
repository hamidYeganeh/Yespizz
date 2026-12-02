#!/bin/sh
set -eu

if [ "$#" -ne 3 ]; then
  echo 'Usage: sh deploy/archive-ios.sh <absolute-output-directory> <ExportOptions.plist> <build-number>' >&2
  exit 64
fi

output=$1
options=$2
build_number=$3
case "$output" in /*) ;; *) echo 'Use an absolute output directory.' >&2; exit 64 ;; esac
case "$options" in /*) ;; *) options="$(pwd)/$options" ;; esac
case "$build_number" in ''|0*|*[!0-9]*) echo 'Use a positive integer build number.' >&2; exit 64 ;; esac
if [ ! -r "$options" ]; then echo 'ExportOptions.plist is unreadable.' >&2; exit 66; fi
command -v xcodebuild >/dev/null
: "${YESPIZZ_IOS_TEAM_ID:?Set the Apple Developer team ID for this archive}"
if ! printf '%s\n' "$YESPIZZ_IOS_TEAM_ID" | grep -Eq '^[A-Z0-9]{10}$'; then
  echo 'Use the 10-character Apple Developer team ID.' >&2
  exit 64
fi

check_app_identity() {
  test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Info.plist")" = com.yespiz.application
  codesign --verify --deep --strict "$1"
  signature=$(codesign -d --verbose=4 "$1" 2>&1)
  signing_team=$(printf '%s\n' "$signature" | sed -n 's/^TeamIdentifier=//p')
  if [ "$signing_team" != "$YESPIZZ_IOS_TEAM_ID" ]; then
    echo 'The app signature does not match the configured Apple Developer team.' >&2
    exit 78
  fi
}

cd "$(dirname "$0")/.."
node scripts/native-origin.mjs
mkdir "$output"
npm run ios:sync:connected -w application
archive="$output/Yespizz.xcarchive"
xcodebuild -project apps/application/ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$archive" CURRENT_PROJECT_VERSION="$build_number" \
  DEVELOPMENT_TEAM="$YESPIZZ_IOS_TEAM_ID" archive
bundle="$archive/Products/Applications/App.app"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$bundle/Info.plist")" = "$build_number"
node scripts/check-native-package.mjs < "$bundle/capacitor.config.json"
check_app_identity "$bundle"
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$options" -exportPath "$output/export"

set -- "$output/export/"*.ipa
if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo 'Expected one exported iOS package.' >&2
  exit 78
fi
ipa=$1
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
ditto -x -k "$ipa" "$scratch"
set -- "$scratch/Payload/"*.app
if [ "$#" -ne 1 ] || [ ! -d "$1" ]; then
  echo 'Expected one application in the exported iOS package.' >&2
  exit 78
fi
check_app_identity "$1"
codesign -d --entitlements - "$1" > "$scratch/entitlements.plist"
if [ "$(/usr/libexec/PlistBuddy -c 'Print :get-task-allow' "$scratch/entitlements.plist" 2>/dev/null || true)" = true ]; then
  echo 'The exported app must disable debugging for TestFlight.' >&2
  exit 78
fi
if [ "$(/usr/libexec/PlistBuddy -c 'Print :aps-environment' "$scratch/entitlements.plist")" != production ]; then
  echo 'The exported app must use the production APNs entitlement for TestFlight.' >&2
  exit 78
fi
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$1/Info.plist")" = "$build_number"
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleURLTypes:0:CFBundleURLSchemes:0' "$1/Info.plist")" = com.yespiz.application
node scripts/check-native-package.mjs < "$1/capacitor.config.json"
(cd "$output/export" && shasum -a 256 "./$(basename "$ipa")" > SHA256SUMS)
