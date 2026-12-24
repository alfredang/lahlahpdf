import SwiftUI
import PDFKit
import UniformTypeIdentifiers

enum EditorTool: Hashable {
    case select, highlight, underline, strikeOut, text, note, draw, rectangle
    case placeSignature(Signature)

    var isMarkup: Bool { self == .highlight || self == .underline || self == .strikeOut }

    var usesCrosshair: Bool {
        switch self {
        case .text, .note, .draw, .rectangle, .placeSignature: return true
        default: return false
        }
    }

    var hint: String? {
        switch self {
        case .select: return nil
        case .highlight: return Self.markupHint("highlight it")
        case .underline: return Self.markupHint("underline it")
        case .strikeOut: return Self.markupHint("strike it through")
        case .text: return "\(Self.press) on the page to add text"
        case .note: return "\(Self.press) on the page to add a note"
        case .draw: return "Drag to draw"
        case .rectangle: return "Drag to draw a rectangle"
        case .placeSignature: return Self.placeHint
        }
    }
}

extension EditorTool {
    #if os(macOS)
    static let press = "Click"
    static let placeHint = "Click where your signature should go · Esc to cancel"
    static func markupHint(_ action: String) -> String { "Select text to \(action)" }
    #else
    static let press = "Tap"
    static let placeHint = "Tap where your signature should go"
    static func markupHint(_ action: String) -> String { "Drag across text to \(action)" }
    #endif
}

struct TextRequest: Identifiable {
    enum Kind {
        case addText(PDFPage, CGPoint)
        case addNote(PDFPage, CGPoint)
        case edit(PDFAnnotation)
        case replace(PDFSelection)
    }
    let id = UUID()
    var kind: Kind
    var title: String
    var text: String
    var fontSize: CGFloat
    var color: NSColor

    var isNote: Bool {
        switch kind {
        case .addNote: return true
        case .edit(let ann): return ann.subtypeName == "Text"
        default: return false
        }
    }
    var isReplace: Bool {
        if case .replace = kind { return true }
        return false
    }
}

/// All editing state and operations for one document window. Every change to the PDF
/// goes through here and registers an undo action, which is also what marks the
/// document as edited so Save works.
@MainActor
@Observable
final class EditorModel {
    let pdf: PDFDocument
    @ObservationIgnored weak var pdfView: EditorPDFView?
    @ObservationIgnored var undoManager: UndoManager?

    var tool: EditorTool = .select {
        didSet { pdfView?.toolDidChange() }
    }
    var selectedAnnotation: PDFAnnotation? {
        didSet { pdfView?.updateSelectionOverlay() }
    }
    var inkColor: NSColor = .systemRed
    var lineWidth: CGFloat = 2
    var textColor: NSColor = .black
    var fontSize: CGFloat = 14
    var signatureColor: NSColor = SignatureInk.defaultColor

    /// Bumped on every change so thumbnails and page counts refresh.
    var pagesVersion = 0
    var currentPageIndex = 0
    var hasTextSelection = false
    var isLocked: Bool
    var scalePercent = 100

    var textRequest: TextRequest?
    var showSignatureLibrary = false
    var errorMessage: String?

    var searchText = ""
    var searchResults: [PDFSelection] = []
    var searchIndex = 0

    /// Shown in the status bar after an export.
    var notice: String?
    @ObservationIgnored var fileURL: URL?

    init(pdf: PDFDocument) {
        self.pdf = pdf
        self.isLocked = pdf.isLocked
    }

    // MARK: - Export and print

    var hasSignature: Bool {
        _ = pagesVersion
        for i in 0..<pdf.pageCount {
            if pdf.page(at: i)?.annotations.contains(where: { $0.isSignatureInk }) == true { return true }
        }
        return false
    }

    #if os(macOS)
    /// Saves a copy with every annotation burned into the page, so signatures can't be
    /// moved or removed. The open document stays editable.
    func exportFlattenedCopy() {
        guard !isLocked else { errorMessage = "Unlock the PDF first."; return }
        selectedAnnotation = nil
        guard let data = PDFFlattener.flattenedData(of: pdf) else {
            errorMessage = "The flattened copy couldn't be created."
            return
        }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = PDFFlattener.defaultFileName(for: fileURL?.deletingPathExtension().lastPathComponent)
        panel.message = "Signatures and annotations become part of the page and can't be moved or removed."
        if let dir = fileURL?.deletingLastPathComponent() { panel.directoryURL = dir }
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do {
            try data.write(to: url, options: .atomic)
            notice = "Saved flattened copy “\(url.lastPathComponent)”"
            NSWorkspace.shared.activateFileViewerSelecting([url])
        } catch {
            errorMessage = "The flattened copy couldn't be saved: \(error.localizedDescription)"
        }
    }

    func printDocument() {
        pdfView?.print(with: NSPrintInfo.shared, autoRotate: true)
    }
    #endif

    var pageCount: Int {
        _ = pagesVersion
        return pdf.pageCount
    }

    private func changed(_ page: PDFPage? = nil) {
        if let page { pdfView?.annotationsChanged(on: page) }
        pagesVersion += 1
    }

    // MARK: - Annotations

    func add(_ ann: PDFAnnotation, to page: PDFPage, actionName: String) {
        page.addAnnotation(ann)
        changed(page)
        undoManager?.registerUndo(withTarget: self) { $0.remove(ann, actionName: actionName) }
        undoManager?.setActionName(actionName)
    }

    func remove(_ ann: PDFAnnotation, actionName: String) {
        guard let page = ann.page else { return }
        if selectedAnnotation === ann { selectedAnnotation = nil }
        page.removeAnnotation(ann)
        changed(page)
        undoManager?.registerUndo(withTarget: self) { $0.add(ann, to: page, actionName: actionName) }
        undoManager?.setActionName(actionName)
    }

    func deleteSelected() {
        if let ann = selectedAnnotation { remove(ann, actionName: "Delete") }
    }

    /// Moves/resizes an annotation without undo (used live while dragging).
    func applyGeometry(_ ann: PDFAnnotation, bounds: CGRect, paths: [NSBezierPath]?) {
        if let paths {
            for p in ann.paths ?? [] { ann.remove(p) }
            for p in paths { ann.add(p.copy() as! NSBezierPath) }
        }
        ann.bounds = bounds
        if let page = ann.page { pdfView?.annotationsChanged(on: page) }
        pdfView?.updateSelectionOverlay()
    }

    /// Registers undo for a move/resize that has already been applied.
    func registerGeometryUndo(_ ann: PDFAnnotation, oldBounds: CGRect, oldPaths: [NSBezierPath]?, actionName: String) {
        pagesVersion += 1
        undoManager?.registerUndo(withTarget: self) { model in
            let currentBounds = ann.bounds
            let currentPaths = oldPaths == nil ? nil : ann.paths?.map { $0.copy() as! NSBezierPath }
            model.applyGeometry(ann, bounds: oldBounds, paths: oldPaths)
            model.registerGeometryUndo(ann, oldBounds: currentBounds, oldPaths: currentPaths, actionName: actionName)
        }
        undoManager?.setActionName(actionName)
    }

    private func setFreeText(_ ann: PDFAnnotation, contents: String?, font: NSFont?, color: NSColor?, bounds: CGRect) {
        let old = (ann.contents, ann.font, ann.fontColor, ann.bounds)
        ann.contents = contents
        if let font { ann.font = font }
        if let color { ann.fontColor = color }
        ann.bounds = bounds
        changed(ann.page)
        pdfView?.updateSelectionOverlay()
        undoManager?.registerUndo(withTarget: self) {
            $0.setFreeText(ann, contents: old.0, font: old.1, color: old.2, bounds: old.3)
        }
        undoManager?.setActionName("Edit Text")
    }

    private func setNote(_ ann: PDFAnnotation, contents: String?) {
        let old = ann.contents
        ann.contents = contents
        changed(ann.page)
        undoManager?.registerUndo(withTarget: self) { $0.setNote(ann, contents: old) }
        undoManager?.setActionName("Edit Note")
    }

    func applyMarkup(_ tool: EditorTool) {
        let subtype: PDFAnnotationSubtype
        switch tool {
        case .highlight: subtype = .highlight
        case .underline: subtype = .underline
        case .strikeOut: subtype = .strikeOut
        default: return
        }
        guard let selection = pdfView?.currentSelection,
              let text = selection.string, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }

        let name = subtype == .highlight ? "Highlight" : subtype == .underline ? "Underline" : "Strikethrough"
        undoManager?.beginUndoGrouping()
        for line in selection.selectionsByLine() {
            for page in line.pages {
                let b = line.bounds(for: page)
                guard b.width > 0.5, b.height > 0.5 else { continue }
                let ann = PDFAnnotation(bounds: b, forType: subtype, withProperties: nil)
                ann.quadrilateralPoints = [
                    Self.quadPoint(0, b.height), Self.quadPoint(b.width, b.height),
                    Self.quadPoint(0, 0), Self.quadPoint(b.width, 0),
                ]
                ann.color = subtype == .highlight
                    ? NSColor(srgbRed: 1, green: 0.86, blue: 0.1, alpha: 0.55)
                    : inkColor
                add(ann, to: page, actionName: name)
            }
        }
        undoManager?.endUndoGrouping()
        pdfView?.clearSelection()
    }

    private static func quadPoint(_ x: CGFloat, _ y: CGFloat) -> NSValue {
        #if os(macOS)
        NSValue(point: CGPoint(x: x, y: y))
        #else
        NSValue(cgPoint: CGPoint(x: x, y: y))
        #endif
    }

    // MARK: - Text, notes and text replacement

    func requestAddText(at point: CGPoint, on page: PDFPage) {
        textRequest = TextRequest(kind: .addText(page, point), title: "Add Text", text: "",
                                  fontSize: fontSize, color: textColor)
    }

    func requestAddNote(at point: CGPoint, on page: PDFPage) {
        textRequest = TextRequest(kind: .addNote(page, point), title: "Add Note", text: "",
                                  fontSize: fontSize, color: textColor)
    }

    func requestEdit(_ ann: PDFAnnotation) {
        switch ann.subtypeName {
        case "FreeText":
            textRequest = TextRequest(kind: .edit(ann), title: "Edit Text", text: ann.contents ?? "",
                                      fontSize: ann.font?.pointSize ?? fontSize, color: ann.fontColor ?? textColor)
        case "Text":
            textRequest = TextRequest(kind: .edit(ann), title: "Edit Note", text: ann.contents ?? "",
                                      fontSize: fontSize, color: textColor)
        default:
            break
        }
    }

    /// "Edit Text" on existing PDF text: covers the selected words with white and types
    /// the replacement on top (PDFs don't store text as editable paragraphs).
    func requestReplaceText() {
        guard let selection = pdfView?.currentSelection,
              let text = selection.string, !text.isEmpty,
              let page = selection.pages.first else { return }
        let lineHeight = selection.selectionsByLine().first?.bounds(for: page).height ?? 14
        textRequest = TextRequest(kind: .replace(selection), title: "Edit Text", text: text,
                                  fontSize: max(6, (lineHeight * 0.8).rounded()), color: .black)
    }

    func commitText(_ request: TextRequest, text: String, fontSize: CGFloat, color: NSColor) {
        let font = InkFactory.font(size: fontSize)
        switch request.kind {
        case .addText(let page, let point):
            self.fontSize = fontSize
            textColor = color
            let ann = InkFactory.freeText(text, font: font, color: color, topLeft: point, rotation: page.rotation)
            add(ann, to: page, actionName: "Add Text")
            tool = .select
            selectedAnnotation = ann

        case .addNote(let page, let point):
            let ann = PDFAnnotation(bounds: CGRect(x: point.x - 10, y: point.y - 10, width: 20, height: 20),
                                    forType: .text, withProperties: nil)
            ann.contents = text
            ann.color = .systemYellow
            ann.iconType = .note
            add(ann, to: page, actionName: "Add Note")
            tool = .select
            selectedAnnotation = ann

        case .edit(let ann):
            if ann.subtypeName == "FreeText" {
                let rotation = ann.page?.rotation ?? 0
                let anchor = InkFactory.screenTopLeft(of: ann.bounds, rotation: rotation)
                let bounds = InkFactory.textBounds(size: InkFactory.textSize(text, font: font),
                                                   anchor: anchor, rotation: rotation)
                setFreeText(ann, contents: text, font: font, color: color, bounds: bounds)
            } else {
                setNote(ann, contents: text)
            }

        case .replace(let selection):
            undoManager?.beginUndoGrouping()
            var first: (PDFPage, CGRect)?
            for line in selection.selectionsByLine() {
                for page in line.pages {
                    let r = line.bounds(for: page)
                    guard r.width > 0.5 else { continue }
                    add(InkFactory.whiteout(r.insetBy(dx: -1, dy: -1)), to: page, actionName: "Edit Text")
                    if first == nil { first = (page, r) }
                }
            }
            if let (page, r) = first {
                let anchor = InkFactory.screenTopLeft(of: r.insetBy(dx: -2, dy: -2), rotation: page.rotation)
                let ann = InkFactory.freeText(text, font: font, color: color,
                                              topLeft: anchor, rotation: page.rotation)
                add(ann, to: page, actionName: "Edit Text")
                selectedAnnotation = ann
            }
            undoManager?.endUndoGrouping()
            pdfView?.clearSelection()
        }
    }

    // MARK: - Signatures

    func beginPlacing(_ signature: Signature) {
        selectedAnnotation = nil
        tool = .placeSignature(signature)
    }

    func placeSignature(_ signature: Signature, at point: CGPoint, on page: PDFPage) {
        let box = page.bounds(for: .cropBox)
        let upright = page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
        var width = min(170, upright.width * 0.32)
        if width / signature.aspectRatio > 80 { width = 80 * signature.aspectRatio }
        let ann = SignatureInk.annotation(for: signature, center: point, displayWidth: width,
                                          pageRotation: page.rotation, pageBox: box, color: signatureColor)
        add(ann, to: page, actionName: "Add Signature")
        tool = .select
        selectedAnnotation = ann
    }

    func cancelTool() {
        tool = .select
        selectedAnnotation = nil
    }

    // MARK: - Pages

    func goToPage(_ index: Int) {
        guard let page = pdf.page(at: index) else { return }
        pdfView?.go(to: page)
    }

    private func insertPage(_ page: PDFPage, at index: Int, actionName: String) {
        pdf.insert(page, at: index)
        changed()
        undoManager?.registerUndo(withTarget: self) { $0.removePage(at: index, actionName: actionName) }
        undoManager?.setActionName(actionName)
    }

    func removePage(at index: Int, actionName: String = "Delete Page") {
        guard pdf.pageCount > 1, let page = pdf.page(at: index) else {
            if pdf.pageCount <= 1 { errorMessage = "A PDF needs at least one page." }
            return
        }
        if selectedAnnotation?.page === page { selectedAnnotation = nil }
        pdf.removePage(at: index)
        changed()
        undoManager?.registerUndo(withTarget: self) { $0.insertPage(page, at: index, actionName: actionName) }
        undoManager?.setActionName(actionName)
    }

    func movePage(from source: Int, to destination: Int) {
        guard source != destination, let page = pdf.page(at: source) else { return }
        pdf.removePage(at: source)
        pdf.insert(page, at: destination)
        changed()
        undoManager?.registerUndo(withTarget: self) { $0.movePage(from: destination, to: source) }
        undoManager?.setActionName("Move Page")
    }

    /// Adapter for SwiftUI's List.onMove.
    func movePages(_ offsets: IndexSet, to destination: Int) {
        guard let source = offsets.first else { return }
        movePage(from: source, to: destination > source ? destination - 1 : destination)
    }

    func rotatePage(at index: Int, by degrees: Int) {
        guard let page = pdf.page(at: index) else { return }
        page.rotation = ((page.rotation + degrees) % 360 + 360) % 360
        changed()
        pdfView?.layoutDocumentView()
        undoManager?.registerUndo(withTarget: self) { $0.rotatePage(at: index, by: -degrees) }
        undoManager?.setActionName("Rotate Page")
    }

    func insertBlankPage(after index: Int) {
        let size = pdf.page(at: index)?.bounds(for: .mediaBox).size ?? PDFPageFactory.a4
        guard let page = PDFPageFactory.blankPage(size: size) else { return }
        insertPage(page, at: min(index + 1, pdf.pageCount), actionName: "Insert Blank Page")
    }

    #if os(macOS)
    func insertPagesFromFiles(after index: Int) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.allowsMultipleSelection = true
        panel.message = "Choose PDFs to insert after page \(index + 1)"
        guard panel.runModal() == .OK else { return }
        insertPages(from: panel.urls, after: index)
    }
    #endif

    func insertPages(from urls: [URL], after index: Int) {
        var at = min(index + 1, pdf.pageCount)
        undoManager?.beginUndoGrouping()
        for url in urls {
            guard let source = PDFDocument(url: url) else {
                errorMessage = "“\(url.lastPathComponent)” couldn't be opened as a PDF."
                continue
            }
            if source.isLocked {
                errorMessage = "“\(url.lastPathComponent)” is password-protected. Open it and unlock it first."
                continue
            }
            for i in 0..<source.pageCount {
                guard let copy = source.page(at: i)?.copy() as? PDFPage else { continue }
                insertPage(copy, at: at, actionName: "Insert Pages")
                at += 1
            }
        }
        undoManager?.endUndoGrouping()
    }

    #if os(macOS)
    func exportPage(at index: Int) {
        guard let page = pdf.page(at: index)?.copy() as? PDFPage else { return }
        let out = PDFDocument()
        out.insert(page, at: 0)
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = "Page \(index + 1).pdf"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        if !out.write(to: url) { errorMessage = "The page couldn't be saved." }
    }
    #endif

    // MARK: - Search

    func search() {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { clearSearch(); return }
        searchResults = pdf.findString(query, withOptions: [.caseInsensitive])
        searchIndex = 0
        pdfView?.highlightedSelections = searchResults
        showSearchResult()
    }

    func nextResult(_ step: Int) {
        guard !searchResults.isEmpty else { return }
        searchIndex = (searchIndex + step + searchResults.count) % searchResults.count
        showSearchResult()
    }

    private func showSearchResult() {
        guard searchResults.indices.contains(searchIndex) else { return }
        let selection = searchResults[searchIndex]
        pdfView?.setCurrentSelection(selection, animate: true)
        pdfView?.go(to: selection)
    }

    func clearSearch() {
        searchResults = []
        searchIndex = 0
        pdfView?.highlightedSelections = nil
    }
}
