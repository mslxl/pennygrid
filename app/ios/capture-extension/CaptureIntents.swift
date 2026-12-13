import AppIntents
import ExtensionFoundation
import Foundation
import UniformTypeIdentifiers

/// Entry point of the ExtensionKit app-intents extension.
@main
struct WealthCaptureExtension: AppIntentsExtension {}

/// One screenshot in, one pending record out. OCR and the BYOK request run in
/// this extension; the app only sees a wealth:// link, and still asks the user
/// to confirm before anything enters the ledger.
struct CaptureScreenshotIntent: AppIntent {
    static var title: LocalizedStringResource = "Wealth 截图记账"
    static var description = IntentDescription(
        "在本机 OCR 一张支付截图，用你配置的 AI 解析后打开 Wealth 确认；不会自动记账。"
    )
    static var openAppWhenRun = true

    @Parameter(title: "截图", supportedContentTypes: [.image])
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
/// opens a wealth:// link, so the app still owns every write.
struct AddRecordIntent: AppIntent {
    static var title: LocalizedStringResource = "Wealth 记一笔"
    static var description = IntentDescription("打开 Wealth 的记一笔表单；不会自动记账。")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "wealth://add")!))
    }
}

struct OpenCaptureIntent: AppIntent {
    static var title: LocalizedStringResource = "Wealth 截图记账"
    static var description = IntentDescription("打开 Wealth 的截图记账入口；截图仍要你确认后才写入。")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "wealth://screenshot")!))
    }
}

struct SearchRecordsIntent: AppIntent {
    static var title: LocalizedStringResource = "Wealth 搜索流水"
    static var description = IntentDescription("打开 Wealth 的流水列表。")
    static var openAppWhenRun = true

    func perform() async throws -> some IntentResult & OpensIntent {
        return .result(opensIntent: OpenURLIntent(URL(string: "wealth://search")!))
    }
}

/// Registers the entry points with Siri, Spotlight and the Shortcuts app, which
/// is also how they reach Control Center on iOS 18.
struct WealthShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddRecordIntent(),
            phrases: ["用 \(.applicationName) 记一笔"],
            shortTitle: "记一笔",
            systemImageName: "square.and.pencil"
        )
        AppShortcut(
            intent: OpenCaptureIntent(),
            phrases: ["用 \(.applicationName) 截图记账"],
            shortTitle: "截图记账",
            systemImageName: "camera.viewfinder"
        )
        AppShortcut(
            intent: SearchRecordsIntent(),
            phrases: ["用 \(.applicationName) 找流水"],
            shortTitle: "搜索",
            systemImageName: "magnifyingglass"
        )
    }
}

/// Stores the user's own endpoint in Keychain. The parse intent only reads it;
/// the key is never passed into the TSX app.
struct ConfigureBYOKIntent: AppIntent {
    static var title: LocalizedStringResource = "Wealth 配置 AI"
    static var description = IntentDescription(
        "保存兼容 OpenAI 的接口地址、模型和 API Key 到 Keychain；Key 为空时清除配置。"
    )
    static var openAppWhenRun = false

    @Parameter(title: "接口地址", description: "完整的 /chat/completions 地址")
    var endpoint: String

    @Parameter(title: "模型")
    var model: String

    @Parameter(title: "API Key")
    var apiKey: String

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let key = apiKey.trimmingCharacters(in: .whitespacesAndNewlines)
        if key.isEmpty {
            BYOKKeychain.clear()
            return .result(dialog: "已清除 Wealth 的 AI 配置，截图记账只保留本地候选。")
        }
        let cleanEndpoint = endpoint.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: cleanEndpoint),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            throw CaptureFailure.badEndpoint
        }
        let cleanModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleanModel.isEmpty else {
            throw CaptureFailure.badResponse("模型不能为空")
        }
        try BYOKKeychain.save(
            BYOKConfig(endpoint: cleanEndpoint, model: cleanModel, apiKey: key)
        )
        return .result(dialog: "已存入 Keychain；截图记账会用 \(cleanModel) 解析。")
    }
}
