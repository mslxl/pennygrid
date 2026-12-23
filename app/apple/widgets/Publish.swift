import Foundation
import WidgetKit

/// Called by wealth-native after the app stores a widget value: hands iOS
/// widgets their copy of the sealed values, then asks the system to redraw.
/// Returns false when the copy could not be written.
@_cdecl("wealth_widgets_publish")
public func publishWidgets(_ bytes: UnsafePointer<UInt8>, _ count: Int) -> Bool {
    #if os(iOS)
    guard let folder = AppGroup.folder else { return false }
    let data = Data(bytes: bytes, count: count)
    do {
        try data.write(to: folder.appendingPathComponent(AppGroup.fileName), options: .atomic)
    } catch {
        return false
    }
    #endif
    // Tests and development hosts carry no widgets, and WidgetKit refuses
    // processes that are not an app.
    guard let plugins = Bundle.main.builtInPlugInsURL,
        FileManager.default.fileExists(atPath: plugins.appendingPathComponent("WealthWidgets.appex").path)
    else { return true }
    WidgetCenter.shared.reloadAllTimelines()
    return true
}
