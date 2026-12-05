import SwiftUI
import PDFKit

/// A saved handwritten signature, kept as vector strokes so it stays sharp at any size
/// and becomes a standard PDF ink annotation when placed on a page.
struct Signature: Identifiable, Codable, Hashable {
    enum Source: String, Codable { case mac, phone }

    var id = UUID()
    var name: String
    var createdAt = Date()
    var source: Source
    /// Smoothed strokes in unit space: x and y in 0...1, origin at the top-left (y grows down).
    var strokes: [[CGPoint]]
    /// Width ÷ height of the signature box.
    var aspectRatio: CGFloat

    /// Builds a signature from raw strokes in any top-left-origin coordinate space
    /// (a SwiftUI canvas or a phone's browser canvas). Returns nil when nothing was drawn.
    static func make(name: String, source: Source, rawStrokes: [[CGPoint]]) -> Signature? {
        let cleaned = rawStrokes
            .map { Smoothing.thin($0, minDistance: 1.0) }
            .filter { !$0.isEmpty }
        guard let box = Smoothing.boundingBox(cleaned) else { return nil }

        let pad = max(box.width, box.height) * 0.05 + 2
        var width = box.width + 2 * pad
        var height = box.height + 2 * pad
        // Keep the box between 1:2 and 8:1 so a tiny dot or a flat line still places sensibly.
        if width / height > 8 { height = width / 8 }
        if width / height < 0.5 { width = height * 0.5 }
        let originX = box.midX - width / 2
        let originY = box.midY - height / 2

        var unit: [[CGPoint]] = []
        for stroke in cleaned {
            let smoothed: [CGPoint] = Smoothing.smooth(stroke)
            var normalized: [CGPoint] = []
            normalized.reserveCapacity(smoothed.count)
            for p in smoothed {
                normalized.append(CGPoint(x: (p.x - originX) / width, y: (p.y - originY) / height))
            }
            unit.append(normalized)
        }
        return Signature(name: name, source: source, strokes: unit, aspectRatio: width / height)
    }
}

/// Draws a signature fitted (aspect-preserving) inside the given rect.
struct SignatureShape: Shape {
    let signature: Signature

    func path(in rect: CGRect) -> Path {
        var w = rect.width
        var h = w / signature.aspectRatio
        if h > rect.height {
            h = rect.height
            w = h * signature.aspectRatio
        }
        let ox = rect.midX - w / 2
        let oy = rect.midY - h / 2
        var path = Path()
        for stroke in signature.strokes {
            guard let first = stroke.first else { continue }
            path.move(to: CGPoint(x: ox + first.x * w, y: oy + first.y * h))
            if stroke.count == 1 {
                path.addLine(to: CGPoint(x: ox + first.x * w + 0.5, y: oy + first.y * h))
            }
            for p in stroke.dropFirst() {
                path.addLine(to: CGPoint(x: ox + p.x * w, y: oy + p.y * h))
            }
        }
        return path
    }
}

enum SignatureInk {
    static let marker = "LahLah PDF Signature"
    static let defaultColor = NSColor(srgbRed: 0.04, green: 0.10, blue: 0.33, alpha: 1)

    /// An ink annotation showing the signature upright on screen, centred on `center`
    /// (page space), `displayWidth` points wide, compensating for the page's rotation.
    static func annotation(for signature: Signature, center: CGPoint, displayWidth: CGFloat,
                           pageRotation: Int, pageBox: CGRect, color: NSColor) -> PDFAnnotation {
        let w = displayWidth
        let h = w / signature.aspectRatio

        // Upright frame (y up), rotated counter-clockwise by the page rotation so that the
        // clockwise page rotation applied on display turns it back upright.
        let angle = CGFloat(pageRotation) * .pi / 180
        let rotate = CGAffineTransform(rotationAngle: angle)
        let frame = CGRect(x: 0, y: 0, width: w, height: h).applying(rotate)
        let transform = rotate.concatenating(CGAffineTransform(translationX: -frame.minX, y: -frame.minY))

        var bounds = CGRect(x: center.x - frame.width / 2, y: center.y - frame.height / 2,
                            width: frame.width, height: frame.height)
        // Keep it on the page.
        bounds.origin.x = min(max(bounds.minX, pageBox.minX), max(pageBox.minX, pageBox.maxX - bounds.width))
        bounds.origin.y = min(max(bounds.minY, pageBox.minY), max(pageBox.minY, pageBox.maxY - bounds.height))

        let ann = PDFAnnotation(bounds: bounds, forType: .ink, withProperties: nil)
        for stroke in signature.strokes {
            let pts = stroke.map { CGPoint(x: $0.x * w, y: (1 - $0.y) * h).applying(transform) }
            ann.add(InkFactory.bezier(pts))
        }
        ann.color = color
        ann.border = InkFactory.border(max(1.0, min(3.0, w * 0.012)))
        ann.userName = marker
        ann.contents = "Signature"
        return ann
    }
}

/// Saved signatures, one JSON file each, in the app's Application Support folder
/// (inside the sandbox container, so only this app can read them).
@MainActor
@Observable
final class SignatureStore {
    static let shared = SignatureStore()

    private(set) var signatures: [Signature] = []
    @ObservationIgnored private let directory: URL

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = base.appendingPathComponent("LahLahPDF/Signatures", isDirectory: true)
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        load()
    }

    func load() {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        let decoder = JSONDecoder()
        signatures = files
            .filter { $0.pathExtension == "json" }
            .compactMap { try? decoder.decode(Signature.self, from: Data(contentsOf: $0)) }
            .sorted { $0.createdAt > $1.createdAt }
    }

    func add(_ signature: Signature) throws {
        try write(signature)
        signatures.insert(signature, at: 0)
    }

    func rename(_ signature: Signature, to name: String) throws {
        guard let i = signatures.firstIndex(where: { $0.id == signature.id }) else { return }
        var updated = signatures[i]
        updated.name = name
        try write(updated)
        signatures[i] = updated
    }

    func delete(_ signature: Signature) {
        try? FileManager.default.removeItem(at: url(for: signature))
        signatures.removeAll { $0.id == signature.id }
    }

    private func write(_ signature: Signature) throws {
        let data = try JSONEncoder().encode(signature)
        try data.write(to: url(for: signature), options: .atomic)
    }

    private func url(for signature: Signature) -> URL {
        directory.appendingPathComponent("\(signature.id.uuidString).json")
    }
}
