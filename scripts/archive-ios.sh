#!/bin/bash
# Archive the iPhone/iPad app and export a signed .ipa for App Store Connect.
# Archives unsigned, signs the archived app ad hoc with its real entitlements, then
# exports with ExportOptions.plist (see the signing notes in the asc-api-submit skill).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=build/appstore; ARCHIVE="$OUT/LahLahPDF.xcarchive"
KEYCHAIN="$HOME/Library/Keychains/tia-signing.keychain-db"
PASSFILE="$HOME/.config/tertiary/ios-signing/keychain.pass"
if [ -f "$KEYCHAIN" ] && [ -f "$PASSFILE" ]; then security unlock-keychain -p "$(cat "$PASSFILE")" "$KEYCHAIN"; fi
mkdir -p "$OUT"
xcodebuild archive -project LahLahPDF.xcodeproj -scheme LahLahPDFMobile -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$ARCHIVE" -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO \
  > "$OUT/archive.log" 2>&1 || { grep -E 'error:' "$OUT/archive.log" | head -20; exit 1; }
APP=$(ls -d "$ARCHIVE"/Products/Applications/*.app)
cat > "$OUT/app.entitlements" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>application-identifier</key><string>GU9WTSTX9M.com.tertiaryinfotech.lahlahpdf</string>
<key>com.apple.developer.team-identifier</key><string>GU9WTSTX9M</string>
<key>get-task-allow</key><false/>
</dict></plist>
PLIST
codesign --force --sign - --entitlements "$OUT/app.entitlements" "$APP"
/usr/libexec/PlistBuddy -c "Delete :ApplicationProperties:Team" "$ARCHIVE/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :ApplicationProperties:Team string GU9WTSTX9M" "$ARCHIVE/Info.plist"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportPath "$OUT/export" -exportOptionsPlist ExportOptions.plist \
  > "$OUT/export.log" 2>&1 || { grep -E 'error' "$OUT/export.log" | head -20; exit 1; }
ls -l "$OUT"/export/*.ipa
