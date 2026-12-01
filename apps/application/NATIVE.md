# Native application

Run these commands from `apps/application`. Checkout, accounts and menu routes use the running Next.js server. For a device or release, set `CAPACITOR_SERVER_URL` to its reachable HTTPS origin before syncing. Without a URL the app opens a static export of the main Yespiz interface with demo checkout and on-device order history. The Android npm scripts prepare the export automatically when CAPACITOR_SERVER_URL is unset.

## Android

For Play uploads, set `YESPIZZ_ANDROID_VERSION_CODE` higher than the latest uploaded build and set `YESPIZZ_ANDROID_VERSION_NAME` to the release label. The defaults are code 1 and name 1.0 for local builds.

For connected staging APKs, set `CAPACITOR_SERVER_URL` to the corresponding public HTTPS origin and run `npm run android:staging -w application` and `npm run android:staging -w courier` from the repository root. Set the origin separately for each build. The staging commands and the customer's signed release commands reject missing URLs and local HTTP URLs.

For customer Android push, place the Firebase client configuration for `com.yespiz.application` at `android/app/google-services.json` before building. In GitHub Actions, set the `GOOGLE_SERVICES_JSON_BASE64` secret and select `android_push` when starting the workflow. Configure the matching FCM project on the staging server and verify receipt on a device.

On both mobile platforms, complete or cancel Stripe Checkout and select **Open in the Yespizz app** on the HTTPS return page. Verify that the installed app opens the same order with its existing session. Run both cases with the app in the background and with it closed. If testing without the app installed, continue using the web page.

For local emulator testing, start the application on port 7031 and run in PowerShell:

```powershell
$env:CAPACITOR_SERVER_URL = "http://10.0.2.2:7031"
npx cap sync android
cd android
.\gradlew.bat assembleDebug
```

Use JDK 21 and the Android SDK specified in `android/variables.gradle`. The debug APK is written to `app/build/outputs/apk/debug/app-debug.apk` inside the Android project.

### Signed release exports

Set `ANDROID_KEYSTORE_PATH` to the absolute path of your existing upload keystore. Set `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_PASSWORD` in the shell environment or CI secret store. Set `CAPACITOR_SERVER_URL` to your hosted application origin.

From the repository root, run `npm run android:apk -w application` or `npm run android:aab -w application`. Under `apps/application/android/app/build/outputs/`, the files are `apk/release/app-release.apk` and `bundle/release/app-release.aab`.

## iOS

From the repository root on macOS, run `npm run ios:sync:connected -w application` with the intended public HTTPS origin in `CAPACITOR_SERVER_URL`. The CI simulator build uses a fixture origin. For TestFlight, sync the actual origin, select the Apple team for `com.yespiz.application`, set a new build number and archive the App scheme for a generic iOS device. Validate the archive in Xcode Organizer before uploading through the authorized account.

For an exported TestFlight package, the archive script checks the final signature, build number, HTTPS origin and production APNs entitlement. Set `APNS_PRODUCTION=1` on the staging server when testing push from TestFlight and use the configured app bundle ID as `APNS_TOPIC`.

On macOS with Xcode installed:

```sh
CAPACITOR_SERVER_URL=http://localhost:7031 npx cap sync ios
npx cap open ios
```

Select a simulator and run. For a physical device or archive, sync with the hosted HTTPS URL and configure the signing team in Xcode.

