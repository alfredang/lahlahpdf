#if os(macOS)
import AppKit
#else
import UIKit
#endif
import PDFKit

/// Writes a copy of a PDF with every annotation (signatures, drawings, text, highlights)
/// burned into the page content. The result keeps vector text and graphics, but nothing
/// in it can be selected, moved or deleted as an annotation any more.
enum PDFFlattener {
    static func flattenedData(of document: PDFDocument) -> Data? {
        let data = NSMutableData()
        guard let consumer = CGDataConsumer(data: data as CFMutableData) else { return nil }

        var info: [CFString: Any] = [kCGPDFContextCreator: "LahLah PDF"]
        let attributes = document.documentAttributes ?? [:]
        if let title = attributes[PDFDocumentAttribute.titleAttribute] as? String { info[kCGPDFContextTitle] = title }
        if let author = attributes[PDFDocumentAttribute.authorAttribute] as? String { info[kCGPDFContextAuthor] = author }
        if let subject = attributes[PDFDocumentAttribute.subjectAttribute] as? String { info[kCGPDFContextSubject] = subject }

        guard let context = CGContext(consumer: consumer, mediaBox: nil, info as CFDictionary) else { return nil }

        for index in 0..<document.pageCount {
            guard let page = document.page(at: index) else { continue }
            // The page's size as displayed (crop box, after rotation).
            let crop = page.bounds(for: .cropBox)
            let quarterTurn = (page.rotation / 90) % 2 != 0
            var mediaBox = CGRect(origin: .zero,
                                  size: quarterTurn ? CGSize(width: crop.height, height: crop.width) : crop.size)
            let boxData = Data(bytes: &mediaBox, count: MemoryLayout<CGRect>.size)
            context.beginPDFPage([kCGPDFContextMediaBox: boxData] as CFDictionary)

            #if os(macOS)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
            #else
            UIGraphicsPushContext(context)
            #endif
            context.saveGState()
            // draw(with:to:) applies the crop-box origin and the page rotation itself.
            page.draw(with: .cropBox, to: context)
            context.restoreGState()
            #if os(macOS)
            NSGraphicsContext.restoreGraphicsState()
            #else
            UIGraphicsPopContext()
            #endif

            context.endPDFPage()
        }
        context.closePDF()
        return data as Data
    }

    static func defaultFileName(for title: String?) -> String {
        let base = (title ?? "Document").replacingOccurrences(of: ".pdf", with: "", options: [.caseInsensitive, .anchored, .backwards])
        return "\(base) (signed, flattened).pdf"
    }
}
