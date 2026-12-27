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

/// Writes the path of the folder the iOS app shares with its extensions into
/// `buffer` and returns its length: 0 where there is none.
@_cdecl("wealth_app_group_folder")
public func appGroupFolder(_ buffer: UnsafeMutablePointer<UInt8>, _ capacity: Int) -> Int {
    #if os(iOS)
    guard let path = AppGroup.folder?.path, path.utf8.count <= capacity else { return 0 }
    for (index, byte) in path.utf8.enumerated() { buffer[index] = byte }
    return path.utf8.count
    #else
    return 0
    #endif
}
