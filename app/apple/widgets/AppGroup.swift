import Foundation

/// The folder the iOS app shares with its widgets. macOS needs none: the
/// widgets read the app's own storage there (see SnapshotStore.swift).
enum AppGroup {
    static let fileName = "widgets.json"

    /// SideStore and AltStore sign with their own team and rename the group;
    /// they leave the name they registered in the Info.plist.
    static var folder: URL? {
        let name = "group.com.mslxl.pennygrid"
        let renamed = (Bundle.main.object(forInfoDictionaryKey: "ALTAppGroups") as? [String])?
            .first { $0.hasPrefix(name) }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: renamed ?? name)
    }
}
