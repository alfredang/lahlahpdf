import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// An open PDF: the editor model, its undo stack and saving back to the library file.
@MainActor
@Observable
final class EditorSession {
    let url: URL
    let editor: EditorModel?
    @ObservationIgnored let undo = UndoManager()
    @ObservationIgnored private var savedVersion = 0
    @ObservationIgnored private var pending: Task<Void, Never>?

    init(url: URL) {
        self.url = url
        // Read into memory: the file is replaced on every save while the PDF is open.
        if let data = try? Data(contentsOf: url), let pdf = PDFDocument(data: data) {
            let model = EditorModel(pdf: pdf)
            model.fileURL = url
            model.undoManager = undo
            editor = model
        } else {
            editor = nil
        }
    }

    func scheduleSave() {
        pending?.cancel()
        pending = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            if !Task.isCancelled { self?.save() }
        }
    }

    func save() {
        pending?.cancel()
        guard let editor, !editor.isLocked, editor.pagesVersion != savedVersion else { return }
        // Never replace the file with something that can't be opened again.
        guard let data = editor.pdf.dataRepresentation(), PDFDocument(data: data)?.pageCount == editor.pdf.pageCount else {
            editor.errorMessage = "Your changes couldn't be saved."
            return
        }
        do {
            try data.write(to: url, options: .atomic)
            savedVersion = editor.pagesVersion
        } catch {
            editor.errorMessage = "Your changes couldn't be saved: \(error.localizedDescription)"
        }
    }
}

struct SharedFile: Identifiable {
    let url: URL
    var id: URL { url }
}

struct EditorScreen: View {
    @State private var session: EditorSession

    init(url: URL) { _session = State(initialValue: EditorSession(url: url)) }

    var body: some View {
        if let editor = session.editor {
            EditorContent(session: session, editor: editor)
        } else {
            ContentUnavailableView("This PDF couldn't be opened", systemImage: "exclamationmark.triangle")
        }
    }
}

private struct EditorContent: View {
    let session: EditorSession
    @Bindable var editor: EditorModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var showPages = false
    @State private var searching = false
    @State private var sharing: SharedFile?

    var body: some View {
        Group {
            if editor.isLocked { UnlockScreen(editor: editor) } else { PDFCanvas(editor: editor).ignoresSafeArea(edges: .horizontal) }
        }
        .background(Brand.stage)
        .overlay(alignment: .top) { banner }
        .safeAreaInset(edge: .bottom, spacing: 0) { if !editor.isLocked { bottomBar } }
        .navigationTitle(session.url.deletingPathExtension().lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Brand.panel, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbar { if !editor.isLocked { toolbar } }
        .sheet(item: $editor.textRequest) { request in
            TextSheet(request: request) { text, size, color in
                editor.commitText(request, text: text, fontSize: size, color: color)
            }
        }
        .sheet(isPresented: $editor.showSignatureLibrary) {
            NavigationStack { SignaturesScreen(onPick: { editor.beginPlacing($0) }) }
        }
        .sheet(isPresented: $showPages) { PagesScreen(editor: editor) }
        .sheet(item: $sharing) { ActivityView(items: [$0.url]).presentationDetents([.medium, .large]) }
        .alert("LahLah PDF", isPresented: Binding(get: { editor.errorMessage != nil }, set: { if !$0 { editor.errorMessage = nil } })) {
            Button("OK") {}
        } message: { Text(editor.errorMessage ?? "") }
        .onChange(of: editor.pagesVersion) { session.scheduleSave() }
        .onChange(of: scenePhase) { _, phase in if phase != .active { session.save() } }
        .onDisappear { session.save() }
    }

    // MARK: - Top bar

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItemGroup(placement: .primaryAction) {
            Button("Undo", systemImage: "arrow.uturn.backward") {
                editor.selectedAnnotation = nil
                session.undo.undo()
            }
            .disabled(!canUndo)
            Menu {
                Button("Redo", systemImage: "arrow.uturn.forward") { session.undo.redo() }.disabled(!canRedo)
                Button("Pages", systemImage: "square.grid.2x2") { showPages = true }
                Button("Find", systemImage: "magnifyingglass") { searching = true }
                Divider()
                Button("Share PDF", systemImage: "square.and.arrow.up") {
                    session.save()
                    sharing = SharedFile(url: session.url)
                }
                Button("Share Flattened Copy", systemImage: "lock.doc", action: shareFlattened)
                Button("Print", systemImage: "printer", action: printPDF)
            } label: {
                Label("More", systemImage: "ellipsis.circle")
            }
        }
    }

    private var canUndo: Bool { _ = editor.pagesVersion; return session.undo.canUndo }
    private var canRedo: Bool { _ = editor.pagesVersion; return session.undo.canRedo }

    private func shareFlattened() {
        editor.selectedAnnotation = nil
        guard let data = PDFFlattener.flattenedData(of: editor.pdf) else {
            editor.errorMessage = "The flattened copy couldn't be created."
            return
        }
        let name = PDFFlattener.defaultFileName(for: session.url.deletingPathExtension().lastPathComponent)
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try data.write(to: url, options: .atomic)
            sharing = SharedFile(url: url)
        } catch { editor.errorMessage = error.localizedDescription }
    }

    private func printPDF() {
        // Print what is on screen, annotations included.
        guard let data = PDFFlattener.flattenedData(of: editor.pdf) else { return }
        let controller = UIPrintInteractionController.shared
        controller.printingItem = data
        controller.present(animated: true)
    }

    // MARK: - Hint, find and tools

    @ViewBuilder private var banner: some View {
        if searching {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(Brand.muted)
                TextField("Find in PDF", text: $editor.searchText)
                    .submitLabel(.search).autocorrectionDisabled()
                    .onSubmit { editor.search() }
                if !editor.searchResults.isEmpty {
                    Text("\(editor.searchIndex + 1)/\(editor.searchResults.count)").font(.callout.monospacedDigit()).foregroundStyle(Brand.muted)
                    Button("Previous", systemImage: "chevron.up") { editor.nextResult(-1) }
                    Button("Next", systemImage: "chevron.down") { editor.nextResult(1) }
                }
                Button("Close", systemImage: "xmark.circle.fill") {
                    searching = false
                    editor.searchText = ""
                    editor.clearSearch()
                    editor.pdfView?.clearSelection()
                }
            }
            .labelStyle(.iconOnly)
            .padding(.horizontal, 14).padding(.vertical, 10)
            .brandCard(cornerRadius: 14)
            .padding(12)
        } else if let hint = editor.tool.hint {
            HStack(spacing: 10) {
                Circle().fill(Brand.ember).frame(width: 8, height: 8)
                Text(hint).foregroundStyle(Brand.ink)
                Button("Done") { editor.cancelTool() }.fontWeight(.semibold)
            }
            .font(.callout)
            .padding(.horizontal, 14).padding(.vertical, 9)
            .brandCard(cornerRadius: 20)
            .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
            .padding(12)
        }
    }

    private var bottomBar: some View {
        VStack(spacing: 0) {
            Rectangle().fill(Brand.hairline).frame(height: 1)
            if editor.selectedAnnotation != nil {
                selectionBar
            } else if editor.hasTextSelection, editor.tool == .select {
                textBar
            } else {
                toolBar
            }
        }
        .background(Brand.panel)
    }

    private var selectionBar: some View {
        HStack(spacing: 28) {
            if let ann = editor.selectedAnnotation, ["FreeText", "Text"].contains(ann.subtypeName) {
                BarButton(title: "Edit", icon: "pencil") { editor.requestEdit(ann) }
            }
            BarButton(title: "Delete", icon: "trash") { editor.deleteSelected() }
            Spacer()
            Text("Drag to move").font(.caption).foregroundStyle(Brand.muted)
            Button("Done") { editor.selectedAnnotation = nil }.fontWeight(.semibold)
        }
        .padding(.horizontal, 20).frame(height: 58)
    }

    private var textBar: some View {
        HStack {
            BarButton(title: "Highlight", icon: "highlighter") { editor.applyMarkup(.highlight) }
            Spacer()
            BarButton(title: "Underline", icon: "underline") { editor.applyMarkup(.underline) }
            Spacer()
            BarButton(title: "Strike", icon: "strikethrough") { editor.applyMarkup(.strikeOut) }
            Spacer()
            BarButton(title: "Edit Text", icon: "text.cursor") { editor.requestReplaceText() }
        }
        .padding(.horizontal, 20).frame(height: 58)
    }

    private var toolBar: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 4) {
                    tool("Highlight", "highlighter", .highlight)
                    tool("Text", "character.textbox", .text)
                    tool("Draw", "scribble", .draw)
                    tool("Underline", "underline", .underline)
                    tool("Strike", "strikethrough", .strikeOut)
                    tool("Note", "note.text", .note)
                    tool("Box", "rectangle", .rectangle)
                    styleMenu
                }
                .padding(.horizontal, 10)
            }
            Button { editor.showSignatureLibrary = true } label: { Label("Sign", systemImage: "signature") }
                .buttonStyle(InkButtonStyle())
                .padding(.trailing, 14).padding(.leading, 6)
        }
        .frame(height: 58)
    }

    private func tool(_ title: String, _ icon: String, _ tool: EditorTool) -> some View {
        BarButton(title: title, icon: icon, active: editor.tool == tool) {
            editor.tool = editor.tool == tool ? .select : tool
        }
    }

    private var styleMenu: some View {
        Menu {
            Section("Colour") {
                ForEach(Self.palette, id: \.name) { swatch in
                    Button { editor.inkColor = swatch.color } label: {
                        Label(swatch.name, systemImage: editor.inkColor == swatch.color ? "checkmark.circle.fill" : "circle.fill")
                    }
                }
            }
            Section("Line width") {
                ForEach([1.0, 2.0, 3.0, 5.0, 8.0], id: \.self) { width in
                    Button { editor.lineWidth = width } label: {
                        if editor.lineWidth == width { Label("\(Int(width)) pt", systemImage: "checkmark") } else { Text("\(Int(width)) pt") }
                    }
                }
            }
        } label: {
            VStack(spacing: 3) {
                Circle().fill(Color(uiColor: editor.inkColor)).frame(width: 20, height: 20)
                Text("Style").font(.caption2)
            }
            .frame(width: 58, height: 48).foregroundStyle(Brand.ink)
        }
    }

    private static let palette: [(name: String, color: UIColor)] = [
        ("Ember", UIColor(srgbRed: 0.91, green: 0.455, blue: 0.231, alpha: 1)), ("Red", .systemRed), ("Blue", .systemBlue),
        ("Ink", UIColor(srgbRed: 0.11, green: 0.106, blue: 0.098, alpha: 1)), ("Green", .systemGreen), ("Purple", .systemPurple),
    ]
}

private struct BarButton: View {
    let title: String
    let icon: String
    var active = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 3) {
                Image(systemName: icon).font(.system(size: 18, weight: .medium)).frame(height: 20)
                Text(title).font(.caption2).lineLimit(1)
            }
            .frame(minWidth: 58, minHeight: 48)
            .foregroundStyle(active ? Brand.emberInk : Brand.ink)
            .background(active ? Brand.emberSoft : .clear, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            // Plain buttons only take taps on drawn pixels; count the gaps and padding too.
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

struct ActivityView: UIViewControllerRepresentable {
    let items: [Any]
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private struct UnlockScreen: View {
    let editor: EditorModel
    @State private var password = ""
    @State private var failed = false

    var body: some View {
        VStack(spacing: 14) {
            LahLahMark(size: 56)
            Text("This PDF is password-protected").font(.headline).foregroundStyle(Brand.ink)
            SecureField("Password", text: $password).textFieldStyle(.roundedBorder).onSubmit(unlock)
            if failed { Text("That password didn't work.").foregroundStyle(.red) }
            Button("Unlock", action: unlock).buttonStyle(InkButtonStyle())
        }
        .padding(28).frame(maxWidth: 360).brandCard(cornerRadius: 16).padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(Brand.sand)
    }

    private func unlock() {
        if editor.pdf.unlock(withPassword: password) { editor.isLocked = false } else { failed = true }
    }
}

struct TextSheet: View {
    let request: TextRequest
    let onCommit: (String, CGFloat, UIColor) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @State private var size: CGFloat
    @State private var color: Color
    @FocusState private var focused: Bool

    init(request: TextRequest, onCommit: @escaping (String, CGFloat, UIColor) -> Void) {
        self.request = request
        self.onCommit = onCommit
        _text = State(initialValue: request.text)
        _size = State(initialValue: request.fontSize)
        _color = State(initialValue: Color(uiColor: request.color))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(request.isNote ? "Note" : "Text", text: $text, axis: .vertical).lineLimit(4...10).focused($focused)
                } footer: {
                    if request.isReplace {
                        Text("The selected words are covered with white and your text is placed on top. This works best on a plain white background.")
                    }
                }
                if !request.isNote {
                    Stepper("Size \(Int(size)) pt", value: $size, in: 6...96)
                    ColorPicker("Colour", selection: $color, supportsOpacity: false)
                }
            }
            .navigationTitle(request.title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("OK") {
                        onCommit(text, size, UIColor(color))
                        dismiss()
                    }
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .onAppear { focused = true }
        }
        .presentationDetents([.medium, .large])
    }
}

/// Page thumbnails: jump, reorder, rotate, delete, insert.
struct PagesScreen: View {
    let editor: EditorModel
    @Environment(\.dismiss) private var dismiss
    @State private var importing = false
    @State private var insertAfter = 0

    var body: some View {
        NavigationStack {
            List {
                ForEach(0..<editor.pageCount, id: \.self) { index in
                    HStack(spacing: 16) {
                        PageThumb(page: editor.pdf.page(at: index), version: editor.pagesVersion)
                        Text("Page \(index + 1)").foregroundStyle(Brand.ink)
                        Spacer()
                        Menu {
                            Button("Rotate Left", systemImage: "rotate.left") { editor.rotatePage(at: index, by: -90) }
                            Button("Rotate Right", systemImage: "rotate.right") { editor.rotatePage(at: index, by: 90) }
                            Button("Insert Blank Page After", systemImage: "doc.badge.plus") { editor.insertBlankPage(after: index) }
                            Button("Insert PDF After", systemImage: "doc.on.doc") { insertAfter = index; importing = true }
                            Button("Delete Page", systemImage: "trash", role: .destructive) { editor.removePage(at: index) }
                                .disabled(editor.pageCount <= 1)
                        } label: {
                            Label("Page \(index + 1) options", systemImage: "ellipsis.circle").labelStyle(.iconOnly).font(.title3)
                        }
                        .buttonStyle(.borderless)
                    }
                    .contentShape(Rectangle())
                    .onTapGesture {
                        editor.goToPage(index)
                        dismiss()
                    }
                }
                .onMove { editor.movePages($0, to: $1) }
            }
            .environment(\.editMode, .constant(.active))
            .scrollContentBackground(.hidden)
            .background(Brand.sand)
            .navigationTitle("Pages")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { result in
                guard case .success(let urls) = result else { return }
                let scoped = urls.filter { $0.startAccessingSecurityScopedResource() }
                editor.insertPages(from: urls, after: insertAfter)
                scoped.forEach { $0.stopAccessingSecurityScopedResource() }
            }
        }
    }
}

private struct PageThumb: View {
    let page: PDFPage?
    let version: Int
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            Color.white
            if let image { Image(uiImage: image).resizable().scaledToFit() }
        }
        .frame(width: 72, height: 96)
        .overlay(Rectangle().strokeBorder(Brand.hairline))
        .task(id: "\(version)-\(page.map { ObjectIdentifier($0).hashValue } ?? 0)") {
            image = page?.thumbnail(of: CGSize(width: 216, height: 288), for: .cropBox)
        }
    }
}
