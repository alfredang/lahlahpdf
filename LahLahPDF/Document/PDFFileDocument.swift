import SwiftUI
import PDFKit
import UniformTypeIdentifiers

/// The document type behind every window. PDFKit holds the live PDF; saving writes
/// `dataRepresentation()`, which includes every annotation added in the editor.
final class PDFFileDocument: ReferenceFileDocument {
    static var readableContentTypes: [UTType] { [.pdf] }
    static var writableContentTypes: [UTType] { [.pdf] }

    let pdf: PDFDocument

    /// File > New: one blank A4 page.
    init() {
        let doc = PDFDocument()
        if let page = PDFPageFactory.blankPage() {
            doc.insert(page, at: 0)
        }
        pdf = doc
    }

    required init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents,
              let doc = PDFDocument(data: data) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        pdf = doc
    }

    func snapshot(contentType: UTType) throws -> Data {
        guard let data = pdf.dataRepresentation() else {
            throw CocoaError(.fileWriteUnknown)
        }
        return data
    }

    func fileWrapper(snapshot: Data, configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: snapshot)
    }
}

enum PDFPageFactory {
    static let a4 = CGSize(width: 595, height: 842)

    /// An empty page of the given size, made with Core Graphics so it is a real PDF page.
    static func blankPage(size: CGSize = a4) -> PDFPage? {
        let data = NSMutableData()
        var box = CGRect(origin: .zero, size: size)
        guard let consumer = CGDataConsumer(data: data as CFMutableData),
              let ctx = CGContext(consumer: consumer, mediaBox: &box, nil) else { return nil }
        ctx.beginPDFPage(nil)
        ctx.endPDFPage()
        ctx.closePDF()
        return PDFDocument(data: data as Data)?.page(at: 0)
    }
}
