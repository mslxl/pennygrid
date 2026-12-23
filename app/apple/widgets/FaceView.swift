import SwiftUI
import WidgetKit

struct FaceEntry: TimelineEntry {
    enum Content {
        case face(Face, staleNote: String?)
        case note(LocalizedStringKey)
    }

    let date: Date
    let content: Content
    let showAmounts: Bool
    let lockScreenAmounts: Bool
}

/// Lays one face out in whichever family the user picked.
struct FaceView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var colorScheme
    let name: LocalizedStringKey
    let entry: FaceEntry

    // The card, foreground, muted-foreground and down colors of app/theme.json.
    private var dark: Bool { colorScheme == .dark }
    private var card: Color { dark ? Color(hex: 0x1c1a17) : .white }
    private var text: Color { dark ? Color(hex: 0xf5f2ec) : Color(hex: 0x12100e) }
    private var muted: Color { dark ? Color(hex: 0xa8a299) : Color(hex: 0x6f6a61) }
    private var alert: Color { dark ? Color(hex: 0xf97066) : Color(hex: 0xb42318) }

    private var onLockScreen: Bool {
        #if os(iOS)
        return [.accessoryInline, .accessoryCircular, .accessoryRectangular].contains(family)
        #else
        return false
        #endif
    }

    var body: some View {
        Group {
            switch entry.content {
            case .note(let note):
                VStack(alignment: .leading, spacing: 4) {
                    Text(name).font(.caption)
                    Text(note).font(.caption2).opacity(0.7)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            case .face(let face, let staleNote):
                let amounts = onLockScreen ? entry.lockScreenAmounts : entry.showAmounts
                layout(
                    face,
                    headline: amounts ? face.headline : face.hiddenHeadline,
                    detail: amounts ? face.detail : face.hiddenDetail,
                    staleNote: staleNote
                )
                .widgetURL(URL(string: face.link))
            }
        }
        .containerBackground(card, for: .widget)
    }

    @ViewBuilder
    private func layout(_ face: Face, headline: String, detail: String, staleNote: String?) -> some View {
        #if os(iOS)
        switch family {
        case .accessoryInline:
            Text("\(face.title) \(headline)").privacySensitive()
        case .accessoryCircular:
            if face.chart == "progress" {
                Gauge(value: min(100, max(0, face.values.first ?? 0)), in: 0...100) {
                    Text(face.title)
                } currentValueLabel: {
                    Text(headline)
                }
                .gaugeStyle(.accessoryCircularCapacity)
            } else {
                ZStack {
                    AccessoryWidgetBackground()
                    VStack(spacing: 0) {
                        // Hidden amounts all look alike without a name.
                        Text(face.title).font(.system(size: 10)).minimumScaleFactor(0.7).lineLimit(1)
                        // A due date breaks after its first word; an amount must not break.
                        Text(headline).font(.headline).minimumScaleFactor(0.4)
                            .lineLimit(headline.contains(" ") ? 2 : 1)
                            .multilineTextAlignment(.center)
                            .privacySensitive()
                    }
                    .padding(6)
                }
            }
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text(face.title).font(.caption2).lineLimit(1)
                Text(headline).font(.headline).minimumScaleFactor(0.6).lineLimit(1).privacySensitive()
                Text(staleNote ?? detail).font(.caption2).lineLimit(1).privacySensitive()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            homeCard(face, headline: headline, detail: detail, staleNote: staleNote)
        }
        #else
        homeCard(face, headline: headline, detail: detail, staleNote: staleNote)
        #endif
    }

    private func homeCard(_ face: Face, headline: String, detail: String, staleNote: String?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(face.title).font(.caption).foregroundStyle(muted).lineLimit(1)
            if !headline.isEmpty {
                Text(headline)
                    .font(.title2.weight(.semibold))
                    .foregroundStyle(text)
                    .minimumScaleFactor(0.5)
                    .lineLimit(1)
                    .privacySensitive()
            }
            switch face.chart {
            case "progress":
                ProgressBar(percent: face.values.first ?? 0).fill(face.alert ? alert : text)
                    .background(Capsule().fill(text.opacity(0.15)))
                    .frame(height: 7)
            case "bars" where !face.values.isEmpty:
                Bars(values: face.values).fill(text.opacity(0.9)).frame(maxHeight: .infinity)
            case "heatmap" where !face.values.isEmpty:
                Heatmap(values: face.values, color: text).frame(maxHeight: .infinity)
            default:
                Spacer(minLength: 0)
            }
            Text(detail).font(.caption2).foregroundStyle(muted)
                .lineLimit(family == .systemSmall && face.chart != "bars" ? 3 : 2)
                .privacySensitive()
            if let staleNote {
                Text(staleNote).font(.caption2).foregroundStyle(muted).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct ProgressBar: Shape {
    let percent: Double

    func path(in rect: CGRect) -> Path {
        guard percent > 0 else { return Path() }
        let width = max(rect.height, rect.width * min(100, percent) / 100)
        return Capsule().path(in: CGRect(x: 0, y: 0, width: width, height: rect.height))
    }
}

private struct Bars: Shape {
    let values: [Double]

    func path(in rect: CGRect) -> Path {
        var path = Path()
        let gap: CGFloat = values.count > 15 ? 2 : 4
        let width = (rect.width - gap * CGFloat(values.count - 1)) / CGFloat(values.count)
        for (index, value) in values.enumerated() {
            let height = max(2, rect.height * value / 100)
            let bar = CGRect(
                x: CGFloat(index) * (width + gap), y: rect.height - height, width: width, height: height)
            path.addRoundedRect(in: bar, cornerSize: CGSize(width: min(2, width / 2), height: min(2, width / 2)))
        }
        return path
    }
}

/// Weeks run left to right, seven days to a column, ending today.
private struct Heatmap: View {
    let values: [Double]
    let color: Color

    var body: some View {
        Canvas { context, size in
            let weeks = (values.count + 6) / 7
            let gap: CGFloat = 2
            let cell = min(
                (size.width - gap * CGFloat(weeks - 1)) / CGFloat(weeks), (size.height - gap * 6) / 7)
            for (index, value) in values.enumerated() {
                let day = CGRect(
                    x: CGFloat(index / 7) * (cell + gap), y: CGFloat(index % 7) * (cell + gap),
                    width: cell, height: cell)
                context.fill(
                    Path(roundedRect: day, cornerRadius: cell / 4),
                    with: .color(color.opacity(value > 0 ? 0.25 + value * 0.0075 : 0.08)))
            }
        }
    }
}

extension Color {
    fileprivate init(hex: UInt32) {
        self.init(
            red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255,
            blue: Double(hex & 0xff) / 255)
    }
}
