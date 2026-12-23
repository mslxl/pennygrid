import SwiftUI
import WidgetKit

/// Draws what the app last wrote. The app reloads the timelines itself; the
/// half-hour policy only covers a change of day or language it did not see.
struct FaceProvider<Intent: FaceIntent>: AppIntentTimelineProvider {
    let widgetId: String

    func placeholder(in context: Context) -> FaceEntry {
        sample
    }

    func snapshot(for intent: Intent, in context: Context) async -> FaceEntry {
        let entry = entry(intent, store: .read(), at: .now)
        // The gallery sells the widget; a note about missing data would not.
        if context.isPreview, case .note = entry.content { return sample }
        return entry
    }

    private var sample: FaceEntry {
        FaceEntry(date: .now, content: .face(.sample(widgetId), staleNote: nil), showAmounts: true, lockScreenAmounts: true)
    }

    func timeline(for intent: Intent, in context: Context) async -> Timeline<FaceEntry> {
        let store = SnapshotStore.read()
        let now = Date.now
        let midnight = Calendar.current.startOfDay(for: now.addingTimeInterval(86_400))
        return Timeline(
            entries: [entry(intent, store: store, at: now), entry(intent, store: store, at: midnight)],
            policy: .after(now.addingTimeInterval(1_800)))
    }

    private func entry(_ intent: Intent, store: SnapshotStore, at date: Date) -> FaceEntry {
        let content: FaceEntry.Content
        if store.encrypted {
            content = .note("Local encryption is on. Open Pennygrid to see this.")
        } else if let (book, face) = store.face(widgetId, choice: intent.face) {
            let stale = book.day != Self.day.string(from: date)
            content = face.map { .face($0, staleNote: stale ? book.staleNote : nil) } ?? .note("Nothing to show yet.")
        } else {
            content = .note("Open Pennygrid once to fill this widget.")
        }
        return FaceEntry(
            date: date, content: content,
            showAmounts: intent.showAmounts, lockScreenAmounts: intent.lockScreenAmounts)
    }

    private static var day: DateFormatter {
        let format = DateFormatter()
        format.calendar = Calendar(identifier: .gregorian)
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "yyyy-MM-dd"
        return format
    }
}

private let homeSmall: [WidgetFamily] = [.systemSmall, .systemMedium]
private let homeWide: [WidgetFamily] = [.systemMedium, .systemLarge]
#if os(iOS)
private let lockScreen: [WidgetFamily] = [.accessoryRectangular, .accessoryCircular, .accessoryInline]
#else
private let lockScreen: [WidgetFamily] = []
#endif

private func configuration<Intent: FaceIntent>(
    _ widgetId: String, _ intent: Intent.Type, name: LocalizedStringKey, note: LocalizedStringKey,
    families: [WidgetFamily]
) -> some WidgetConfiguration {
    AppIntentConfiguration(kind: widgetId, intent: intent, provider: FaceProvider<Intent>(widgetId: widgetId)) {
        FaceView(name: name, entry: $0)
    }
    .configurationDisplayName(name)
    .description(note)
    .supportedFamilies(families)
}

struct NetWorthWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.networth", BookIntent.self, name: "Net worth",
            note: "Net worth, month change and 90-day trend",
            families: homeSmall + [.systemLarge] + lockScreen)
    }
}
struct DailyWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.daily", BookIntent.self, name: "Daily",
            note: "Today's spending and month-to-date", families: homeSmall + lockScreen)
    }
}
struct MonthWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.month", BookIntent.self, name: "Monthly summary",
            note: "Income, spending and balance", families: homeSmall)
    }
}
struct BudgetWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.budget", BudgetIntent.self, name: "Budget",
            note: "Used, limit and progress", families: homeSmall + lockScreen)
    }
}
struct HeatmapWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.heatmap", HeatmapIntent.self, name: "Spending heatmap",
            note: "Calendar heatmap of daily spending", families: homeWide)
    }
}
struct RecentWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.recent", RecentIntent.self, name: "Last X days",
            note: "Daily spending bars and total", families: homeWide)
    }
}
struct MonthBarsWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.monthbars", BookIntent.self, name: "Monthly bars",
            note: "Daily spending bars for the month", families: homeWide)
    }
}
struct CardWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.card", CardIntent.self, name: "Card grace period",
            note: "Due date and statement", families: homeSmall + lockScreen)
    }
}
struct InvestWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.invest", InvestIntent.self, name: "Portfolio",
            note: "Market value, unrealized P/L and top holdings", families: homeSmall)
    }
}
struct GoalWidget: Widget {
    var body: some WidgetConfiguration {
        configuration(
            "widget.goal", GoalIntent.self, name: "Goal progress",
            note: "Progress, saved and target", families: homeSmall)
    }
}

@main
struct WealthWidgets: WidgetBundle {
    var body: some Widget {
        NetWorthWidget()
        DailyWidget()
        MonthWidget()
        BudgetWidget()
        HeatmapWidget()
        RecentWidget()
        MonthBarsWidget()
        CardWidget()
        InvestWidget()
        GoalWidget()
    }
}
