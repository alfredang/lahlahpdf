#if os(macOS)
import AppKit
#else
import UIKit
#endif
import PDFKit

enum Smoothing {
    /// Drops points closer than `minDistance` to the previous kept point.
    static func thin(_ points: [CGPoint], minDistance: CGFloat) -> [CGPoint] {
        guard var last = points.first else { return [] }
        var out = [last]
        for p in points.dropFirst() where hypot(p.x - last.x, p.y - last.y) >= minDistance {
            out.append(p)
            last = p
        }
        if let end = points.last, out.count > 1, end != out.last { out.append(end) }
        return out
    }

    /// Quadratic midpoint smoothing, sampled into a dense polyline so the result
    /// survives as straight segments in a PDF /InkList (which stores points only).
    static func smooth(_ pts: [CGPoint], samplesPerSegment: Int = 5) -> [CGPoint] {
        guard pts.count > 2 else { return pts }
        var out: [CGPoint] = [pts[0]]
        var start = pts[0]
        for i in 1..<(pts.count - 1) {
            let control = pts[i]
            let end = CGPoint(x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2)
            for s in 1...samplesPerSegment {
                let t = CGFloat(s) / CGFloat(samplesPerSegment)
                let u = 1 - t
                out.append(CGPoint(x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
                                   y: u * u * start.y + 2 * u * t * control.y + t * t * end.y))
            }
            start = end
        }
        out.append(pts[pts.count - 1])
        return out
    }

    static func boundingBox(_ strokes: [[CGPoint]]) -> CGRect? {
        let all = strokes.flatMap { $0 }
        guard let first = all.first else { return nil }
        var minX = first.x, maxX = first.x, minY = first.y, maxY = first.y
        for p in all {
            minX = min(minX, p.x); maxX = max(maxX, p.x)
            minY = min(minY, p.y); maxY = max(maxY, p.y)
        }
        return CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
    }
}

enum InkFactory {
    static func bezier(_ pts: [CGPoint]) -> NSBezierPath {
        let path = NSBezierPath()
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        guard let first = pts.first else { return path }
        path.move(to: first)
        if pts.count == 1 {
            path.line(to: CGPoint(x: first.x + 0.5, y: first.y))
        } else {
            for p in pts.dropFirst() { path.line(to: p) }
        }
        return path
    }

    static func border(_ width: CGFloat) -> PDFBorder {
        let b = PDFBorder()
        b.lineWidth = width
        return b
    }

    /// A freehand ink annotation from points in page space.
    static func freehand(points: [CGPoint], color: NSColor, lineWidth: CGFloat) -> PDFAnnotation? {
        let pts = Smoothing.smooth(Smoothing.thin(points, minDistance: 0.6))
        guard let box = Smoothing.boundingBox([pts]) else { return nil }
        let bounds = box.insetBy(dx: -(lineWidth + 2), dy: -(lineWidth + 2))
        let local = pts.map { CGPoint(x: $0.x - bounds.minX, y: $0.y - bounds.minY) }
        let ann = PDFAnnotation(bounds: bounds, forType: .ink, withProperties: nil)
        ann.add(bezier(local))
        ann.color = color
        ann.border = border(lineWidth)
        return ann
    }

    static func square(_ rect: CGRect, color: NSColor, lineWidth: CGFloat) -> PDFAnnotation {
        let ann = PDFAnnotation(bounds: rect, forType: .square, withProperties: nil)
        ann.color = color
        ann.border = border(lineWidth)
        return ann
    }

    /// An opaque white box used to cover text that is being replaced.
    static func whiteout(_ rect: CGRect) -> PDFAnnotation {
        let ann = PDFAnnotation(bounds: rect, forType: .square, withProperties: nil)
        ann.color = .white
        ann.interiorColor = .white
        ann.border = border(0)
        ann.userName = "LahLah PDF Whiteout"
        return ann
    }

    static func textSize(_ text: String, font: NSFont) -> CGSize {
        let s = (text.isEmpty ? " " : text) as NSString
        let r = s.boundingRect(with: CGSize(width: 1000, height: 10000),
                               options: [.usesLineFragmentOrigin, .usesFontLeading],
                               attributes: [.font: font], context: nil)
        return CGSize(width: ceil(r.width) + 12, height: ceil(r.height) + 8)
    }

    static func font(size: CGFloat) -> NSFont {
        NSFont(name: "Helvetica", size: size) ?? .systemFont(ofSize: size)
    }

    /// Bounds (page space) for a text box of `size` whose top-left corner *as seen on screen*
    /// is `anchor`. PDFKit draws FreeText upright on rotated pages, so on 90°/270° pages the
    /// box's page-space width and height are swapped.
    static func textBounds(size: CGSize, anchor: CGPoint, rotation: Int) -> CGRect {
        switch ((rotation % 360) + 360) % 360 {
        case 90: return CGRect(x: anchor.x, y: anchor.y, width: size.height, height: size.width)
        case 180: return CGRect(x: anchor.x - size.width, y: anchor.y, width: size.width, height: size.height)
        case 270: return CGRect(x: anchor.x - size.height, y: anchor.y - size.width, width: size.height, height: size.width)
        default: return CGRect(x: anchor.x, y: anchor.y - size.height, width: size.width, height: size.height)
        }
    }

    /// The page-space corner of `rect` that appears top-left on screen.
    static func screenTopLeft(of rect: CGRect, rotation: Int) -> CGPoint {
        switch ((rotation % 360) + 360) % 360 {
        case 90: return CGPoint(x: rect.minX, y: rect.minY)
        case 180: return CGPoint(x: rect.maxX, y: rect.minY)
        case 270: return CGPoint(x: rect.maxX, y: rect.maxY)
        default: return CGPoint(x: rect.minX, y: rect.maxY)
        }
    }

    /// A borderless, transparent FreeText annotation whose on-screen top-left corner is `topLeft`.
    static func freeText(_ text: String, font: NSFont, color: NSColor, topLeft: CGPoint, rotation: Int = 0) -> PDFAnnotation {
        let size = textSize(text, font: font)
        let bounds = textBounds(size: size, anchor: topLeft, rotation: rotation)
        let ann = PDFAnnotation(bounds: bounds, forType: .freeText, withProperties: nil)
        ann.contents = text
        ann.font = font
        ann.fontColor = color
        ann.color = .clear
        ann.alignment = .left
        ann.border = border(0)
        return ann
    }
}

extension PDFAnnotation {
    /// Subtype without the leading slash: "Ink", "FreeText", "Square", ...
    var subtypeName: String {
        (type ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    }

    /// Annotations the editor can select and delete (not links or form fields).
    var isEditableInLahLah: Bool {
        ["FreeText", "Ink", "Square", "Circle", "Line", "Stamp", "Text",
         "Highlight", "Underline", "StrikeOut"].contains(subtypeName)
    }

    /// Annotations that can be dragged to a new place.
    var isMovableInLahLah: Bool {
        ["FreeText", "Ink", "Square", "Circle", "Line", "Stamp", "Text"].contains(subtypeName)
    }

    var isResizableInLahLah: Bool {
        ["FreeText", "Ink", "Square", "Circle"].contains(subtypeName)
    }

    var isSignatureInk: Bool { userName == SignatureInk.marker }
}
