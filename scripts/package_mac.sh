#!/bin/zsh
# Builds a universal (Apple silicon + Intel) Release of LahLah PDF, signs it with the
# Developer ID certificate, packs dist/LahLah-PDF-mac.dmg, then notarizes and staples it.
# Needs ASC_KEY_ID and ASC_ISSUER_ID (in ./.env, git-ignored) and the matching
# ~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8.
set -euo pipefail
cd "$(dirname "$0")/.."
# Two certificates can share this name, and codesign then stops with "ambiguous":
# set MAC_SIGN_ID to the certificate's SHA-1 to pick one.
ID="${MAC_SIGN_ID:-Developer ID Application: Alfred Ang (GU9WTSTX9M)}"
if [[ -f .env ]]; then set -a; source ./.env; set +a; fi
: "${ASC_KEY_ID:?Set ASC_KEY_ID in .env}"
: "${ASC_ISSUER_ID:?Set ASC_ISSUER_ID in .env}"
KEY=(--key "$HOME/.appstoreconnect/private_keys/AuthKey_$ASC_KEY_ID.p8" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID")

xcodegen generate >/dev/null
xcodebuild -project LahLahPDF.xcodeproj -scheme LahLahPDF -configuration Release \
  -derivedDataPath build/ddr ARCHS="arm64 x86_64" ONLY_ACTIVE_ARCH=NO \
  OTHER_CODE_SIGN_FLAGS="--timestamp" build | grep -E 'error:|BUILD (SUCCEEDED|FAILED)' || true

APP="build/ddr/Build/Products/Release/LahLah PDF.app"
[[ -d "$APP" ]] || { echo "Build failed: $APP missing"; exit 1; }
# Notarization needs hardened runtime, a secure timestamp and no debug entitlements.
# Sparkle's own programs first, from the inside out: notarization refuses anything not signed by us.
SPARKLE="$APP/Contents/Frameworks/Sparkle.framework"
for part in XPCServices/Downloader.xpc XPCServices/Installer.xpc Autoupdate Updater.app; do
  codesign --force --options runtime --timestamp --preserve-metadata=entitlements --sign "$ID" "$SPARKLE/Versions/B/$part"
done
codesign --force --options runtime --timestamp --sign "$ID" "$SPARKLE"
codesign --force --options runtime --timestamp \
  --entitlements LahLahPDF/LahLahPDF.entitlements --sign "$ID" "$APP"
codesign --verify --deep --strict "$APP"
lipo -archs "$APP/Contents/MacOS/LahLah PDF"

DMG=dist/LahLah-PDF-mac.dmg
STAGE=build/dmg
rm -rf "$STAGE" && mkdir -p "$STAGE" dist
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "LahLah PDF" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
codesign --force --sign "$ID" --timestamp "$DMG"

xcrun notarytool submit "$DMG" "${KEY[@]}" --wait
xcrun stapler staple "$DMG"
spctl -a -vv -t open --context context:primary-signature "$DMG"
shasum -a 256 "$DMG"

# What installed apps read to update themselves. It belongs on the same release as the DMG, tagged v<version>, and
# the DMG must not change after this: the signature is of this exact file.
scripts/make_appcast.sh "LahLah PDF" lahlahpdf "$APP" "$DMG"
