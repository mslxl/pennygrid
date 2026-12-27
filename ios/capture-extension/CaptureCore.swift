import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

enum CaptureFailure: LocalizedError {
    case noImage
    case noText
    case linkFailed

    var errorDescription: String? {
        switch self {
        case .noImage: return String(localized: "error.noImage")
        case .noText: return String(localized: "error.noText")
        case .linkFailed: return String(localized: "error.linkFailed")
        }
    }
}

enum ScreenshotOCR {
    /// Vision runs entirely on this device.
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

/// Screenshots for an AI that sees them. The app says in the folder the two
/// share whether it wants pictures, and the extension leaves them there: a link
/// is too short for one. ext/wealth-native/src/app_group.rs is the other side.
enum SharedPictures {
    private static let readable = [UTType.png, .jpeg, .gif, .webP].map(\.identifier)

    /// The folder for pictures, or nil when the text is to be read here.
    static var folder: URL? {
        guard let group = AppGroup.folder,
              FileManager.default.fileExists(atPath: group.appendingPathComponent("capture-pictures").path)
        else { return nil }
        return group.appendingPathComponent("captures", isDirectory: true)
    }

    /// Leaves the screenshot in `folder` and returns the name the app takes it by.
    static func leave(_ data: Data, in folder: URL) throws -> String {
        let files = FileManager.default
        try files.createDirectory(at: folder, withIntermediateDirectories: true)
        // The app takes a picture as it opens; one from before was never asked for.
        for old in try files.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey]) {
            let written = try? old.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
            if let written, written < Date(timeIntervalSinceNow: -86_400) { try? files.removeItem(at: old) }
        }
        let name = UUID().uuidString
        try converted(data).write(to: folder.appendingPathComponent(name), options: .atomic)
        return name
    }

    /// The bytes as they are when AI services read their format, else as PNG.
    static func converted(_ data: Data) throws -> Data {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let type = CGImageSourceGetType(source) as String? else {
            throw CaptureFailure.noImage
        }
        if readable.contains(type) { return data }
        let output = NSMutableData()
        guard let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              let target = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else {
            throw CaptureFailure.noImage
        }
        CGImageDestinationAddImage(target, image, nil)
        guard CGImageDestinationFinalize(target) else { throw CaptureFailure.noImage }
        return output as Data
    }
}

enum CaptureLink {
    /// The same pennygrid:// link the Android helper uses. base64url keeps the URL
    /// safe for OpenURLIntent and the app's URL handler.
    static func make(texts: [String], capturedAt: String) throws -> URL {
        let snapshot: [String: Any] = [
            "package": "ios.shortcut",
            "activity": "",
            "title": "",
            "captured_at": capturedAt,
            "texts": texts,
        ]
        let data = try JSONSerialization.data(withJSONObject: snapshot)
        let encoded = data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        return try url([URLQueryItem(name: "payload", value: encoded)])
    }

    /// Names a picture left in `SharedPictures`.
    static func make(picture: String, capturedAt: String) throws -> URL {
        try url([URLQueryItem(name: "image", value: picture), URLQueryItem(name: "at", value: capturedAt)])
    }

    private static func url(_ items: [URLQueryItem]) throws -> URL {
        var link = URLComponents()
        link.scheme = "pennygrid"
        link.host = "capture"
        link.queryItems = items
        // A `+`, as in a time zone, reads as a space in a query.
        link.percentEncodedQuery = link.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = link.url else { throw CaptureFailure.linkFailed }
        return url
    }
}
