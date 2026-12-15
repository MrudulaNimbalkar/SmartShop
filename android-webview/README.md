# SmartShop Android WebView + ML Kit Scanner Setup

The web app automatically detects `window.AndroidScanner` when running inside this Android WebView wrapper:

- Tapping **Scan** triggers `AndroidScanner.scan()` (Google ML Kit `GmsBarcodeScanning` with auto-zoom).
- Results return via `window.onNativeScan(code)` and errors via `window.onNativeScanError(msg)`.
- Outside the Android WebView (in Chrome / PWA), tapping **Scan** opens the continuous `html5-qrcode` back-camera scanner, with Photo & manual barcode input fallback.

## Build in Android Studio
1. Run `npm run build` in the project root.
2. Copy the contents of `dist/` into `android-webview/app/src/main/assets/` (or set your live HTTPS URL in `MainActivity.kt`).
3. Open `android-webview/` in Android Studio, Gradle Sync, and run **Build > Build APK(s)**.
