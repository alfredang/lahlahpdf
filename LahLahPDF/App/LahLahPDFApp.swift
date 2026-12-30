import SwiftUI

@main
struct LahLahPDFApp: App {
    init() { AppUpdates.shared.start() }

    var body: some Scene {
        DocumentGroup(newDocument: { PDFFileDocument() }) { file in
            DocumentWindow(document: file.document, fileURL: file.fileURL)
                .frame(minWidth: 900, minHeight: 600)
                .brandWindow()
        }
        .defaultSize(width: 1280, height: 860)
        .commands { AppCommands() }

        Window("Combine PDFs", id: WindowID.combine) {
            CombineView().brandWindow()
        }
        .defaultSize(width: 600, height: 520)

        Window("Signatures", id: WindowID.signatures) {
            SignatureLibraryView(mode: .manage).brandWindow()
        }
        .defaultSize(width: 640, height: 480)
    }
}

enum WindowID {
    static let combine = "combine"
    static let signatures = "signatures"
}

/// The editor of the frontmost document window, for menu commands.
struct FocusedEditorKey: FocusedValueKey {
    typealias Value = EditorModel
}

extension FocusedValues {
    var editor: EditorModel? {
        get { self[FocusedEditorKey.self] }
        set { self[FocusedEditorKey.self] = newValue }
    }
}

struct AppCommands: Commands {
    @FocusedValue(\.editor) private var editor

    var body: some Commands {
        CommandGroup(after: .appInfo) { UpdateCommands() }
        CommandGroup(after: .newItem) {
            OpenWindowButton(title: "Combine PDFs…", windowID: WindowID.combine)
                .keyboardShortcut("m", modifiers: [.command, .shift])
        }
        CommandGroup(after: .saveItem) {
            Button("Export Flattened Copy…") { editor?.exportFlattenedCopy() }
                .keyboardShortcut("e", modifiers: [.command, .shift])
                .disabled(editor == nil)
        }
        CommandGroup(replacing: .printItem) {
            Button("Print…") { editor?.printDocument() }
                .keyboardShortcut("p", modifiers: [.command])
                .disabled(editor == nil)
        }
        CommandMenu("Sign") {
            Button("Sign Document…") { editor?.showSignatureLibrary = true }
                .keyboardShortcut("g", modifiers: [.command, .shift])
                .disabled(editor == nil)
            OpenWindowButton(title: "Manage Signatures…", windowID: WindowID.signatures)
            Divider()
            Button("Export Flattened Copy…") { editor?.exportFlattenedCopy() }
                .disabled(editor == nil)
        }
    }
}

/// `openWindow` is only available from a View's environment, so menu items wrap it.
struct OpenWindowButton: View {
    let title: String
    let windowID: String
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        Button(title) { openWindow(id: windowID) }
    }
}
