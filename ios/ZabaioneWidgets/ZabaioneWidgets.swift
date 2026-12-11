import SwiftUI
import WidgetKit

/// Home and Lock Screen: calories left and the macros, from the snapshot the app last saved. No network call.
struct TodayEntry: TimelineEntry {
    let date: Date
    let snapshot: TodaySnapshot
}

struct TodayProvider: TimelineProvider {
    func placeholder(in context: Context) -> TodayEntry { TodayEntry(date: .now, snapshot: .placeholder) }

    func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
        completion(TodayEntry(date: .now, snapshot: AppGroup.loadSnapshot() ?? .placeholder))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
        // The app reloads timelines whenever it saves a new snapshot; this refresh only catches the day rolling over.
        let entry = TodayEntry(date: .now, snapshot: AppGroup.loadSnapshot() ?? .placeholder)
        completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(30 * 60))))
    }
}

struct TodayWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: TodayEntry

    var body: some View {
        switch family {
        case .accessoryCircular:
            Gauge(value: Double(entry.snapshot.kcalLeft), in: 0...max(1, entry.snapshot.targets.kcal)) {
                Text("kcal")
            } currentValueLabel: {
                Text("\(entry.snapshot.kcalLeft)")
            }
            .gaugeStyle(.accessoryCircularCapacity)
        default:
            VStack(alignment: .leading, spacing: 6) {
                Text("\(entry.snapshot.kcalLeft)").font(.title.weight(.semibold)).monospacedDigit()
                Text("kcal left").font(.caption).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                Text("P \(Int(entry.snapshot.totals.proteinG)) · C \(Int(entry.snapshot.totals.carbsG)) · F \(Int(entry.snapshot.totals.fatG))")
                    .font(.caption2).monospacedDigit()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "app.zabaione.today", provider: TodayProvider()) { entry in
            TodayWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Today")
        .description("Calories left and today's macros.")
        .supportedFamilies([.systemSmall, .accessoryCircular])
    }
}

@main
struct ZabaioneWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
    }
}
