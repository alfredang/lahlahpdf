import SwiftUI
import PDFKit

/// PDFView with editing: tools for drawing, text, notes, rectangles and signatures, and
/// click-to-select / drag-to-move / corner-drag-to-resize for annotations.
final class EditorPDFView: PDFView {
    weak var editor: EditorModel?

    private enum Drag {
        case move(PDFAnnotation, start: CGPoint, bounds: CGRect)
        case resize(PDFAnnotation, start: CGPoint, bounds: CGRect, paths: [NSBezierPath]?)
        case ink(PDFAnnotation, PDFPage, points: [CGPoint])
        case rect(PDFAnnotation, PDFPage, start: CGPoint)
    }

    private var drag: Drag?
    private var markupPending = false
    private let overlay = SelectionOverlayView()

    override init(frame: NSRect) {
        super.init(frame: frame)
        observe()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        observe()
    }

    private func observe() {
        for name in [Notification.Name.PDFViewScaleChanged, .PDFViewDisplayModeChanged, .PDFViewDisplayBoxChanged] {
            NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged), name: name, object: self)
        }
    }

    @objc private func geometryChanged() {
        DispatchQueue.main.async { [weak self] in self?.updateSelectionOverlay() }
    }

    override func layout() {
        super.layout()
        updateSelectionOverlay()
    }

    func toolDidChange() {
        if let tool = editor?.tool, !tool.isMarkup, tool != .select { clearSelection() }
        if editor?.tool.usesCrosshair == true {
            // A form field still being typed in owns the keyboard and the next click, so the
            // signature would go into the box instead of on top of the page. End that editing
            // now, and again once the signature sheet has finished closing.
            endFormFieldEditing()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { [weak self] in
                if self?.editor?.tool.usesCrosshair == true { self?.endFormFieldEditing() }
            }
        }
        window?.invalidateCursorRects(for: self)
    }

    private func endFormFieldEditing() {
        guard let window, window.firstResponder !== self else { return }
        if !window.makeFirstResponder(self) {
            window.endEditing(for: nil)
            window.makeFirstResponder(self)
        }
    }

    // MARK: - Mouse

    /// PDFKit puts a live text field over every form field (AcroForm widget), and those
    /// fields swallow clicks before `mouseDown` here ever runs. While a tool that places
    /// something is active (signature, text, note, draw, rectangle), or when the click is
    /// on one of our own annotations, take the click ourselves; otherwise form fields,
    /// links and scrollers keep working normally.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard let hit = super.hitTest(point) else { return nil }
        guard hit !== self, let editor, !editor.isLocked, !(hit is NSScroller) else { return hit }
        if editor.tool.usesCrosshair { return self }
        guard editor.tool == .select else { return hit }

        let local = superview.map { convert(point, from: $0) } ?? point
        guard let page = page(for: local, nearest: false) else { return hit }
        if let selected = editor.selectedAnnotation, selected.page === page,
           selected.isResizableInLahLah, isOnResizeHandle(local, of: selected, on: page) {
            return self
        }
        if let ann = page.annotation(at: convert(local, to: page)), ann.isEditableInLahLah { return self }
        return hit
    }

    /// When `hitTest` claims the event, scrolling must still reach the scroll view inside.
    override func scrollWheel(with event: NSEvent) {
        if let scrollView = documentView?.enclosingScrollView {
            scrollView.scrollWheel(with: event)
        } else {
            super.scrollWheel(with: event)
        }
    }

    override func mouseDown(with event: NSEvent) {
        guard let editor, !editor.isLocked else { super.mouseDown(with: event); return }
        window?.makeFirstResponder(self)
        let viewPoint = convert(event.locationInWindow, from: nil)
        guard let page = page(for: viewPoint, nearest: true) else { super.mouseDown(with: event); return }
        let p = convert(viewPoint, to: page)

        switch editor.tool {
        case .select:
            if let selected = editor.selectedAnnotation, selected.page === page,
               selected.isResizableInLahLah, isOnResizeHandle(viewPoint, of: selected, on: page) {
                drag = .resize(selected, start: p, bounds: selected.bounds,
                               paths: selected.paths?.map { $0.copy() as! NSBezierPath })
                return
            }
            if let ann = page.annotation(at: p), ann.isEditableInLahLah {
                editor.selectedAnnotation = ann
                if event.clickCount >= 2 {
                    editor.requestEdit(ann)
                } else if ann.isMovableInLahLah {
                    drag = .move(ann, start: p, bounds: ann.bounds)
                }
                return
            }
            editor.selectedAnnotation = nil
            super.mouseDown(with: event)

        case .highlight, .underline, .strikeOut:
            editor.selectedAnnotation = nil
            markupPending = true
            super.mouseDown(with: event)
            // PDFView may track the whole drag inside mouseDown; if the button is already up, apply now.
            if NSEvent.pressedMouseButtons & 1 == 0 { finishMarkup() }

        case .text:
            editor.requestAddText(at: p, on: page)

        case .note:
            editor.requestAddNote(at: p, on: page)

        case .draw:
            let box = page.bounds(for: .mediaBox)
            let ann = PDFAnnotation(bounds: box, forType: .ink, withProperties: nil)
            ann.color = editor.inkColor
            ann.border = InkFactory.border(editor.lineWidth)
            page.addAnnotation(ann)
            drag = .ink(ann, page, points: [p])
            redrawInk(ann, page: page, points: [p])

        case .rectangle:
            let ann = InkFactory.square(CGRect(origin: p, size: .zero), color: editor.inkColor, lineWidth: editor.lineWidth)
            page.addAnnotation(ann)
            drag = .rect(ann, page, start: p)

        case .placeSignature(let signature):
            editor.placeSignature(signature, at: p, on: page)
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let drag, let editor else { super.mouseDragged(with: event); return }
        let viewPoint = convert(event.locationInWindow, from: nil)

        switch drag {
        case .move(let ann, let start, let bounds):
            guard let page = ann.page else { return }
            let p = convert(viewPoint, to: page)
            editor.applyGeometry(ann, bounds: bounds.offsetBy(dx: p.x - start.x, dy: p.y - start.y), paths: nil)

        case .resize(let ann, let start, let bounds, let paths):
            guard let page = ann.page, bounds.width > 0, bounds.height > 0 else { return }
            let p = convert(viewPoint, to: page)
            let width = max(12, bounds.width + (p.x - start.x))
            let height: CGFloat = ann.subtypeName == "Ink"
                ? width * bounds.height / bounds.width            // keep a signature's proportions
                : max(12, bounds.height - (p.y - start.y))
            let newBounds = CGRect(x: bounds.minX, y: bounds.maxY - height, width: width, height: height)
            let sx = width / bounds.width, sy = height / bounds.height
            let scaled = paths?.map { path -> NSBezierPath in
                let copy = path.copy() as! NSBezierPath
                copy.transform(using: AffineTransform(scaleByX: sx, byY: sy))
                return copy
            }
            editor.applyGeometry(ann, bounds: newBounds, paths: scaled)

        case .ink(let ann, let page, var points):
            let p = convert(viewPoint, to: page)
            if let last = points.last, hypot(p.x - last.x, p.y - last.y) < 0.75 { return }
            points.append(p)
            self.drag = .ink(ann, page, points: points)
            redrawInk(ann, page: page, points: points)

        case .rect(let ann, let page, let start):
            let p = convert(viewPoint, to: page)
            ann.bounds = CGRect(x: min(start.x, p.x), y: min(start.y, p.y),
                                width: abs(p.x - start.x), height: abs(p.y - start.y))
            annotationsChanged(on: page)
        }
    }

    override func mouseUp(with event: NSEvent) {
        guard let finished = drag, let editor else {
            super.mouseUp(with: event)
            if markupPending { finishMarkup() }
            return
        }
        drag = nil

        switch finished {
        case .move(let ann, _, let bounds):
            if ann.bounds != bounds {
                editor.registerGeometryUndo(ann, oldBounds: bounds, oldPaths: nil, actionName: "Move")
            }

        case .resize(let ann, _, let bounds, let paths):
            if ann.bounds != bounds {
                editor.registerGeometryUndo(ann, oldBounds: bounds, oldPaths: paths, actionName: "Resize")
            }

        case .ink(let temp, let page, let points):
            page.removeAnnotation(temp)
            annotationsChanged(on: page)
            if let ink = InkFactory.freehand(points: points, color: editor.inkColor, lineWidth: editor.lineWidth) {
                editor.add(ink, to: page, actionName: "Draw")
            }

        case .rect(let temp, let page, _):
            let rect = temp.bounds
            page.removeAnnotation(temp)
            annotationsChanged(on: page)
            if rect.width > 3, rect.height > 3 {
                editor.add(InkFactory.square(rect, color: editor.inkColor, lineWidth: editor.lineWidth),
                           to: page, actionName: "Rectangle")
            }
        }
    }

    override func mouseMoved(with event: NSEvent) {
        if let tool = editor?.tool, tool.usesCrosshair {
            NSCursor.crosshair.set()
            return
        }
        super.mouseMoved(with: event)
    }

    override func keyDown(with event: NSEvent) {
        if let editor {
            switch event.keyCode {
            case 53: // Esc
                editor.cancelTool()
                return
            case 51, 117: // Delete, Forward Delete
                if editor.selectedAnnotation != nil {
                    editor.deleteSelected()
                    return
                }
            default:
                break
            }
        }
        super.keyDown(with: event)
    }

    private func finishMarkup() {
        markupPending = false
        guard let editor, editor.tool.isMarkup else { return }
        editor.applyMarkup(editor.tool)
    }

    private func redrawInk(_ ann: PDFAnnotation, page: PDFPage, points: [CGPoint]) {
        let origin = ann.bounds.origin
        for p in ann.paths ?? [] { ann.remove(p) }
        ann.add(InkFactory.bezier(points.map { CGPoint(x: $0.x - origin.x, y: $0.y - origin.y) }))
        annotationsChanged(on: page)
    }

    // MARK: - Selection outline

    private func handlePoint(of ann: PDFAnnotation, on page: PDFPage) -> CGPoint {
        convert(CGPoint(x: ann.bounds.maxX, y: ann.bounds.minY), from: page)
    }

    private func isOnResizeHandle(_ viewPoint: CGPoint, of ann: PDFAnnotation, on page: PDFPage) -> Bool {
        let h = handlePoint(of: ann, on: page)
        return hypot(viewPoint.x - h.x, viewPoint.y - h.y) <= 10
    }

    func updateSelectionOverlay() {
        guard let docView = documentView,
              let ann = editor?.selectedAnnotation,
              let page = ann.page, page.document === document else {
            overlay.isHidden = true
            return
        }
        if overlay.superview !== docView { docView.addSubview(overlay) }
        let inView = convert(ann.bounds, from: page)
        overlay.frame = docView.convert(inView, from: self).insetBy(dx: -8, dy: -8)
        overlay.handle = ann.isResizableInLahLah ? overlay.convert(handlePoint(of: ann, on: page), from: self) : nil
        overlay.isHidden = false
        overlay.needsDisplay = true
    }
}

/// Dashed outline around the selected annotation, with a resize handle. Ignores clicks.
final class SelectionOverlayView: NSView {
    var handle: CGPoint?

    override func hitTest(_ point: NSPoint) -> NSView? { nil }

    override func draw(_ dirtyRect: NSRect) {
        let outline = NSBezierPath(rect: bounds.insetBy(dx: 5, dy: 5))
        outline.lineWidth = 1.5
        outline.setLineDash([5, 3], count: 2, phase: 0)
        NSColor(srgbRed: 0.91, green: 0.455, blue: 0.231, alpha: 1).setStroke()
        outline.stroke()
        if let h = handle {
            let dot = NSBezierPath(ovalIn: CGRect(x: h.x - 5, y: h.y - 5, width: 10, height: 10))
            NSColor.white.setFill()
            dot.fill()
            dot.lineWidth = 1.5
            NSColor(srgbRed: 0.91, green: 0.455, blue: 0.231, alpha: 1).setStroke()
            dot.stroke()
        }
    }
}

/// SwiftUI wrapper.
struct PDFCanvas: NSViewRepresentable {
    let editor: EditorModel

    func makeCoordinator() -> Coordinator { Coordinator(editor: editor) }

    func makeNSView(context: Context) -> EditorPDFView {
        let view = EditorPDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displaysPageBreaks = true
        view.pageBreakMargins = NSEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
        view.backgroundColor = Brand.stageNS
        view.document = editor.pdf
        view.editor = editor
        editor.pdfView = view
        context.coordinator.observe(view)
        return view
    }

    func updateNSView(_ nsView: EditorPDFView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject {
        let editor: EditorModel
        init(editor: EditorModel) { self.editor = editor }

        func observe(_ view: PDFView) {
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(pageChanged(_:)), name: .PDFViewPageChanged, object: view)
            center.addObserver(self, selector: #selector(selectionChanged(_:)), name: .PDFViewSelectionChanged, object: view)
            center.addObserver(self, selector: #selector(scaleChanged(_:)), name: .PDFViewScaleChanged, object: view)
        }

        @objc func pageChanged(_ note: Notification) {
            guard let view = note.object as? PDFView, let page = view.currentPage,
                  let doc = view.document else { return }
            let index = doc.index(for: page)
            if index != NSNotFound, editor.currentPageIndex != index { editor.currentPageIndex = index }
        }

        @objc func selectionChanged(_ note: Notification) {
            guard let view = note.object as? PDFView else { return }
            let has = !(view.currentSelection?.string ?? "").isEmpty
            if editor.hasTextSelection != has { editor.hasTextSelection = has }
        }

        @objc func scaleChanged(_ note: Notification) {
            guard let view = note.object as? PDFView else { return }
            editor.scalePercent = Int((view.scaleFactor * 100).rounded())
        }
    }
}
