<div align="center">

<img src="LahLahPDF/Resources/Assets.xcassets/AppIcon.appiconset/icon_256.png" width="128" alt="LahLah PDF icon">

# LahLah PDF

**Read, edit, combine and sign PDFs on your Mac or Windows PC, and sign from your phone with a QR code.**

[![Download for Mac](https://img.shields.io/badge/Download-macOS%20(.dmg)-1c1b19?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-mac.dmg) [![Download for Windows](https://img.shields.io/badge/Download-Windows%20(.exe)-405ccc?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-windows.exe)

[![Latest version](https://img.shields.io/github/v/release/alfredang/LahLahPDF?label=latest%20version&color=e8743b)](https://github.com/alfredang/LahLahPDF/releases/latest) ![macOS 14+](https://img.shields.io/badge/macOS-14%2B-e8743b) ![Universal](https://img.shields.io/badge/Apple%20silicon%20%2B%20Intel-universal-e8743b) ![Notarized](https://img.shields.io/badge/Apple-notarized-1f7a4d) ![Swift](https://img.shields.io/badge/SwiftUI-PDFKit-405ccc) ![Windows 10/11](https://img.shields.io/badge/Windows-10%20%2F%2011-405ccc) ![Electron](https://img.shields.io/badge/Electron-pdf.js-405ccc)

<br>

![LahLah PDF: a signed agreement open with page thumbnails](screenshot.png)

</div>

## Download

| Platform | Download | Notes |
|---|---|---|
| **macOS** 14 Sonoma or later | [**LahLah-PDF-mac.dmg**](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-mac.dmg) | Universal (Apple silicon + Intel). Signed with Developer ID and notarized by Apple. Open the DMG and drag **LahLah PDF** to **Applications**. |
| **Windows** 10 / 11 (64-bit) | [**LahLah-PDF-windows.exe**](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-windows.exe) | One-click installer for the current user (no admin rights). The installer is not code-signed yet, so Windows SmartScreen may say *Windows protected your PC*: click **More info ▸ Run anyway**. |

All releases: [github.com/alfredang/lahlahpdf/releases](https://github.com/alfredang/lahlahpdf/releases)

To open every PDF with LahLah PDF:
- **Mac:** in Finder select any PDF ▸ **Get Info** (⌘I) ▸ *Open with:* **LahLah PDF** ▸ **Change All…**
- **Windows:** the installer registers LahLah PDF for `.pdf` files. To make it the default, click **Make LahLah PDF my PDF app** on the welcome screen (it opens *Settings ▸ Apps ▸ Default apps*), or right-click any PDF ▸ **Open with ▸ Choose another app** ▸ **LahLah PDF** ▸ **Always**.

## About

A PDF reader, editor and signer for Mac, Windows, iPhone, iPad and Android. The builds share one design
and save the same standard PDF annotations; the Mac and Windows versions also share one signature format
and can take a signature from your phone:
- **macOS**: native SwiftUI + Apple PDFKit (`LahLahPDF/`).
- **Windows**: Electron + React, Mozilla pdf.js to render and pdf-lib to write (`windows/`), packaged
  like LahLah Drama with electron-builder as an NSIS installer.
- **iPhone and iPad** (iOS 17+): native SwiftUI + PDFKit (`LahLahPDFMobile/`), sharing the PDF engine in
  `LahLahPDF/Document` and `LahLahPDF/Editor` with the Mac app. Version 1.0.1 was sent
  to App Review on 24 December 2026, and again on 30 December 2026 with the screen recording Apple asked for.
- **Android** (8+): Kotlin, Jetpack Compose and PDFBox, in its own repository,
  [lahlahpdfapp_android](https://github.com/alfredang/lahlahpdfapp_android). Version 1.0.1 was sent
  to Google Play review on 24 December 2026.

Annotations are saved as standard PDF annotations (ink, highlight, underline, strikeout, free text,
note, square), so a file signed on one platform opens and stays editable on the other, and in Acrobat,
Preview and browsers.
Part of the LahLah family (LahLah Voice, LahLah Video, LahLah Drama): warm sand paper, dark ink,
one ember accent, light appearance; tokens in `LahLahPDF/Support/Brand.swift`, copied from
LahLah Voice's `Apps/Shared/Brand.swift`.

## Features

| Area | What it does |
|---|---|
| **Read** | Open any PDF, thumbnails sidebar, continuous / single / two-page layouts, zoom, find (⌘F, Return, ‹ › to step through matches), print, password-protected PDFs |
| **Annotate** | Highlight, underline, strikethrough, add text, sticky notes, freehand drawing, rectangles; colour and line width under **Style** |
| **Edit** | Click to select an annotation, drag to move, drag the corner dot to resize, Delete to remove, double-click text to edit, full undo/redo (⌘Z / ⇧⌘Z) |
| **Edit Text** | Select existing text and click **Edit Text**: the words are covered with white and your replacement is placed on top (PDFs store positioned glyphs, not editable paragraphs) |
| **Pages** | Drag thumbnails to reorder; right-click to rotate, delete, insert a blank page, insert pages from other PDFs, or export a page |
| **Combine** | File ▸ Combine PDFs… (⇧⌘M): drop or add files, drag into order, **Combine & Save…** |
| **Lock signatures** | **Export ▸ Export Flattened Copy…** (⇧⌘E): saves a copy with every signature, drawing, text box and highlight burned into the page, so nothing can be moved or deleted. Text stays searchable; the open document stays editable. Links and form fields are not kept in the flattened copy |
| **Sign** | **Sign** ▸ pick a saved signature ▸ click on the page (also on top of form fields). New signatures: **Draw on Mac** (trackpad) or **Sign with Phone** (scan the QR code, draw with a finger, tap *Use Signature*) |

### How phone signing works
1. The Mac starts a one-shot HTTP server on the local network and shows a QR code for
   `http://<mac-ip>:<port>/sign/<random-token>`.
2. The phone opens a finger-drawing page served by the Mac and posts the strokes back.
3. Only requests carrying the 128-bit token are accepted, only one signature is taken, and the
   server stops when the sheet closes. If macOS is blocking local-network access, the sheet says so
   and opens the right settings page. Nothing leaves your network; no account or cloud service.
4. The phone and the computer must be on the **same Wi-Fi**. The first time, macOS may ask to allow
   local-network access / incoming connections, and Windows Defender Firewall may ask to allow
   **LahLah PDF**: allow it on **Private networks**.

The Windows build works the same way (`windows/electron/phoneServer.ts`) and labels these signatures
*Phone*, and ones drawn with the mouse *This computer*.

### How signatures are stored
Each signature is saved as vector strokes (JSON) in the app's sandbox container:
`~/Library/Containers/com.tertiaryinfotech.lahlahpdf/Data/Library/Application Support/LahLahPDF/Signatures/`.
Manage them from **Sign ▸ Manage Signatures…** (right-click to rename/delete).
On Windows they are in `%APPDATA%\LahLah PDF\Signatures\` (**Sign ▸ Show Folder**), in the same JSON
format, so a signature file can be copied between a Mac and a PC.
On the page a signature becomes a standard PDF **ink annotation** (vector, readable by Acrobat,
Preview and browsers). It is an electronic signature image, not a certificate-based digital
signature (PAdES).

## Updates

[![Latest version](https://img.shields.io/github/v/release/alfredang/LahLahPDF?label=latest%20version&color=e8743b)](https://github.com/alfredang/LahLahPDF/releases/latest)

From version 1.1.0, the Mac and Windows apps update themselves. A new version is put in place when you quit, or
straight away with **Restart to update**. Your version is shown in the window. Older versions do not have this, so
install the newest one once by hand.

## Release a new version

```bash
./scripts/package_mac.sh      # universal build → Developer ID sign → dist/LahLah-PDF-mac.dmg → notarize → staple
```

Then publish the Mac and Windows files in one release:

```bash
scripts/package_mac.sh                         # dist/LahLah-PDF-mac.dmg and dist/appcast.xml
gh run download <run id> -R alfredang/lahlahpdf -n LahLah-PDF-windows -D dist/windows   # from the green "Windows app" run of this commit
gh release create vX.Y.Z dist/LahLah-PDF-mac.dmg dist/appcast.xml dist/windows/LahLah-PDF-windows.exe dist/windows/latest.yml --latest --title "…" --notes "…"
```

Installed apps read `appcast.xml` (Mac, [Sparkle](https://sparkle-project.org)) and `latest.yml` (Windows,
electron-updater) from the latest release. **Always publish all four files together**, or the other computer's app
finds no updates. Raise the Mac version **and build number** in `project.yml` and `version` in
`windows/package.json`. The key that signs Mac updates is kept
outside this repository, in `~/.config/tertiary/updates/` on the release Mac (one key for the Mac apps, one for LahLah Video and LahLah Drama). Never commit or print them. Without the key, installed apps refuse every later update, so keep a backup.

The script needs `ASC_KEY_ID` and `ASC_ISSUER_ID` in a local, git-ignored `.env`, the matching
`~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8`, and the *Developer ID Application* certificate
in a keychain on the search list (set `MAC_SIGN_ID` to its SHA-1 if two certificates share the name). Keep the asset name `LahLah-PDF-mac.dmg` so the
`releases/latest/download/LahLah-PDF-mac.dmg` link above always serves the newest version.

To change the app icon, edit `scripts/icon/make_icon.swift`, run `swift scripts/icon/make_icon.swift`,
then `npm run icons` in `windows/` so both apps share it.

## Build the Windows installer

```bash
cd windows
npm ci
npm run dist:win              # → windows/release/LahLah-PDF-windows.exe (x64 NSIS, unsigned)
```

`dist:win` runs the full build (pdf.js assets, type check, Vite, esbuild) first, and can run on macOS.
Keep the asset name `LahLah-PDF-windows.exe` so the `releases/latest/download/LahLah-PDF-windows.exe`
link always serves the newest version. Bump `version` in `windows/package.json` before each release.

## Build from source

### Windows (Electron)

Requirements: Node.js 22+.

```bash
cd windows
npm ci
npm start                     # build and run the app (works on macOS too, for development)
npm test                      # unit tests: PDF read/write, flatten, page edits, phone server, signature store
npm run e2e                   # 32 end-to-end checks in the real Electron app (Playwright)
```

### macOS

Requirements: Xcode 16+ (built with Xcode 27.2), macOS 14+, [XcodeGen](https://github.com/yonaskolb/XcodeGen).

```bash
xcodegen generate
xcodebuild -project LahLahPDF.xcodeproj -scheme LahLahPDF -configuration Release -derivedDataPath build/dd build
ditto "build/dd/Build/Products/Release/LahLah PDF.app" "/Applications/LahLah PDF.app"
```

`project.yml` is the source of truth; regenerate the Xcode project after adding files.
The app is sandboxed (`user-selected.read-write`, `network.server`, `network.client` for the local-network check, `print`).

## Layout

```
project.yml     XcodeGen spec (source of truth for the Xcode project)
scripts/        package_mac.sh: signed + notarized DMG; icon/make_icon.swift: draws the app icon
LahLahPDF/
  App/          app entry, windows, menu commands
  Document/     PDFFileDocument (ReferenceFileDocument), blank-page factory, PDFFlattener
  Editor/       EditorModel (all edits + undo), EditorPDFView (mouse tools), toolbar window,
                page sidebar, text sheet
  Combine/      Combine PDFs window
  Signatures/   Signature model + store, Mac signature pad, phone QR sheet,
                local HTTP server, phone signing page
  Support/      LahLah brand tokens, ink/text geometry, QR generation, LAN address lookup
windows/        Windows app (Electron + React + pdf.js + pdf-lib)
  electron/     main process: windows, menus, file IO, phone server, signature store, preload bridge
  shared/       PDF import/export + flatten (pdfio.ts), annotation geometry, signature format
  src/          renderer: viewer, annotation layer, sidebar, toolbar, sign / combine dialogs
  scripts/      pdf.js asset copy, esbuild for main/preload, icon generation
  tests/        Vitest unit tests and the Playwright Electron end-to-end run
```

---

<div align="center">

[![Download for Mac](https://img.shields.io/badge/Download-macOS%20(.dmg)-1c1b19?style=for-the-badge&logo=apple&logoColor=white)](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-mac.dmg) [![Download for Windows](https://img.shields.io/badge/Download-Windows%20(.exe)-405ccc?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/alfredang/lahlahpdf/releases/latest/download/LahLah-PDF-windows.exe)

© 2026 Tertiary Infotech Academy Pte Ltd

</div>

## iPhone and iPad app

```bash
xcodegen generate
# unit tests and the signing flow, on a simulator (xcrun simctl list devices)
xcodebuild test -project LahLahPDF.xcodeproj -scheme LahLahPDFMobile -destination 'id=<simulator id>' ARCHS=arm64
# signed .ipa for App Store Connect, in build/appstore/export
scripts/archive-ios.sh
```

Store text is in `store/app-store.json`, screenshots in `store/screenshots/`, and release notes in `CHANGELOG.md`.
The answers sent to App Review are in `store/app-review-reply.md`. `AppReviewTourUITests` records the walkthrough video on a
real iPhone or iPad; it is skipped unless `APP_REVIEW_TOUR=1`, and it clears the app's library on that device.
