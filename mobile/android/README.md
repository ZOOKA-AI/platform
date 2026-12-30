# ZOOKA-AI for Android

The site (https://zooka-ai.com) in a WebView, plus native screen sharing for live sessions.
Android browsers have no `getDisplayMedia`, so no web page can share a phone's screen; this app
captures it with MediaProjection and publishes it into the same LiveKit room.

## How it works

1. The live session page detects `window.ZookaNative` (injected by the app as a WebMessageListener
   that the WebView scopes to `https://zooka-ai.com`) and sends `{"type":"hello"}`.
2. The app answers with `screen: true` and a fresh `screenDocument` ID for the main document.
   Older apps without this ID show an update notice and keep native sharing disabled.
3. On tap, the page mints a fresh single-room token at `/api/live/token` with the member's own
   session and posts `screen:start` with the URL, token and a request ID formed from the
   document ID and an increasing sequence number. Stops and replies carry the same request ID.
4. The app asks Android for screen-capture consent, joins the room as a second participant
   (LiveKit Android SDK) and publishes only the screen track, with the system's capture
   notification as another way to stop. It reports `started`, `stopped` or `error`.
   Changing rooms or replacing the document cancels pending requests and ends capture.

The standalone request lifecycle test runs with JDK 17 from `mobile/android`.

```sh
classes="$(mktemp -d)"
javac -d "$classes" app/src/main/java/ai/zooka/live/ScreenRequests.java app/src/test/java/ai/zooka/live/ScreenRequestsTest.java
java -cp "$classes" ai.zooka.live.ScreenRequestsTest
```

The app stores no credential. Only zooka-ai.com pages load inside it; every other link opens in
the system browser.

## Build and download

CI (`.github/workflows/android.yml`) builds on every change under `mobile/android/` and, on `main`,
publishes the APK at:

https://github.com/ZOOKA-AI/chatbot/releases/download/android-latest/zooka-live.apk

Locally: `gradle assembleDebug` in this folder (JDK 17, Android SDK 35, Gradle 8.10).

## Known limits

- Google sign-in does not run inside Android WebViews (Google blocks it); sign in with email
  inside the app.
- The APK is signed with a CI-held development key. Before a Play Store release, add a release
  keystore as a repository secret and sign `assembleRelease` with it.

## Local phone check in Agent mode

The official app advertises the phone check only on the main frame of its
exact configured origin. When the user taps the check in chat, Android
asks for confirmation and displays the OS version, battery, available app
storage and microphone and camera permission states locally. A second
explicit action opens this app's system settings. No result is posted to the
web page or agent. No Accessibility service, remote input permission or
background device access is requested.
