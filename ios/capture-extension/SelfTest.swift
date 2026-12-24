import AppKit
import Foundation

/// A macOS harness for the code the App Intents extension runs. It proves the
/// on-device OCR and the pennygrid:// payload without needing Shortcuts.
@main
struct SelfTest {
    static func main() throws {
        let args = CommandLine.arguments
        if args.count >= 3 && args[1] == "ocr" {
            let data = try Data(contentsOf: URL(fileURLWithPath: args[2]))
            for line in try ScreenshotOCR.recognize(data) {
                print(line)
            }
            return
        }

        let png = try renderPaymentPage()
        let texts = try ScreenshotOCR.recognize(png)
        guard texts.contains(where: { $0.contains("支付成功") }),
              texts.contains(where: { $0.contains("12.34") }) else {
            FileHandle.standardError.write(Data("OCR did not find the payment page\n".utf8))
            exit(1)
        }

        let cloud: [String: Any] = [
            "kind": "expense",
            "amount": "12.34",
            "currency": "CNY",
            "merchant": "好味道餐厅",
            "occurred_on": "2026-12-13",
            "category": "餐饮",
            "description": "好味道餐厅",
            "confidence": 90,
        ]
        let url = try CaptureLink.make(
            texts: texts,
            capturedAt: "2026-12-13T12:34:56+08:00",
            cloud: cloud
        )
        let parsed = try BYOKCloud.jsonObject(in: """
        ```json
        {"kind":"expense","amount":"12.34","description":"好味道餐厅"}
        ```
        """)
        guard parsed["amount"] as? String == "12.34" else {
            FileHandle.standardError.write(Data("cloud JSON extraction failed\n".utf8))
            exit(1)
        }
        print(url.absoluteString)
        for line in texts {
            FileHandle.standardError.write(Data("OCR: \(line)\n".utf8))
        }
    }

    /// Draws the same fields a payment app's success page exposes.
    static func renderPaymentPage() throws -> Data {
        let size = NSSize(width: 900, height: 700)
        let image = NSImage(size: size)
        image.lockFocus()
        NSColor.white.setFill()
        NSRect(origin: .zero, size: size).fill()
        let lines = ["支付成功", "¥ 12.34", "收款方", "好味道餐厅", "付款方式 零钱"]
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 44),
            .foregroundColor: NSColor.black,
        ]
        for (index, line) in lines.enumerated() {
            (line as NSString).draw(
                at: NSPoint(x: 60, y: 600 - CGFloat(index) * 80),
                withAttributes: attributes
            )
        }
        image.unlockFocus()
        guard let tiff = image.tiffRepresentation,
              let bitmap = NSBitmapImageRep(data: tiff),
              let png = bitmap.representation(using: .png, properties: [:]) else {
            throw CaptureFailure.noImage
        }
        return png
    }
}
