import Foundation

extension Face {
    /// Made-up figures for the widget gallery, where the user has no data yet.
    /// The Android picker shows the same ones (res/layout/widget_preview_*.xml).
    static func sample(_ widgetId: String) -> Face {
        switch widgetId {
        case "widget.networth":
            sample("Net worth", "$128,460.00", "This month 2.4% · last 90 days", "bars", [52, 50, 54, 57, 55, 58, 61, 60, 58, 63, 66, 64, 67, 70, 69, 72, 71, 75, 78, 76, 80, 79, 83, 86, 84, 88, 91, 90, 95, 100])
        case "widget.daily":
            sample("Daily", "$86.50", "Spent on 12-22 · month $3,240.00 · income $12,000.00", "none", [])
        case "widget.month":
            sample("Monthly summary", "$8,760.00", "2026-12 balance · income $12,000.00 · spending $3,240.00", "none", [])
        case "widget.budget":
            sample("Groceries", "72%", "$1,440.00 / $2,000.00 · until 12-31", "progress", [72])
        case "widget.heatmap":
            sample("Spending heatmap", "", "Last 3 months", "heatmap", heatmap)
        case "widget.recent":
            sample("Last 7 days", "$612.40", "Spending over 7 days to 12-22", "bars", [45, 72, 30, 100, 58, 84, 66])
        case "widget.monthbars":
            sample("Monthly bars", "$3,240.00", "2026-12 · Daily spending", "bars", [30, 55, 18, 72, 40, 95, 60, 22, 48, 35, 80, 26, 64, 44, 100, 38, 57, 20, 70, 46, 33, 62])
        case "widget.card":
            sample("Credit card", "Due 12-28", "$1,234.00 · Interest-free until 2026-12-28", "none", [])
        case "widget.invest":
            sample("Portfolio", "$45,280.00", "Unrealized $3,120.00 · AAPL / VOO", "none", [])
        default:  // widget.goal
            sample("Trip", "64%", "$6,400.00 / $10,000.00 · 5 months", "progress", [64])
        }
    }

    private static let heatmap: [Double] = (0..<93).map { (day: Int) -> Double in
        day % 5 == 0 ? 0 : Double((day * 37 + day * day * 11) % 101)
    }

    private static func sample(
        _ title: String, _ headline: String, _ detail: String, _ chart: String, _ values: [Double]
    ) -> Face {
        let headline = headline.isEmpty ? "" : NSLocalizedString(headline, comment: "")
        let detail = NSLocalizedString(detail, comment: "")
        return Face(
            widgetId: "", scopeId: "", scopeName: "", title: NSLocalizedString(title, comment: ""),
            headline: headline, detail: detail, hiddenHeadline: headline, hiddenDetail: detail,
            chart: chart, values: values, alert: false, link: "")
    }
}
