# App installation

## Purpose

Launch either app as an installed web app or Android wrapper, with static app assets cached by a service worker.

## Entry Points

- `/` uses [`manifest.json`](../../manifest.json) and [`sw.js`](../../sw.js); `/ascend/index.html` uses [`ascend/manifest.json`](../../ascend/manifest.json) and [`ascend/sw.js`](../../ascend/sw.js).
- Android packages are built from [`android/`](../../android/) by [Build Android APK](../../.github/workflows/android.yml). Reference: [Android app](../../.github/features/android-app.md).

## Expected Behavior

- Each installed app opens its own start page. The service workers cache separate app shells and update their own versioned caches.
- The Android workflow builds signed Trusted Web Activity wrappers and publishes `ProgressiveOverload.apk` and `Ascend.apk` in separate releases. It runs on matching `main` pushes or manual dispatch; the Ascend release doesn't replace the main app's latest release.

## Edge Cases & Constraints

- Installation depends on browser and device support. A cached app shell does not make Supabase sign-in or writes available offline.
- Android fullscreen verification relies on a compatible browser, release signing and matching Digital Asset Links.

## Verification Recipe

1. On a supported browser, visit each hosted page or supported local origin and inspect its manifest, start URL and service-worker scope. Install or launch each app and confirm it opens the right shell. After loading once, go offline and check that cached assets load without treating account writes as successful.
2. On an authorized Android test device, install the signed release APKs, confirm each opens the intended app in fullscreen, and test relaunch. Check an existing release rather than dispatching a publishing job for documentation verification.
