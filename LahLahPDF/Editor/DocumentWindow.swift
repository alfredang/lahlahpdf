import SwiftUI
import PDFKit

struct DocumentWindow: View {
    @ObservedObject var document: PDFFileDocument
    let fileURL: URL?
    @State private var editor: EditorModel
    @Environment(\.undoManager) private var undoManager
    @Environment(\.openWindow) private var openWindow

    init(document: PDFFileDocument, fileURL: URL?) {
        self.document = document
        self.fileURL = fileURL
        _editor = State(initialValue: EditorModel(pdf: document.pdf))
    }

    var body: some View {
        @Bindable var editor = editor
        NavigationSplitView {
            PageSidebar(editor: editor)
                .navigationSplitViewColumnWidth(min: 170, ideal: 200, max: 300)
        } detail: {
            Group {
                if editor.isLocked {
                    UnlockView(editor: editor)
                } else {
                    PDFCanvas(editor: editor)
                }
            }
            .background(Brand.stage)
            .overlay(alignment: .top) { hint }
            .safeAreaInset(edge: .bottom, spacing: 0) { statusBar }
        }
        .toolbar { toolbar }
        .toolbarBackground(Brand.panel, for: .windowToolbar)
        .searchable(text: $editor.searchText, placement: .toolbar, prompt: "Find in PDF")
        .onSubmit(of: .search) { editor.search() }
        .onChange(of: editor.searchText) { _, text in
            if text.isEmpty { editor.clearSearch() }
        }
        .sheet(item: $editor.textRequest) { request in
            TextAnnotationSheet(request: request) { text, size, color in
                editor.commitText(request, text: text, fontSize: size, color: color)
            }
            .brandWindow()
        }
        .sheet(isPresented: $editor.showSignatureLibrary) {
            SignatureLibraryView(mode: .pick { signature in editor.beginPlacing(signature) })
                .brandWindow()
        }
        .alert("LahLah PDF", isPresented: Binding(get: { editor.errorMessage != nil },
                                                 set: { if !$0 { editor.errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(editor.errorMessage ?? "")
        }
        .focusedSceneValue(\.editor, editor)
        .onAppear {
            editor.undoManager = undoManager
            editor.fileURL = fileURL
        }
        .onChange(of: undoManager) { _, manager in editor.undoManager = manager }
        .onChange(of: fileURL) { _, url in editor.fileURL = url }
    }

    // MARK: - Toolbar

    @ToolbarContentBuilder private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .principal) {
            Picker("Tool", selection: toolBinding) {
                Label("Select", systemImage: "cursorarrow").tag(EditorTool.select).help("Select text and annotations")
                Label("Highlight", systemImage: "highlighter").tag(EditorTool.highlight).help("Highlight text")
                Label("Underline", systemImage: "underline").tag(EditorTool.underline).help("Underline text")
                Label("Strikethrough", systemImage: "strikethrough").tag(EditorTool.strikeOut).help("Strike through text")
                Label("Text", systemImage: "character.textbox").tag(EditorTool.text).help("Add text")
                Label("Note", systemImage: "note.text").tag(EditorTool.note).help("Add a note")
                Label("Draw", systemImage: "scribble").tag(EditorTool.draw).help("Draw freehand")
                Label("Rectangle", systemImage: "rectangle").tag(EditorTool.rectangle).help("Draw a rectangle")
            }
            .pickerStyle(.segmented)
            .labelStyle(.iconOnly)
        }

        ToolbarItem(placement: .primaryAction) {
            Button { editor.showSignatureLibrary = true } label: {
                Label("Sign", systemImage: "signature")
                    .labelStyle(.titleAndIcon)
            }
            .help("Sign this document (⇧⌘G)")
        }

        ToolbarItemGroup(placement: .primaryAction) {
            Menu {
                Section("Colour") {
                    ForEach(Self.palette, id: \.name) { swatch in
                        Button {
                            editor.inkColor = swatch.color
                        } label: {
                            Label {
                                Text(swatch.name)
                            } icon: {
                                Image(nsImage: Self.swatchImage(swatch.color, selected: editor.inkColor == swatch.color))
                            }
                        }
                    }
                }
                Section("Line Width") {
                    ForEach([1.0, 2.0, 3.0, 5.0, 8.0], id: \.self) { width in
                        Toggle("\(Int(width)) pt", isOn: Binding(get: { editor.lineWidth == width },
                                                                 set: { if $0 { editor.lineWidth = width } }))
                    }
                }
            } label: {
                Label {
                    Text("Style")
                } icon: {
                    Image(nsImage: Self.swatchImage(editor.inkColor, selected: false))
                }
            }
            .help("Colour and line width for drawing, shapes and underlines")

            Button { editor.requestReplaceText() } label: {
                Label("Edit Text", systemImage: "text.cursor")
            }
            .disabled(!editor.hasTextSelection)
            .help("Replace the selected text")

            Button { editor.deleteSelected() } label: {
                Label("Delete", systemImage: "trash")
            }
            .disabled(editor.selectedAnnotation == nil)
            .help("Delete the selected annotation")

            Menu {
                Button("Zoom In") { editor.pdfView?.zoomIn(nil) }.keyboardShortcut("+")
                Button("Zoom Out") { editor.pdfView?.zoomOut(nil) }.keyboardShortcut("-")
                Button("Actual Size") { editor.pdfView?.autoScales = false; editor.pdfView?.scaleFactor = 1 }
                    .keyboardShortcut("0")
                Button("Zoom to Fit") { editor.pdfView?.autoScales = true }.keyboardShortcut("9")
                Divider()
                Button("Single Page") { setDisplayMode(.singlePage) }
                Button("Continuous Scroll") { setDisplayMode(.singlePageContinuous) }
                Button("Two Pages") { setDisplayMode(.twoUpContinuous) }
            } label: {
                Label("View", systemImage: "plus.magnifyingglass")
            }
            .help("Zoom and page layout")

            Button { openWindow(id: WindowID.combine) } label: {
                Label("Combine PDFs", systemImage: "doc.on.doc")
            }
            .help("Combine several PDFs into one (⇧⌘M)")

            Menu {
                Button("Export Flattened Copy…") { editor.exportFlattenedCopy() }
                Button("Print…") { editor.printDocument() }
            } label: {
                Label("Export", systemImage: "square.and.arrow.up")
            }
            .help("Export a flattened copy (signatures locked in) or print")
        }
    }

    private var toolBinding: Binding<EditorTool> {
        Binding(get: { editor.tool }, set: { editor.tool = $0 })
    }

    private static let palette: [(name: String, color: NSColor)] = [
        ("Ember", NSColor(srgbRed: 0.91, green: 0.455, blue: 0.231, alpha: 1)),
        ("Red", .systemRed), ("Blue", .systemBlue), ("Ink", NSColor(srgbRed: 0.11, green: 0.106, blue: 0.098, alpha: 1)),
        ("Green", .systemGreen), ("Purple", .systemPurple),
    ]

    /// A filled circle for menus (menu items render NSImages, not SwiftUI shapes).
    private static func swatchImage(_ color: NSColor, selected: Bool) -> NSImage {
        let image = NSImage(size: NSSize(width: 16, height: 16), flipped: false) { rect in
            color.setFill()
            NSBezierPath(ovalIn: rect.insetBy(dx: 2, dy: 2)).fill()
            if selected {
                NSColor.labelColor.setStroke()
                let ring = NSBezierPath(ovalIn: rect.insetBy(dx: 0.75, dy: 0.75))
                ring.lineWidth = 1.5
                ring.stroke()
            }
            return true
        }
        image.isTemplate = false
        return image
    }

    private func setDisplayMode(_ mode: PDFDisplayMode) {
        editor.pdfView?.displayMode = mode
        editor.pdfView?.autoScales = true
    }

    // MARK: - Hint and status bar

    @ViewBuilder private var hint: some View {
        if let text = editor.tool.hint {
            HStack(spacing: 10) {
                Circle().fill(Brand.ember).frame(width: 8, height: 8)
                Text(text).foregroundStyle(Brand.ink)
                Button("Done") { editor.cancelTool() }
                    .buttonStyle(.plain)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(Brand.emberInk)
            }
            .font(.callout)
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .brandCard(cornerRadius: 20)
            .shadow(color: .black.opacity(0.08), radius: 8, y: 2)
            .padding(.top, 12)
        }
    }

    private var statusBar: some View {
        HStack(spacing: 12) {
            Button { editor.goToPage(editor.currentPageIndex - 1) } label: { Image(systemName: "chevron.up") }
                .disabled(editor.currentPageIndex == 0)
            Button { editor.goToPage(editor.currentPageIndex + 1) } label: { Image(systemName: "chevron.down") }
                .disabled(editor.currentPageIndex >= editor.pageCount - 1)
            Text("Page \(min(editor.currentPageIndex + 1, max(editor.pageCount, 1))) of \(editor.pageCount)")
                .monospacedDigit()

            if !editor.searchResults.isEmpty {
                Divider().frame(height: 14)
                Text("\(editor.searchIndex + 1) of \(editor.searchResults.count) matches").monospacedDigit()
                Button { editor.nextResult(-1) } label: { Image(systemName: "chevron.left") }
                Button { editor.nextResult(1) } label: { Image(systemName: "chevron.right") }
            } else if !editor.searchText.isEmpty && editor.searchResults.isEmpty {
                Divider().frame(height: 14)
                Text("Press Return to search").foregroundStyle(Brand.muted)
            }

            Spacer()

            if let notice = editor.notice {
                Label(notice, systemImage: "checkmark.circle.fill")
                    .foregroundStyle(Brand.ink)
                    .task(id: notice) {
                        try? await Task.sleep(nanoseconds: 5_000_000_000)
                        if editor.notice == notice { editor.notice = nil }
                    }
            } else if editor.selectedAnnotation?.isSignatureInk == true {
                Text("Drag to move · corner dot to resize · when done, Export ▸ Export Flattened Copy to lock it")
                    .foregroundStyle(Brand.muted)
            } else if editor.selectedAnnotation != nil {
                Text("Drag to move · drag the corner dot to resize · Delete to remove")
                    .foregroundStyle(Brand.muted)
            } else if editor.hasSignature {
                Button {
                    editor.exportFlattenedCopy()
                } label: {
                    Label("Lock signatures: Export Flattened Copy…", systemImage: "lock.doc")
                }
                .foregroundStyle(Brand.emberInk)
            }
            Text("\(editor.scalePercent)%").monospacedDigit().foregroundStyle(Brand.muted)
        }
        .buttonStyle(.borderless)
        .font(.callout)
        .foregroundStyle(Brand.ink)
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .background(Brand.panel)
        .overlay(alignment: .top) { Rectangle().fill(Brand.hairline).frame(height: 1) }
    }
}

struct UnlockView: View {
    let editor: EditorModel
    @State private var password = ""
    @State private var failed = false

    var body: some View {
        VStack(spacing: 14) {
            LahLahMark(size: 56)
            Text("This PDF is password-protected").font(.title3.bold()).foregroundStyle(Brand.ink)
            SecureField("Password", text: $password)
                .textFieldStyle(.roundedBorder)
                .frame(width: 260)
                .onSubmit(unlock)
            if failed {
                Text("That password didn't work.").foregroundStyle(.red)
            }
            Button("Unlock", action: unlock)
                .buttonStyle(InkButtonStyle())
                .keyboardShortcut(.defaultAction)
        }
        .padding(36)
        .brandCard(cornerRadius: 16)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Brand.sand)
    }

    private func unlock() {
        if editor.pdf.unlock(withPassword: password) {
            editor.isLocked = false
            editor.pagesVersion += 1
        } else {
            failed = true
        }
    }
}
