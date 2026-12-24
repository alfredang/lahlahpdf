import PDFKit
import SwiftUI

/// Begins as soon as a finger touches down, so ink starts exactly where the finger does.
/// A second finger cancels it and leaves scrolling and zooming to PDFKit.
final class TouchDragRecognizer: UIGestureRecognizer {
    private var tracked: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard tracked == nil, touches.count == 1, event.allTouches?.count == 1 else {
            state = state == .possible ? .failed : .cancelled
            return
        }
        tracked = touches.first
        state = .began
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        if let tracked, touches.contains(tracked), state == .began || state == .changed { state = .changed }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        if let tracked, touches.contains(tracked) { state = .ended }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { state = .cancelled }
    override func reset() { tracked = nil }
    override func location(in view: UIView?) -> CGPoint { tracked?.location(in: view) ?? super.location(in: view) }
}

/// PDFView with touch editing: draw, highlight, rectangles, tap-to-place text, notes and
/// signatures, and select / move / resize for annotations.
final class EditorPDFView: PDFView {
    weak var editor: EditorModel?

    private enum Drag {
        case move(PDFAnnotation, start: CGPoint, bounds: CGRect)
        case resize(PDFAnnotation, start: CGPoint, bounds: CGRect, paths: [UIBezierPath]?)
        case ink(PDFPage, points: [CGPoint])
        case rect(PDFPage, start: CGPoint, end: CGPoint)
        case markup(PDFPage, start: CGPoint)
    }

    private var drag: Drag?
    private var dragOrigin = CGPoint.zero
    private var dragMoved = false
    private let overlay = SelectionOverlayView()
    private let preview = CAShapeLayer()
    private let gestures = GestureGate()
    private let touchDrag = TouchDragRecognizer()
    private let tap = UITapGestureRecognizer()
    private var offsetObservation: NSKeyValueObservation?
    private weak var observedScroll: UIScrollView?
    private weak var navigation: UINavigationController?

    override init(frame: CGRect) {
        super.init(frame: frame)
        setUp()
    }

    required init?(coder: NSCoder) {
        super.init(coder: coder)
        setUp()
    }

    private func setUp() {
        gestures.view = self
        for recognizer in [touchDrag, tap] as [UIGestureRecognizer] {
            recognizer.delegate = gestures
            addGestureRecognizer(recognizer)
        }
        gestures.touchDrag = touchDrag
        gestures.tap = tap
        touchDrag.addTarget(self, action: #selector(dragged))
        tap.addTarget(self, action: #selector(tapped))
        addSubview(overlay)
        overlay.isHidden = true
        preview.fillColor = nil
        preview.lineCap = .round
        preview.lineJoin = .round
        layer.addSublayer(preview)
        NotificationCenter.default.addObserver(self, selector: #selector(geometryChanged), name: .PDFViewScaleChanged, object: self)
    }

    @objc private func geometryChanged() { updateSelectionOverlay() }

    /// iOS 26 goes back when you swipe sideways anywhere on a screen. On a page that is too easy to
    /// do by accident, so only the swipe from the screen edge (and the Back button) closes a document.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard #available(iOS 26.0, *) else { return }
        if window != nil {
            var responder: UIResponder? = self
            while let current = responder, !(current is UINavigationController) { responder = current.next }
            navigation = responder as? UINavigationController
        }
        navigation?.interactiveContentPopGestureRecognizer?.isEnabled = window == nil
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if let scroll = Self.scrollView(in: self), scroll !== observedScroll {
            observedScroll = scroll
            offsetObservation = scroll.observe(\.contentOffset) { [weak self] _, _ in
                MainActor.assumeIsolated { self?.updateSelectionOverlay() }
            }
            toolDidChange()
        }
        bringSubviewToFront(overlay)
        updateSelectionOverlay()
    }

    private static func scrollView(in view: UIView) -> UIScrollView? {
        for sub in view.subviews {
            if let scroll = sub as? UIScrollView { return scroll }
            if let found = scrollView(in: sub) { return found }
        }
        return nil
    }

    func toolDidChange() {
        guard let editor else { return }
        if editor.tool != .select { clearSelection(); endEditing(true) }
        // While one finger draws or marks text, two fingers scroll.
        observedScroll?.panGestureRecognizer.minimumNumberOfTouches = editor.tool.dragsOnPage ? 2 : 1
    }

    // MARK: - Hit testing

    func editableAnnotation(at point: CGPoint) -> PDFAnnotation? {
        guard let page = page(for: point, nearest: false) else { return nil }
        let p = convert(point, to: page)
        let slack = 10 / max(scaleFactor, 0.1)
        return page.annotations.reversed().first { $0.isEditableInLahLah && $0.bounds.insetBy(dx: -slack, dy: -slack).contains(p) }
    }

    private func isOnHandle(_ point: CGPoint) -> Bool {
        guard let ann = editor?.selectedAnnotation, ann.isResizableInLahLah, let page = ann.page else { return false }
        let h = handlePoint(of: ann, on: page)
        return hypot(point.x - h.x, point.y - h.y) <= 26
    }

    private func isOnSelection(_ point: CGPoint) -> Bool {
        guard let ann = editor?.selectedAnnotation, let page = ann.page, ann.isMovableInLahLah else { return false }
        return convert(ann.bounds, from: page).insetBy(dx: -12, dy: -12).contains(point)
    }

    fileprivate func wantsDrag(at point: CGPoint) -> Bool {
        guard let editor, !editor.isLocked else { return false }
        if editor.tool.dragsOnPage { return page(for: point, nearest: true) != nil }
        return editor.tool == .select && (isOnHandle(point) || isOnSelection(point))
    }

    fileprivate func wantsTap(at point: CGPoint) -> Bool {
        guard let editor, !editor.isLocked else { return false }
        if editor.tool == .select { return editor.selectedAnnotation != nil || editableAnnotation(at: point) != nil }
        return !editor.tool.dragsOnPage
    }

    // MARK: - Gestures

    @objc private func tapped() {
        guard let editor else { return }
        let point = tap.location(in: self)
        switch editor.tool {
        case .select:
            editor.selectedAnnotation = editableAnnotation(at: point)
        case .text, .note, .placeSignature:
            guard let page = page(for: point, nearest: true) else { return }
            let p = convert(point, to: page)
            if case .placeSignature(let signature) = editor.tool {
                editor.placeSignature(signature, at: p, on: page)
            } else if editor.tool == .text {
                editor.requestAddText(at: p, on: page)
            } else {
                editor.requestAddNote(at: p, on: page)
            }
        default:
            break
        }
    }

    @objc private func dragged() {
        let point = touchDrag.location(in: self)
        switch touchDrag.state {
        case .began: beginDrag(at: point)
        case .changed: continueDrag(to: point)
        case .ended: endDrag(at: point)
        default: cancelDrag()
        }
    }

    private func beginDrag(at point: CGPoint) {
        guard let editor, let page = page(for: point, nearest: true) else { return }
        dragOrigin = point
        dragMoved = false
        let p = convert(point, to: page)
        switch editor.tool {
        case .draw:
            drag = .ink(page, points: [p])
        case .rectangle:
            drag = .rect(page, start: p, end: p)
        case .highlight, .underline, .strikeOut:
            drag = .markup(page, start: p)
        default:
            guard let ann = editor.selectedAnnotation, let home = ann.page else { return }
            let start = convert(point, to: home)
            drag = isOnHandle(point)
                ? .resize(ann, start: start, bounds: ann.bounds, paths: ann.paths?.map { $0.copy() as! UIBezierPath })
                : .move(ann, start: start, bounds: ann.bounds)
        }
        updatePreview()
    }

    private func continueDrag(to point: CGPoint) {
        guard let drag, let editor else { return }
        if hypot(point.x - dragOrigin.x, point.y - dragOrigin.y) > 4 { dragMoved = true }
        guard dragMoved else { return }
        switch drag {
        case .move(let ann, let start, let bounds):
            guard let page = ann.page else { return }
            let p = convert(point, to: page)
            editor.applyGeometry(ann, bounds: bounds.offsetBy(dx: p.x - start.x, dy: p.y - start.y), paths: nil)
        case .resize(let ann, let start, let bounds, let paths):
            guard let page = ann.page, bounds.width > 0, bounds.height > 0 else { return }
            let p = convert(point, to: page)
            let width = max(12, bounds.width + p.x - start.x)
            let height = ann.subtypeName == "Ink" ? width * bounds.height / bounds.width : max(12, bounds.height - (p.y - start.y))
            let scaled = paths?.map { path -> UIBezierPath in
                let copy = path.copy() as! UIBezierPath
                copy.apply(CGAffineTransform(scaleX: width / bounds.width, y: height / bounds.height))
                return copy
            }
            editor.applyGeometry(ann, bounds: CGRect(x: bounds.minX, y: bounds.maxY - height, width: width, height: height), paths: scaled)
        case .ink(let page, var points):
            points.append(convert(point, to: page))
            self.drag = .ink(page, points: points)
            updatePreview()
        case .rect(let page, let start, _):
            self.drag = .rect(page, start: start, end: convert(point, to: page))
            updatePreview()
        case .markup(let page, let start):
            guard let to = self.page(for: point, nearest: true) else { return }
            setCurrentSelection(document?.selection(from: page, at: start, to: to, at: convert(point, to: to)), animate: false)
        }
    }

    private func endDrag(at point: CGPoint) {
        guard let finished = drag, let editor else { return }
        drag = nil
        updatePreview()
        switch finished {
        case .move(let ann, _, let bounds):
            if ann.bounds != bounds {
                editor.registerGeometryUndo(ann, oldBounds: bounds, oldPaths: nil, actionName: "Move")
            } else if editableAnnotation(at: point) === ann {
                editor.requestEdit(ann) // a tap on the selected text or note edits it
            } else {
                editor.selectedAnnotation = editableAnnotation(at: point)
            }
        case .resize(let ann, _, let bounds, let paths):
            if ann.bounds != bounds { editor.registerGeometryUndo(ann, oldBounds: bounds, oldPaths: paths, actionName: "Resize") }
        case .ink(let page, let points):
            if let ink = InkFactory.freehand(points: points, color: editor.inkColor, lineWidth: editor.lineWidth) {
                editor.add(ink, to: page, actionName: "Draw")
            }
        case .rect(let page, let start, let end):
            let rect = CGRect(x: min(start.x, end.x), y: min(start.y, end.y), width: abs(end.x - start.x), height: abs(end.y - start.y))
            if rect.width > 3, rect.height > 3 {
                editor.add(InkFactory.square(rect, color: editor.inkColor, lineWidth: editor.lineWidth), to: page, actionName: "Rectangle")
            }
        case .markup:
            editor.applyMarkup(editor.tool)
            clearSelection()
        }
    }

    private func cancelDrag() {
        switch drag {
        case .move(let ann, _, let bounds): editor?.applyGeometry(ann, bounds: bounds, paths: nil)
        case .resize(let ann, _, let bounds, let paths): editor?.applyGeometry(ann, bounds: bounds, paths: paths)
        case .markup: clearSelection()
        default: break
        }
        drag = nil
        updatePreview()
    }

    /// The stroke or rectangle being drawn, shown above the page until the finger lifts.
    private func updatePreview() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        preview.zPosition = 10
        preview.strokeColor = editor?.inkColor.cgColor
        preview.lineWidth = (editor?.lineWidth ?? 1) * scaleFactor
        switch drag {
        case .ink(let page, let points):
            preview.path = InkFactory.bezier(points.map { convert($0, from: page) }).cgPath
        case .rect(let page, let start, let end):
            let a = convert(start, from: page), b = convert(end, from: page)
            preview.path = CGPath(rect: CGRect(x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y)), transform: nil)
        default:
            preview.path = nil
        }
    }

    // MARK: - Selection outline

    private func handlePoint(of ann: PDFAnnotation, on page: PDFPage) -> CGPoint {
        convert(CGPoint(x: ann.bounds.maxX, y: ann.bounds.minY), from: page)
    }

    func updateSelectionOverlay() {
        guard let ann = editor?.selectedAnnotation, let page = ann.page, page.document === document else {
            overlay.isHidden = true
            return
        }
        overlay.frame = convert(ann.bounds, from: page).insetBy(dx: -14, dy: -14)
        overlay.handle = ann.isResizableInLahLah ? overlay.convert(handlePoint(of: ann, on: page), from: self) : nil
        overlay.isHidden = false
        overlay.setNeedsDisplay()
    }
}

extension EditorTool {
    /// Tools used by dragging one finger across the page.
    var dragsOnPage: Bool { isMarkup || self == .draw || self == .rectangle }
}

/// Decides which touches are for editing. Everything else (scrolling, links, form fields,
/// long-press text selection) stays with PDFKit.
private final class GestureGate: NSObject, UIGestureRecognizerDelegate {
    weak var view: EditorPDFView?
    weak var touchDrag: UIGestureRecognizer?
    weak var tap: UIGestureRecognizer?

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard let view else { return false }
        let point = touch.location(in: view)
        return recognizer === touchDrag ? view.wantsDrag(at: point) : view.wantsTap(at: point)
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        recognizer === tap && other is UITapGestureRecognizer
    }
}

/// Dashed outline around the selected annotation, with a resize handle. Ignores touches.
final class SelectionOverlayView: UIView {
    var handle: CGPoint?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isUserInteractionEnabled = false
        contentMode = .redraw
        clipsToBounds = false
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func draw(_ rect: CGRect) {
        let ember = UIColor(srgbRed: 0.91, green: 0.455, blue: 0.231, alpha: 1)
        let outline = UIBezierPath(rect: bounds.insetBy(dx: 10, dy: 10))
        outline.lineWidth = 1.5
        outline.setLineDash([5, 3], count: 2, phase: 0)
        ember.setStroke()
        outline.stroke()
        if let handle {
            let dot = UIBezierPath(ovalIn: CGRect(x: handle.x - 8, y: handle.y - 8, width: 16, height: 16))
            UIColor.white.setFill()
            dot.fill()
            dot.lineWidth = 2.5
            dot.stroke()
        }
    }
}

struct PDFCanvas: UIViewRepresentable {
    let editor: EditorModel

    func makeCoordinator() -> Coordinator { Coordinator(editor: editor) }

    func makeUIView(context: Context) -> EditorPDFView {
        let view = EditorPDFView()
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.pageBreakMargins = UIEdgeInsets(top: 8, left: 8, bottom: 8, right: 8)
        view.backgroundColor = Brand.stageNS
        view.editor = editor
        view.document = editor.pdf
        view.autoScales = true
        view.accessibilityIdentifier = "pdfCanvas"
        editor.pdfView = view
        context.coordinator.observe(view)
        return view
    }

    func updateUIView(_ uiView: EditorPDFView, context: Context) {}

    @MainActor
    final class Coordinator: NSObject {
        let editor: EditorModel
        init(editor: EditorModel) { self.editor = editor }

        func observe(_ view: PDFView) {
            let center = NotificationCenter.default
            center.addObserver(self, selector: #selector(pageChanged(_:)), name: .PDFViewPageChanged, object: view)
            center.addObserver(self, selector: #selector(selectionChanged(_:)), name: .PDFViewSelectionChanged, object: view)
        }

        @objc func pageChanged(_ note: Notification) {
            guard let view = note.object as? PDFView, let page = view.currentPage, let doc = view.document else { return }
            let index = doc.index(for: page)
            if index != NSNotFound, editor.currentPageIndex != index { editor.currentPageIndex = index }
        }

        @objc func selectionChanged(_ note: Notification) {
            guard let view = note.object as? PDFView else { return }
            let has = !(view.currentSelection?.string ?? "").isEmpty
            if editor.hasTextSelection != has { editor.hasTextSelection = has }
        }
    }
}
