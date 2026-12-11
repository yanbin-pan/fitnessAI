import Foundation
import WatchConnectivity
#if canImport(WidgetKit)
import WidgetKit
#endif

/// Carries today's snapshot from the phone to the watch. The phone sends it as the latest application context (only the
/// newest one is delivered, which is what a summary wants); the watch stores it in its own App Group for its views and
/// complications.
final class WatchSync: NSObject, WCSessionDelegate, @unchecked Sendable {
    static let shared = WatchSync()
    private let key = "todaySnapshot"

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Phone side: called after each day load.
    func send(_ snapshot: TodaySnapshot) {
        #if os(iOS)
        guard WCSession.isSupported(), WCSession.default.activationState == .activated, WCSession.default.isWatchAppInstalled,
              let data = try? JSONEncoder().encode(snapshot) else { return }
        try? WCSession.default.updateApplicationContext([key: data])
        #endif
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        guard let data = context[key] as? Data, let snapshot = try? JSONDecoder().decode(TodaySnapshot.self, from: data) else { return }
        AppGroup.save(snapshot)
        #if canImport(WidgetKit)
        WidgetCenter.shared.reloadAllTimelines()
        #endif
        NotificationCenter.default.post(name: .todaySnapshotChanged, object: nil)
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {}

    #if os(iOS)
    func sessionDidBecomeInactive(_ session: WCSession) {}
    func sessionDidDeactivate(_ session: WCSession) { WCSession.default.activate() }
    #endif
}

extension Notification.Name {
    static let todaySnapshotChanged = Notification.Name("app.zabaione.todaySnapshotChanged")
}
