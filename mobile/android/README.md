# Native Android app

Package `org.nepalscouts.rescuer`. It is separate from the Play Store wrapper in `../android-play-wrapper`, which opens the web app.

- Android 7 or newer (the push-to-talk library needs it), target Android 16, Java 17, Kotlin.
- A debug build installs beside the real app as `.staging` and talks to the staging server. Only a release build talks to the live server.

```
gradle -p mobile/android :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

## How records reach the server
- SOS, mission steps, check-ins, messages, positions and photos are stored in Room first. Each keeps its own `client_event_id`, so sending one twice stores it once.
- The app says "received" only after the server confirmed it. An SOS is retried without end. A step that the server refuses stays visible as refused.
- Being offline never signs anyone out. The last status is kept, encrypted with a key from the Android Keystore.
- Low Data Mode is on by default: a position about every 30 seconds, uploads in batches of up to 80, photos on Wi-Fi only.

## Tracking
Tracking starts only from a visible mission step, after the location permission. It stops when the mission ends, also when Command ends it.
If Android stops the service and does not let it return, a notification tells the rescuer.

## Not verified
No build of this version has run on a real phone yet. See `docs/TEST_REPORT.md`.
