import AppIntents
import ExtensionFoundation
import Foundation
import UniformTypeIdentifiers

/// Entry point of the ExtensionKit app-intents extension.
@main
struct WealthCaptureExtension: AppIntentsExtension {}

/// One screenshot in, one pending record out. This extension reads the text, or
/// leaves the picture for an AI that sees; it never uses the network. The app
/// gets a pennygrid:// link, asks the user's AI if there is one, and still has
/// the user confirm before anything enters the ledger.
struct CaptureScreenshotIntent: AppIntent {
    static var title: LocalizedStringResource = "intent.capture.title"
    static var description = IntentDescription("intent.capture.description")
    static var openAppWhenRun = true

    @Parameter(title: "param.screenshot", supportedContentTypes: [.image])
    var screenshot: IntentFile

    func perform() async throws -> some IntentResult & OpensIntent {
        // The app's clock: what it records is a local day.
        let capturedAt = Date().formatted(
            Date.ISO8601FormatStyle(timeZone: .current).year().month().day().timeZone(separator: .colon)
                .time(includingFractionalSeconds: false)
        )
        let url: URL
        if let folder = SharedPictures.folder {
            let picture = try SharedPictures.leave(screenshot.data, in: folder)
            url = try CaptureLink.make(picture: picture, capturedAt: capturedAt)
        } else {
            url = try CaptureLink.make(texts: ScreenshotOCR.recognize(screenshot.data), capturedAt: capturedAt)
        }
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
