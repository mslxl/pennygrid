import AppIntents
import WidgetKit

/// A book and, where a widget has several, the budget, card, … it follows.
struct FaceEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Content"
    static let defaultQuery = FaceQuery()

    /// `widget|book|scope`.
    let id: String
    let name: String

    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }

    private var parts: [String] {
        id.split(separator: "|", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
    }
    var bookId: String { parts.count == 3 ? parts[1] : "" }
    var scopeId: String { parts.count == 3 ? parts[2] : "" }

    static func all(_ widgetId: String) -> [FaceEntity] {
        let books = SnapshotStore.read().books
        return books.flatMap { book in
            book.faces.filter { $0.widgetId == widgetId }.map { face in
                let name =
                    face.scopeName.isEmpty
                    ? book.bookName
                    : books.count > 1 ? "\(book.bookName) · \(face.scopeName)" : face.scopeName
                return FaceEntity(id: "\(widgetId)|\(book.bookId)|\(face.scopeId)", name: name)
            }
        }
    }
}

struct FaceQuery: EntityQuery {
    func entities(for identifiers: [String]) async throws -> [FaceEntity] {
        Set(identifiers.compactMap { $0.split(separator: "|").first.map(String.init) })
            .flatMap(FaceEntity.all)
            .filter { identifiers.contains($0.id) }
    }
}

// The system reads intents and their options from metadata made at build time,
// so every kind of choice is a type of its own.

struct BookOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.networth") }
}
struct BudgetOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.budget") }
}
struct HeatmapOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.heatmap") }
}
struct RecentOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.recent") }
}
struct CardOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.card") }
}
struct InvestOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.invest") }
}
struct GoalOptions: DynamicOptionsProvider {
    func results() async throws -> [FaceEntity] { FaceEntity.all("widget.goal") }
}

protocol FaceIntent: WidgetConfigurationIntent {
    var face: FaceEntity? { get }
    var showAmounts: Bool { get }
    /// Off unless asked for: anyone can read a lock screen.
    var lockScreenAmounts: Bool { get }
}

extension FaceIntent {
    var lockScreenAmounts: Bool { false }
}

struct BookIntent: FaceIntent {
    static let title: LocalizedStringResource = "Book"
    @Parameter(title: "Book", optionsProvider: BookOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
    @Parameter(title: "Show amounts on the Lock Screen", default: false) var lockScreenAmounts: Bool
}
struct BudgetIntent: FaceIntent {
    static let title: LocalizedStringResource = "Budget"
    @Parameter(title: "Budget", optionsProvider: BudgetOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
    @Parameter(title: "Show amounts on the Lock Screen", default: false) var lockScreenAmounts: Bool
}
struct CardIntent: FaceIntent {
    static let title: LocalizedStringResource = "Credit card"
    @Parameter(title: "Credit card", optionsProvider: CardOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
    @Parameter(title: "Show amounts on the Lock Screen", default: false) var lockScreenAmounts: Bool
}
struct HeatmapIntent: FaceIntent {
    static let title: LocalizedStringResource = "Period"
    @Parameter(title: "Period", optionsProvider: HeatmapOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
}
struct RecentIntent: FaceIntent {
    static let title: LocalizedStringResource = "Period"
    @Parameter(title: "Period", optionsProvider: RecentOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
}
struct InvestIntent: FaceIntent {
    static let title: LocalizedStringResource = "Portfolio"
    @Parameter(title: "Portfolio", optionsProvider: InvestOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
}
struct GoalIntent: FaceIntent {
    static let title: LocalizedStringResource = "Goal"
    @Parameter(title: "Goal", optionsProvider: GoalOptions()) var face: FaceEntity?
    @Parameter(title: "Show amounts", default: true) var showAmounts: Bool
}
