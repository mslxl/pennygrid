import AppIntents
import ExtensionFoundation
import Foundation
import UniformTypeIdentifiers

/// Entry point of the ExtensionKit app-intents extension.
@main
struct WealthCaptureExtension: AppIntentsExtension {}

/// One screenshot in, one pending record out. OCR and the BYOK request run in
/// this extension; the app only sees a pennygrid:// link, and still asks the user
/// to confirm before anything enters the ledger.
struct CaptureScreenshotIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.capture.title"
    static var description = IntentDescription("intent.capture.description")
    static var openAppWhenRun = true

    @Parameter(title: "param.screenshot", supportedContentTypes: [.image])
    var screenshot: IntentFile

    func perform() async throws -> some IntentResult & OpensIntent {
        let texts = try ScreenshotOCR.recognize(screenshot.data)
        let capturedAt = ISO8601DateFormatter().string(from: Date())
        var cloud: [String: Any]?
        if let config = BYOKKeychain.load() {
            do {
                cloud = try await BYOKCloud.parse(
                    texts: texts,
                    capturedAt: capturedAt,
                    config: config
                )
            } catch {
                // The screenshot still becomes a pending local candidate; the
                // user can retry the AI step from the app.
                cloud = nil
            }
        }
        let url = try CaptureLink.make(texts: texts, capturedAt: capturedAt, cloud: cloud)
        return .result(opensIntent: OpenURLIntent(url))
    }
}

/// Quick entry points shared with Android's launcher shortcuts: each one only
/// opens a pennygrid:// link, so the app still owns every write.
struct AddRecordIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.add.title"
    static var description = IntentDescription("intent.add.description")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "pennygrid://add")!))
    }
}

struct OpenCaptureIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.openCapture.title"
    static var description = IntentDescription("intent.openCapture.description")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "pennygrid://screenshot")!))
    }
}

struct SearchRecordsIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.search.title"
    static var description = IntentDescription("intent.search.description")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "pennygrid://search")!))
    }
}

/// Registers the entry points with Siri, Spotlight and the Shortcuts app, which
/// is also how they reach Control Center on iOS 18.
struct WealthShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddRecordIntent(),
            phrases: ["Record with \(.applicationName)"],
            shortTitle: "shortcut.add.title",
            systemImageName: "square.and.pencil"
        )
        AppShortcut(
            intent: OpenCaptureIntent(),
            phrases: ["Capture an expense with \(.applicationName)"],
            shortTitle: "shortcut.capture.title",
            systemImageName: "camera.viewfinder"
        )
        AppShortcut(
            intent: SearchRecordsIntent(),
            phrases: ["Search activity with \(.applicationName)"],
            shortTitle: "shortcut.search.title",
            systemImageName: "magnifyingglass"
        )
    }
}

/// Stores the user's own endpoint in Keychain. The parse intent only reads it;
/// the key is never passed into the TSX app.
struct ConfigureBYOKIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.byok.title"
    static var description = IntentDescription("intent.byok.description")
    static var openAppWhenRun = false

    @Parameter(title: "param.endpoint", description: "param.endpoint.description")
    var endpoint: String

    @Parameter(title: "param.model")
    var model: String

    @Parameter(title: "API Key")
    var apiKey: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let key = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        if key.isEmpty {
            BYOKKeychain.clear()
            return .result(dialog: "dialog.byok.cleared")
        }
        let cleanEndpoint = endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: cleanEndpoint),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            throw CaptureFailure.badEndpoint
        }
        let cleanModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanModel.isEmpty else {
            throw CaptureFailure.badResponse(String(localized: "error.modelEmpty"))
        }
        try BYOKKeychain.save(
            BYOKConfig(endpoint: cleanEndpoint, model: cleanModel, apiKey: key)
        )
        return .result(dialog: IntentDialog(stringLiteral: String(format: String(localized: "dialog.byok.saved"), cleanModel)))
    }
}
