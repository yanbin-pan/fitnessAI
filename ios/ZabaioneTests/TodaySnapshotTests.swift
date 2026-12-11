import Foundation
import Testing
@testable import Zabaione

struct TodaySnapshotTests {
    @Test func kcalLeftNeverGoesNegative() {
        var snapshot = TodaySnapshot.placeholder
        #expect(snapshot.kcalLeft == 860)
        snapshot.totals.kcal = 2500
        #expect(snapshot.kcalLeft == 0)
    }

    @Test func decodesTheServersSnakeCaseDayView() throws {
        let json = """
        {"date":"2027-01-04","today":"2027-01-04",
         "targets":{"base":{"kcal":2000,"protein_g":120,"carbs_g":220,"fat_g":65,"fibre_g":30},
                    "adjusted":{"kcal":2200,"protein_g":130,"carbs_g":240,"fat_g":70,"fibre_g":30},
                    "add_back_kcal":200,"workout_kcal":250},
         "totals":{"kcal":900,"protein_g":50,"carbs_g":100,"fat_g":30,"fibre_g":12,"sugars_g":20},
         "companion":{"mood":"okay","avg_kcal":null},
         "entries":[],"messages":[]}
        """
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        let day = try decoder.decode(DayView.self, from: Data(json.utf8))
        #expect(day.snapshot.targets.kcal == 2200)
        #expect(day.snapshot.kcalLeft == 1300)
        #expect(day.snapshot.mood == "okay")
    }
}
