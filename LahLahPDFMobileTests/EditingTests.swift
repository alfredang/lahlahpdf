import PDFKit
import XCTest
@testable import LahLah_PDF

@MainActor
final class EditingTests: XCTestCase {
    private func sample() throws -> PDFDocument { try XCTUnwrap(PDFDocument(data: XCTUnwrap(SampleDocument.data()))) }

    private func signature() throws -> Signature {
        try XCTUnwrap(Signature.make(name: "Test", source: .phone, rawStrokes: [[CGPoint(x: 10, y: 60), CGPoint(x: 60, y: 10), CGPoint(x: 160, y: 70)]]))
    }

    /// Fraction of pixels in `rect` (page space, unrotated page) that are not near white.
    private func inked(_ page: PDFPage, _ rect: CGRect) throws -> Double {
        let box = page.bounds(for: .cropBox)
        let image = try XCTUnwrap(page.thumbnail(of: box.size, for: .cropBox).cgImage)
        let k = CGFloat(image.width) / box.width
        let crop = try XCTUnwrap(image.cropping(to: CGRect(x: rect.minX * k, y: (box.height - rect.maxY) * k, width: rect.width * k, height: rect.height * k)))
        var pixels = [UInt8](repeating: 0, count: crop.width * crop.height)
        let context = CGContext(data: &pixels, width: crop.width, height: crop.height, bitsPerComponent: 8, bytesPerRow: crop.width,
                                space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
        context.draw(crop, in: CGRect(x: 0, y: 0, width: crop.width, height: crop.height))
        return Double(pixels.filter { $0 < 200 }.count) / Double(pixels.count)
    }

    func testSignatureSurvivesSaveAndReopen() throws {
        let pdf = try sample()
        let editor = EditorModel(pdf: pdf)
        editor.undoManager = UndoManager()
        editor.placeSignature(try signature(), at: CGPoint(x: 170, y: 200), on: try XCTUnwrap(pdf.page(at: 0)))
        XCTAssertTrue(editor.hasSignature)
        let reopened = try XCTUnwrap(PDFDocument(data: XCTUnwrap(pdf.dataRepresentation())))
        let ann = try XCTUnwrap(reopened.page(at: 0)?.annotations.first { $0.isSignatureInk })
        XCTAssertGreaterThan(try inked(XCTUnwrap(reopened.page(at: 0)), ann.bounds), 0.01)
    }

    func testFlattenBurnsInTheSignature() throws {
        let pdf = try sample()
        let editor = EditorModel(pdf: pdf)
        editor.placeSignature(try signature(), at: CGPoint(x: 170, y: 220), on: try XCTUnwrap(pdf.page(at: 0)))
        let bounds = try XCTUnwrap(editor.selectedAnnotation).bounds
        let flat = try XCTUnwrap(PDFDocument(data: XCTUnwrap(PDFFlattener.flattenedData(of: pdf))))
        XCTAssertEqual(flat.pageCount, 2)
        let page = try XCTUnwrap(flat.page(at: 0))
        XCTAssertTrue(page.annotations.isEmpty)
        XCTAssertGreaterThan(try inked(page, bounds), 0.01)
        XCTAssertTrue(flat.string?.contains("Payment is due") == true, "text stays searchable")
    }

    func testUndoAndRedo() throws {
        let pdf = try sample()
        let page = try XCTUnwrap(pdf.page(at: 0))
        let editor = EditorModel(pdf: pdf)
        let undo = UndoManager()
        editor.undoManager = undo
        editor.commitText(TextRequest(kind: .addText(page, CGPoint(x: 100, y: 300)), title: "", text: "", fontSize: 14, color: .black),
                          text: "Hello", fontSize: 14, color: .black)
        XCTAssertEqual(page.annotations.count, 1)
        undo.undo()
        XCTAssertEqual(page.annotations.count, 0)
        undo.redo()
        XCTAssertEqual(page.annotations.first?.contents, "Hello")
    }

    func testPagesMoveRotateDeleteInsert() throws {
        let pdf = try sample()
        let editor = EditorModel(pdf: pdf)
        editor.movePage(from: 1, to: 0)
        XCTAssertTrue(pdf.page(at: 0)?.string?.contains("Schedule") == true)
        editor.rotatePage(at: 0, by: 90)
        XCTAssertEqual(pdf.page(at: 0)?.rotation, 90)
        editor.insertBlankPage(after: 0)
        XCTAssertEqual(pdf.pageCount, 3)
        editor.removePage(at: 1)
        XCTAssertEqual(pdf.pageCount, 2)
    }

    func testLibraryNamesImportAndMerge() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let library = LibraryStore(folder: folder)
        let first = try library.save(XCTUnwrap(SampleDocument.data()), as: "A/B")
        let second = try library.save(XCTUnwrap(SampleDocument.data()), as: "A/B")
        XCTAssertEqual([first, second].map(\.lastPathComponent), ["A-B.pdf", "A-B 2.pdf"])
        XCTAssertEqual(library.items.count, 2)
        let bad = FileManager.default.temporaryDirectory.appendingPathComponent("bad.pdf")
        try Data("nope".utf8).write(to: bad)
        XCTAssertThrowsError(try library.importPDF(bad))
        XCTAssertEqual(PDFMerger.merge([try sample(), try sample()]).pageCount, 4)
    }

    func testSessionSavesEdits() throws {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
        try XCTUnwrap(SampleDocument.data()).write(to: url)
        let session = EditorSession(url: url)
        let editor = try XCTUnwrap(session.editor)
        editor.placeSignature(try signature(), at: CGPoint(x: 170, y: 200), on: try XCTUnwrap(editor.pdf.page(at: 0)))
        session.save()
        XCTAssertEqual(PDFDocument(url: url)?.page(at: 0)?.annotations.filter(\.isSignatureInk).count, 1)
    }
}
