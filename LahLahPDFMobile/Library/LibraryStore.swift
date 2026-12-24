import PDFKit
import SwiftUI

struct LibraryItem: Identifiable, Hashable {
    let url: URL
    let modified: Date
    let size: Int
    var id: URL { url }
    var name: String { url.deletingPathExtension().lastPathComponent }
}

/// The PDFs in the app's Documents folder (also visible in the Files app). Opening a PDF from
/// elsewhere copies it here, so the original is never changed.
@MainActor
@Observable
final class LibraryStore {
    private(set) var items: [LibraryItem] = []
    var path: [URL] = []
    var errorMessage: String?
    @ObservationIgnored let folder: URL

    init(folder: URL? = nil) {
        self.folder = folder ?? FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        if folder == nil, !UserDefaults.standard.bool(forKey: "addedSample") {
            if let data = SampleDocument.data() {
                try? data.write(to: freeURL(for: "Sample Agreement"), options: .atomic)
            }
            UserDefaults.standard.set(true, forKey: "addedSample")
        }
        refresh()
    }

    func refresh() {
        let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys),
                                                                  options: .skipsHiddenFiles)) ?? []
        items = files.filter { $0.pathExtension.lowercased() == "pdf" }.map { url in
            let values = try? url.resourceValues(forKeys: keys)
            return LibraryItem(url: url, modified: values?.contentModificationDate ?? .distantPast, size: values?.fileSize ?? 0)
        }
        .sorted { $0.modified > $1.modified }
    }

    /// "Name.pdf", or "Name 2.pdf" and so on when that is taken.
    func freeURL(for name: String) -> URL {
        let cleaned = name.replacingOccurrences(of: "/", with: "-").trimmingCharacters(in: .whitespacesAndNewlines)
        let base = cleaned.isEmpty ? "Document" : cleaned
        var url = folder.appendingPathComponent(base + ".pdf")
        var n = 2
        while FileManager.default.fileExists(atPath: url.path) {
            url = folder.appendingPathComponent("\(base) \(n).pdf")
            n += 1
        }
        return url
    }

    func importPDF(_ source: URL) throws -> URL {
        // A file already in the library (opened from the Files app) is used as it is.
        if source.resolvingSymlinksInPath().deletingLastPathComponent() == folder.resolvingSymlinksInPath() { return source }
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: source)
        guard PDFDocument(data: data) != nil else { throw CocoaError(.fileReadCorruptFile) }
        return try save(data, as: source.deletingPathExtension().lastPathComponent)
    }

    func save(_ data: Data, as name: String) throws -> URL {
        let url = freeURL(for: name)
        try data.write(to: url, options: .atomic)
        refresh()
        return url
    }

    func importAndOpen(_ source: URL) {
        do {
            path = [try importPDF(source)]
        } catch {
            errorMessage = "“\(source.lastPathComponent)” couldn't be opened as a PDF."
        }
    }

    func newBlank() {
        guard let data = PDFFileDocument().pdf.dataRepresentation() else { return }
        do { path = [try save(data, as: "Untitled")] } catch { errorMessage = error.localizedDescription }
    }

    func rename(_ item: LibraryItem, to name: String) {
        let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != item.name else { return }
        do { try FileManager.default.moveItem(at: item.url, to: freeURL(for: trimmed)) } catch { errorMessage = error.localizedDescription }
        refresh()
    }

    func duplicate(_ item: LibraryItem) {
        do { try FileManager.default.copyItem(at: item.url, to: freeURL(for: item.name + " copy")) } catch { errorMessage = error.localizedDescription }
        refresh()
    }

    func delete(_ item: LibraryItem) {
        do { try FileManager.default.removeItem(at: item.url) } catch { errorMessage = error.localizedDescription }
        refresh()
    }
}

enum PDFMerger {
    static func merge(_ documents: [PDFDocument]) -> PDFDocument {
        let output = PDFDocument()
        for document in documents {
            for index in 0..<document.pageCount {
                if let page = document.page(at: index)?.copy() as? PDFPage { output.insert(page, at: output.pageCount) }
            }
        }
        return output
    }
}

/// A short agreement to try the tools on, added to the library the first time the app opens.
enum SampleDocument {
    static func data() -> Data? {
        let bounds = CGRect(x: 0, y: 0, width: 595, height: 842)
        let renderer = UIGraphicsPDFRenderer(bounds: bounds)
        func draw(_ text: String, _ rect: CGRect, size: CGFloat, bold: Bool = false) {
            let style = NSMutableParagraphStyle()
            style.lineSpacing = 5
            (text as NSString).draw(in: rect, withAttributes: [
                .font: bold ? UIFont.boldSystemFont(ofSize: size) : UIFont.systemFont(ofSize: size),
                .foregroundColor: UIColor(red: 0.11, green: 0.106, blue: 0.098, alpha: 1), .paragraphStyle: style,
            ])
        }
        return renderer.pdfData { context in
            context.beginPage()
            draw("Sample Service Agreement", CGRect(x: 56, y: 64, width: 483, height: 40), size: 26, bold: true)
            draw("This is a sample document for trying out LahLah PDF. It is not a real agreement.",
                 CGRect(x: 56, y: 112, width: 483, height: 40), size: 13)
            let clauses = [
                ("1. Services", "The Provider will deliver the training sessions described in the schedule, on the dates agreed with the Client."),
                ("2. Fees", "Payment is due within 30 days of the invoice date. Fees include course materials and exclude travel."),
                ("3. Changes", "Either party may ask to move a session by giving at least seven days of written notice."),
                ("4. Confidentiality", "Each party keeps the other's information private and uses it only to carry out this agreement."),
            ]
            var y: CGFloat = 170
            for (heading, body) in clauses {
                draw(heading, CGRect(x: 56, y: y, width: 483, height: 24), size: 15, bold: true)
                draw(body, CGRect(x: 56, y: y + 24, width: 483, height: 60), size: 13)
                y += 96
            }
            draw("Signed for the Client", CGRect(x: 56, y: 600, width: 220, height: 20), size: 13, bold: true)
            draw("Date", CGRect(x: 360, y: 600, width: 120, height: 20), size: 13, bold: true)
            UIColor.gray.setStroke()
            for (x0, x1) in [(56.0, 300.0), (360.0, 539.0)] {
                let line = UIBezierPath()
                line.move(to: CGPoint(x: x0, y: 690))
                line.addLine(to: CGPoint(x: x1, y: 690))
                line.stroke()
            }
            context.beginPage()
            draw("Schedule", CGRect(x: 56, y: 64, width: 483, height: 40), size: 26, bold: true)
            draw("Session 1: Getting started\nSession 2: Working with documents\nSession 3: Review and questions",
                 CGRect(x: 56, y: 120, width: 483, height: 120), size: 14)
        }
    }
}
