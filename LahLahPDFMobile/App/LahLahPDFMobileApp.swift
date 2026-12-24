import SwiftUI

@main
struct LahLahPDFMobileApp: App {
    @State private var library: LibraryStore

    init() {
        #if DEBUG
        // UI tests start from a fresh install.
        if CommandLine.arguments.contains("-uiTestReset") {
            let files = FileManager.default
            for folder in [FileManager.SearchPathDirectory.documentDirectory, .applicationSupportDirectory] {
                let root = files.urls(for: folder, in: .userDomainMask)[0]
                for item in (try? files.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)) ?? [] {
                    try? files.removeItem(at: item)
                }
            }
            UserDefaults.standard.removeObject(forKey: "addedSample")
        }
        #endif
        _library = State(initialValue: LibraryStore())
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(library)
                .preferredColorScheme(.light)
                .tint(Brand.emberInk)
        }
    }
}

struct RootView: View {
    @Environment(LibraryStore.self) private var library
    @State private var tab = 0

    var body: some View {
        TabView(selection: $tab) {
            LibraryView()
                .tabItem { Label("Documents", systemImage: "doc.richtext") }.tag(0)
            NavigationStack { SignaturesScreen(onPick: nil) }
                .tabItem { Label("Signatures", systemImage: "signature") }.tag(1)
            NavigationStack { FeedbackView() }
                .tabItem { Label("Feedback", systemImage: "bubble.left.and.text.bubble.right") }.tag(2)
            NavigationStack { AboutView() }
                .tabItem { Label("About", systemImage: "info.circle") }.tag(3)
        }
        .onOpenURL { url in
            tab = 0
            library.importAndOpen(url)
        }
    }
}
