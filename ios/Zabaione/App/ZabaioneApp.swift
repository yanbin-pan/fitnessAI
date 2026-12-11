import SwiftUI

@main
struct ZabaioneApp: App {
    @State private var session: SessionStore
    @State private var api: APIClient

    init() {
        let session = SessionStore()
        _session = State(initialValue: session)
        _api = State(initialValue: APIClient(session: session))
        WatchSync.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(session)
                .environment(api)
        }
    }
}
