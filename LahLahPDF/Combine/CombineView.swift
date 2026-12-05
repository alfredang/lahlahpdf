import SwiftUI
import PDFKit
import UniformTypeIdentifiers

/// Merge several PDFs into one, in the order shown (drag rows to reorder).
struct CombineView: View {
    private struct Item: Identifiable {
        let id = UUID()
        let url: URL
        let document: PDFDocument
    }

    @State private var items: [Item] = []
    @State private var message: String?
    @State private var isDropTarget = false
    @Environment(\.openDocument) private var openDocument

    private var totalPages: Int { items.reduce(0) { $0 + $1.document.pageCount } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                LahLahMark(size: 34)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Combine PDFs").font(.title2.bold()).foregroundStyle(Brand.ink)
                    Text("Add files, drag them into order, then combine them into a single PDF.")
                        .foregroundStyle(Brand.muted)
                }
            }

            Group {
                if items.isEmpty {
                    ContentUnavailableView {
                        Label("Drop PDF files here", systemImage: "doc.on.doc")
                    } description: {
                        Text("Or click Add Files.")
                    }
                } else {
                    List {
                        ForEach(items) { item in
                            HStack(spacing: 10) {
                                Image(systemName: "line.3.horizontal").foregroundStyle(Brand.muted.opacity(0.6))
                                Image(systemName: "doc.richtext").foregroundStyle(Brand.ember)
                                Text(item.url.lastPathComponent).lineLimit(1).truncationMode(.middle)
                                    .foregroundStyle(Brand.ink)
                                Spacer()
                                Text("\(item.document.pageCount) page\(item.document.pageCount == 1 ? "" : "s")")
                                    .foregroundStyle(Brand.muted)
                                    .monospacedDigit()
                                Button {
                                    items.removeAll { $0.id == item.id }
                                } label: {
                                    Image(systemName: "xmark.circle.fill").foregroundStyle(Brand.muted)
                                }
                                .buttonStyle(.borderless)
                                .help("Remove")
                            }
                            .padding(.vertical, 3)
                        }
                        .onMove { items.move(fromOffsets: $0, toOffset: $1) }
                        .onDelete { items.remove(atOffsets: $0) }
                    }
                    .listStyle(.inset)
                    .scrollContentBackground(.hidden)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(isDropTarget ? Brand.emberSoft : Brand.card,
                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(isDropTarget ? Brand.ember : Brand.hairline.opacity(items.isEmpty ? 2.5 : 1),
                                  style: StrokeStyle(lineWidth: isDropTarget ? 2 : 1, dash: items.isEmpty ? [6, 4] : []))
            )
            .dropDestination(for: URL.self) { urls, _ in
                add(urls)
                return true
            } isTargeted: { isDropTarget = $0 }

            if let message {
                Label(message, systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                    .font(.callout)
            }

            HStack {
                Button { chooseFiles() } label: { Label("Add Files…", systemImage: "plus") }
                    .buttonStyle(CardButtonStyle())
                if !items.isEmpty {
                    Button("Clear") { items = [] }.buttonStyle(CardButtonStyle())
                }
                Spacer()
                if !items.isEmpty {
                    Text("\(items.count) files · \(totalPages) pages").foregroundStyle(Brand.muted).monospacedDigit()
                }
                Button("Combine & Save…", action: combine)
                    .buttonStyle(InkButtonStyle())
                    .keyboardShortcut(.defaultAction)
                    .disabled(items.count < 2)
            }
        }
        .padding(20)
        .background(Brand.panel)
        .frame(minWidth: 520, minHeight: 420)
    }

    private func chooseFiles() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.allowsMultipleSelection = true
        panel.message = "Choose the PDFs to combine"
        if panel.runModal() == .OK { add(panel.urls) }
    }

    private func add(_ urls: [URL]) {
        message = nil
        var skipped: [String] = []
        for url in urls {
            guard url.pathExtension.lowercased() == "pdf" || UTType(filenameExtension: url.pathExtension)?.conforms(to: .pdf) == true,
                  let document = PDFDocument(url: url) else {
                skipped.append("“\(url.lastPathComponent)” isn't a PDF")
                continue
            }
            if document.isLocked {
                skipped.append("“\(url.lastPathComponent)” is password-protected")
                continue
            }
            items.append(Item(url: url, document: document))
        }
        if !skipped.isEmpty { message = skipped.joined(separator: "; ") + "." }
    }

    private func combine() {
        let output = PDFDocument()
        for item in items {
            for i in 0..<item.document.pageCount {
                if let page = item.document.page(at: i)?.copy() as? PDFPage {
                    output.insert(page, at: output.pageCount)
                }
            }
        }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [.pdf]
        panel.nameFieldStringValue = "Combined.pdf"
        panel.message = "Save the combined PDF"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        guard output.write(to: url) else {
            message = "The combined PDF couldn't be saved."
            return
        }
        items = []
        Task { try? await openDocument(at: url) }
    }
}
