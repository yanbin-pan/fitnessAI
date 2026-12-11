import SwiftUI

/// The watch app in the first release: today's numbers now; voice logging and the companion come in the Apple layer phase.
@main
struct ZabaioneWatchApp: App {
    init() { WatchSync.shared.activate() }

    var body: some Scene {
        WindowGroup { WatchTodayView() }
    }
}

struct WatchTodayView: View {
    @State private var snapshot = AppGroup.loadSnapshot()

    var body: some View {
        Group {
            if let snapshot {
                VStack(spacing: 6) {
                    Text("\(snapshot.kcalLeft)").font(.system(.largeTitle, design: .rounded).weight(.semibold)).monospacedDigit()
                    Text("kcal left").font(.caption2).foregroundStyle(.secondary)
                    Text("Protein \(Int(snapshot.totals.proteinG)) of \(Int(snapshot.targets.proteinG)) g").font(.caption2)
                }
            } else {
                Text("Open Zabaione on your iPhone to start.").multilineTextAlignment(.center).font(.footnote)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .todaySnapshotChanged)) { _ in
            snapshot = AppGroup.loadSnapshot()
        }
    }
}
