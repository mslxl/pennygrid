import CryptoKit
import Foundation

/// One widget's text and chart, written by the app (app/src/widgetFaces.ts).
struct Face: Decodable {
    let widgetId: String
    let scopeId: String
    let scopeName: String
    let title: String
    let headline: String
    let detail: String
    let hiddenHeadline: String
    let hiddenDetail: String
    let chart: String
    let values: [Double]
    let alert: Bool
    let link: String
}

struct Book: Decodable {
    let version: Int
    let bookId: String
    let bookName: String
    let generatedAt: String
    let day: String
    let staleNote: String
    let faces: [Face]
}

/// The widget snapshots the app left, opened. Only the `w1` envelopes
/// (app/ext/wealth-native/src/widget.rs) are read, never the ledger.
struct SnapshotStore {
    /// Local encryption wraps the envelopes in a key only the PIN opens.
    var encrypted = false
    /// The latest book first.
    var books: [Book] = []

    private static let key = "wealth.widget.key"
    private static let prefix = "wealth.widget.snapshot."

    private static var file: URL? {
        #if os(macOS)
        // The app is not sandboxed and its widgets are, so `~` differs between
        // them; an entitlement lets the widgets read this one folder.
        guard let home = getpwuid(getuid())?.pointee.pw_dir,
            let app = Bundle.main.bundleIdentifier?.replacingOccurrences(of: ".widgets", with: "")
        else { return nil }
        return URL(fileURLWithPath: String(cString: home))
            .appendingPathComponent("Library/Application Support/\(app)/storage.json")
        #else
        return AppGroup.folder?.appendingPathComponent(AppGroup.fileName)
        #endif
    }

    static func read() -> SnapshotStore {
        var store = SnapshotStore()
        guard let file, let data = try? Data(contentsOf: file),
            let values = try? JSONDecoder().decode([String: String].self, from: data),
            let key = values[key]
        else { return store }
        let sealed = values.filter { $0.key.hasPrefix(prefix) }.values
        store.encrypted = key.hasPrefix("l1.") || sealed.contains { $0.hasPrefix("l1.") }
        if !store.encrypted {
            store.books = sealed.compactMap { open($0, key: key) }
                .sorted { $0.generatedAt > $1.generatedAt }
        }
        return store
    }

    private static func open(_ sealed: String, key: String) -> Book? {
        let parts = sealed.split(separator: ".").map(String.init)
        guard parts.count == 3, parts[0] == "w1",
            let key = Data(base64Encoded: key),
            let nonce = Data(base64Encoded: parts[1]),
            let ciphertext = Data(base64Encoded: parts[2]),
            let box = try? AES.GCM.SealedBox(combined: nonce + ciphertext),
            let plain = try? AES.GCM.open(
                box, using: SymmetricKey(data: key), authenticating: Data("wealth-widget-v1".utf8)),
            let book = try? JSONDecoder().decode(Book.self, from: plain),
            book.version == 1
        else { return nil }
        return book
    }

    /// The chosen book and scope, or the latest book's first.
    func face(_ widgetId: String, choice: FaceEntity?) -> (book: Book, face: Face?)? {
        guard let book = books.first(where: { $0.bookId == choice?.bookId }) ?? books.first else { return nil }
        let faces = book.faces.filter { $0.widgetId == widgetId }
        return (book, faces.first { $0.scopeId == choice?.scopeId } ?? faces.first)
    }
}
