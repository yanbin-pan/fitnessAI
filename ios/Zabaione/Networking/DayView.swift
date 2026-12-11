import Foundation

/// The parts of the server's DayView (shared/src/api.ts) the native app reads so far. Unknown fields are ignored, so the
/// server can grow without breaking older app versions.
struct DayView: Decodable, Sendable {
    struct Macros: Decodable, Sendable {
        var kcal: Double
        var proteinG: Double
        var carbsG: Double
        var fatG: Double
        var fibreG: Double
    }

    struct Targets: Decodable, Sendable {
        var base: Macros
        var adjusted: Macros
    }

    struct Companion: Decodable, Sendable {
        var mood: String
    }

    var date: String
    var today: String
    var targets: Targets
    var totals: Macros
    var companion: Companion

    var snapshot: TodaySnapshot {
        func convert(_ m: Macros) -> TodaySnapshot.Macros {
            .init(kcal: m.kcal, proteinG: m.proteinG, carbsG: m.carbsG, fatG: m.fatG, fibreG: m.fibreG)
        }
        return TodaySnapshot(date: date, totals: convert(totals), targets: convert(targets.adjusted), mood: companion.mood, updatedAt: .now)
    }
}
