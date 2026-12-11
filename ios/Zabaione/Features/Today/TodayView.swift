import SwiftUI

/// Today: the calories and macros card at the top, the coach chat under it (the chat arrives in the next step).
struct TodayView: View {
    @Environment(APIClient.self) private var api
    @State private var day: DayView?
    @State private var failed = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    if let day {
                        SummaryCard(snapshot: day.snapshot)
                    } else if failed {
                        ContentUnavailableView("Couldn't load today", systemImage: "wifi.exclamationmark", description: Text("Pull to try again."))
                    } else {
                        ProgressView().padding(.top, 80)
                    }
                    // Placeholder for the coach chat and composer (native core phase).
                    Text("Chat with Zabaione comes next.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                .padding()
            }
            .background(Neumorphic.background)
            .navigationTitle("Today")
            .refreshable { await load() }
            .task { await load() }
        }
    }

    private func load() async {
        do {
            day = try await api.today()
            failed = false
        } catch {
            failed = day == nil
        }
    }
}

/// Calories left in a ring, and a bar per macro, in the pastel tint each nutrient already has in the web app.
struct SummaryCard: View {
    let snapshot: TodaySnapshot

    var body: some View {
        HStack(alignment: .center, spacing: 20) {
            ZStack {
                Circle().stroke(.quaternary, lineWidth: 10)
                Circle()
                    .trim(from: 0, to: progress(snapshot.totals.kcal, snapshot.targets.kcal))
                    .stroke(Neumorphic.green, style: StrokeStyle(lineWidth: 10, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                VStack(spacing: 0) {
                    Text("\(snapshot.kcalLeft)").font(.title2.weight(.semibold)).monospacedDigit()
                    Text("kcal left").font(.caption2).foregroundStyle(.secondary)
                }
            }
            .frame(width: 104, height: 104)
            .accessibilityElement(children: .combine)

            VStack(spacing: 10) {
                MacroBar(name: "Protein", value: snapshot.totals.proteinG, target: snapshot.targets.proteinG, tint: Neumorphic.protein)
                MacroBar(name: "Carbs", value: snapshot.totals.carbsG, target: snapshot.targets.carbsG, tint: Neumorphic.carbs)
                MacroBar(name: "Fat", value: snapshot.totals.fatG, target: snapshot.targets.fatG, tint: Neumorphic.fat)
                MacroBar(name: "Fibre", value: snapshot.totals.fibreG, target: snapshot.targets.fibreG, tint: Neumorphic.fibre)
            }
        }
        .padding(20)
        .neumorphicCard()
    }
}

struct MacroBar: View {
    let name: String
    let value: Double
    let target: Double
    let tint: Color

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(name).font(.caption.weight(.medium))
                Spacer()
                Text("\(Int(value)) / \(Int(target)) g").font(.caption).monospacedDigit().foregroundStyle(.secondary)
            }
            GeometryReader { proxy in
                Capsule().fill(.quaternary)
                    .overlay(alignment: .leading) {
                        Capsule().fill(tint).frame(width: proxy.size.width * progress(value, target))
                    }
            }
            .frame(height: 6)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(name): \(Int(value)) of \(Int(target)) grams")
    }
}

func progress(_ value: Double, _ target: Double) -> Double {
    guard target > 0 else { return 0 }
    return min(1, max(0, value / target))
}
