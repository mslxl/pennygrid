import Foundation
import ImageIO
import Security
import Vision

/// One BYOK endpoint the user configured from a Shortcut. The key lives in the
/// Keychain; only the endpoint and model are ordinary strings.
struct BYOKConfig: Codable, Sendable {
    let endpoint: String
    let model: String
    let apiKey: String
}

enum CaptureFailure: LocalizedError {
    case noImage
    case noText
    case badEndpoint
    case badResponse(String)
    case badAnswer(String)

    var errorDescription: String? {
        switch self {
        case .noImage: return String(localized: "error.noImage")
        case .noText: return String(localized: "error.noText")
        case .badEndpoint: return String(localized: "error.badEndpoint")
        case .badResponse(let detail): return String(format: String(localized: "error.badResponse"), detail)
        case .badAnswer(let detail): return String(format: String(localized: "error.badAnswer"), detail)
        }
    }
}

enum BYOKKeychain {
    private static let service = "com.mslxl.pennygrid.ios.byok"
    private static let account = "config"

    static func load() -> BYOKConfig? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(BYOKConfig.self, from: data)
    }

    static func save(_ config: BYOKConfig) throws {
        let data = try JSONEncoder().encode(config)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            var insert = query
            insert.merge(attributes) { _, new in new }
            let added = SecItemAdd(insert as CFDictionary, nil)
            guard added == errSecSuccess else {
                throw CaptureFailure.badResponse(String(format: String(localized: "error.keychainWrite"), added))
            }
        } else if status != errSecSuccess {
            throw CaptureFailure.badResponse(String(format: String(localized: "error.keychainUpdate"), status))
        }
    }

    static func clear() {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}

enum ScreenshotOCR {
    /// Vision runs entirely on this device: the screenshot is never uploaded.
    static func recognize(_ data: Data) throws -> [String] {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw CaptureFailure.noImage
        }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        request.recognitionLanguages = ["zh-Hans", "en-US"]
        let handler = VNImageRequestHandler(cgImage: image, options: [:])
        try handler.perform([request])
        let lines = (request.results ?? []).compactMap { observation in
            observation.topCandidates(1).first?.string
        }
        let texts = lines
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        guard !texts.isEmpty else { throw CaptureFailure.noText }
        return texts
    }
}

enum BYOKCloud {
    static let systemPrompt = """
    你只负责把一张支付截图的 OCR 文本整理成一条待确认记录。只返回符合 schema 的 JSON，\
    不要补充页面里没有的信息；不确定的字段留空，不要猜金额。
    """

    /// Calls the user's own OpenAI-compatible endpoint. The extension performs
    /// the request so the app itself never needs the key.
    static func parse(texts: [String], capturedAt: String, config: BYOKConfig) async throws -> [String: Any] {
        guard let url = URL(string: config.endpoint), let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            throw CaptureFailure.badEndpoint
        }
        let payload: [String: Any] = [
            "source_package": "ios.shortcut",
            "source_name": "iOS 截图",
            "captured_at": capturedAt,
            "texts": texts,
            "schema": [
                "kind": "expense 或 income",
                "amount": "正数金额，最多两位小数，例如 12.34",
                "currency": "三位币种，默认 CNY",
                "merchant": "商户或收款方，无法确定时为空字符串",
                "occurred_on": "YYYY-MM-DD，无法确定时为空字符串",
                "category": "中文分类提示，无法确定时为空字符串",
                "description": "一句话说明",
                "confidence": "0 到 100 的整数",
            ] as [String: Any],
        ]
        let payloadData = try JSONSerialization.data(withJSONObject: payload)
        let payloadText = String(data: payloadData, encoding: .utf8) ?? "{}"
        let body: [String: Any] = [
            "model": config.model,
            "temperature": 0,
            "messages": [
                ["role": "system", "content": systemPrompt],
                ["role": "user", "content": payloadText],
            ],
        ]
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 30
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(config.apiKey)", forHTTPHeaderField: "Authorization")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)

        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw CaptureFailure.badResponse("HTTP \(http.statusCode)")
        }
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let choices = root["choices"] as? [[String: Any]],
              let message = choices.first?["message"] as? [String: Any],
              let content = message["content"] as? String else {
            throw CaptureFailure.badAnswer(String(localized: "error.missingContent"))
        }
        return try jsonObject(in: content)
    }

    /// Models often wrap JSON in a code fence or a sentence; take the outermost
    /// object and validate the fields the ledger gate will read.
    static func jsonObject(in content: String) throws -> [String: Any] {
        guard let start = content.firstIndex(of: "{"),
              let end = content.lastIndex(of: "}"), start < end else {
            throw CaptureFailure.badAnswer(String(localized: "error.noJsonObject"))
        }
        let slice = String(content[start...end])
        guard let data = slice.data(using: .utf8),
              let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw CaptureFailure.badAnswer(String(localized: "error.jsonUnreadable"))
        }
        let kind = object["kind"] as? String ?? ""
        guard kind == "expense" || kind == "income" else {
            throw CaptureFailure.badAnswer(String(localized: "error.badKind"))
        }
        let amount = object["amount"]
        guard amount is String || amount is NSNumber else {
            throw CaptureFailure.badAnswer(String(localized: "error.missingAmount"))
        }
        let description = object["description"] as? String ?? ""
        guard !description.trimmingCharacters(in: .whitespaces).isEmpty else {
            throw CaptureFailure.badAnswer(String(localized: "error.missingDescription"))
        }
        return object
    }
}

enum CaptureLink {
    /// The same pennygrid:// link the Android helper uses. base64url keeps the URL
    /// safe for OpenURLIntent and the app's URL handler.
    static func make(texts: [String], capturedAt: String, cloud: [String: Any]?) throws -> URL {
        let snapshot: [String: Any] = [
            "package": "ios.shortcut",
            "activity": "",
            "title": "",
            "captured_at": capturedAt,
            "texts": texts,
        ]
        var root: [String: Any] = ["kind": "ios.ocr", "snapshot": snapshot]
        if let cloud {
            root["cloud"] = cloud
        }
        let data = try JSONSerialization.data(withJSONObject: root)
        let encoded = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        guard let url = URL(string: "pennygrid://capture?payload=\(encoded)") else {
            throw CaptureFailure.badAnswer(String(localized: "error.linkFailed"))
        }
        return url
    }
}
