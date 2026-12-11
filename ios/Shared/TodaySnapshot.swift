import Foundation

/// What the widgets and the watch show without a network call: today's totals against the targets and the companion's
/// mood. The app writes it to the App Group after every day load; the extensions only read it.
struct TodaySnapshot: Codable, Equatable, Sendable {
    struct Macros: Codable, Equatable, Sendable {
        var kcal: Double
        var proteinG: Double
        var carbsG: Double
        var fatG: Double
        var fibreG: Double
    }

    var date: String
    var totals: Macros
    var targets: Macros
    var mood: String
    var updatedAt: Date

    var kcalLeft: Int { max(0, Int((targets.kcal - totals.kcal).rounded())) }

    static let placeholder = TodaySnapshot(
        date: "2027-01-01",
        totals: Macros(kcal: 1240, proteinG: 72, carbsG: 130, fatG: 41, fibreG: 18),
        targets: Macros(kcal: 2100, proteinG: 130, carbsG: 230, fatG: 70, fibreG: 30),
        mood: "okay",
        updatedAt: .now
    )
}

/// The App Group every target shares (see the .entitlements files).
enum AppGroup {
    static let id = "group.app.zabaione"
    private static let snapshotKey = "todaySnapshot"

    static var defaults: UserDefaults { UserDefaults(suiteName: id) ?? .standard }

    static func save(_ snapshot: TodaySnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        defaults.set(data, forKey: snapshotKey)
    }

    static func loadSnapshot() -> TodaySnapshot? {
        guard let data = defaults.data(forKey: snapshotKey) else { return nil }
        return try? JSONDecoder().decode(TodaySnapshot.self, from: data)
    }
}
