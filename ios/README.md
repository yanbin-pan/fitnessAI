# Zabaione for iOS and watchOS

The native app: SwiftUI, iOS 26 and watchOS 26, talking to the same server as the web app. See the plan:
https://claude.ai/artifact/3arx4QUBPqP7SR2WYnKFEh

## Open it in Xcode

```sh
brew install xcodegen
cd ios
xcodegen            # writes Zabaione.xcodeproj from project.yml (not committed)
open Zabaione.xcodeproj
```

In Xcode, pick your team under Signing & Capabilities for the three targets (Zabaione, ZabaioneWidgets, ZabaioneWatch).
With a personal team, Sign in with Apple and App Groups work on your own devices; the App Group id
`group.app.zabaione` and the bundle ids `app.zabaione.ios*` are registered automatically the first time you run.

## Run against a local server

```sh
# from the repo root, Node 24
NODE_ENV=development DEV_AUTH_EMAIL=you@example.com OWNER_EMAIL=you@example.com \
  APPLE_CLIENT_IDS=app.zabaione.ios SESSION_SECRET=$(openssl rand -hex 32) \
  DATA_DIR=.data node server/src/main.ts
```

The Debug build calls `http://localhost:8080`, which the simulator reaches directly. For a real iPhone, change
`API_BASE_URL` under Debug in `project.yml` to your Mac's address on the same Wi-Fi.

Sign in with Apple only admits OWNER_EMAIL and ALLOWED_EMAILS. If you choose "Hide My Email" the address Apple sends is a
relay address, so it must be on the list too, or pick "Share My Email".

## Targets

| Target | What it is |
| --- | --- |
| Zabaione | The iPhone app: sign-in, Today summary card, tabs, Settings with account deletion |
| ZabaioneWidgets | Home and Lock Screen widget with calories left, from the App Group snapshot |
| ZabaioneWatch | Watch app showing today's numbers, synced from the phone over WatchConnectivity |
| ZabaioneTests | Swift Testing unit tests (`⌘U`) |

`Shared/` is compiled into every target that needs it: the today snapshot and the phone-to-watch sync.
