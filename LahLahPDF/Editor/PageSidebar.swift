import SwiftUI
import PDFKit

/// Page thumbnails: click to jump, drag to reorder, right-click to rotate, delete,
/// insert or export pages.
struct PageSidebar: View {
    let editor: EditorModel
    @State private var selection: Int?

    @ObservedObject private var updates = AppUpdates.shared

    var body: some View {
        List(selection: $selection) {
            Section {
            ForEach(0..<editor.pageCount, id: \.self) { index in
                PageThumbnail(page: editor.isLocked ? nil : editor.pdf.page(at: index),
                              index: index, version: editor.pagesVersion)
                    .tag(index)
                    .contextMenu { pageMenu(index) }
            }
            .onMove { offsets, destination in editor.movePages(offsets, to: destination) }
            } header: {
                Text("\(editor.pageCount) page\(editor.pageCount == 1 ? "" : "s")")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Brand.muted)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Brand.sand)
        .safeAreaInset(edge: .top, spacing: 0) {
            BrandHeader()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 14)
                .padding(.vertical, 10)
                .background(Brand.sand)
        }
        .onChange(of: selection) { _, index in
            if let index, index != editor.currentPageIndex { editor.goToPage(index) }
        }
        .onChange(of: editor.currentPageIndex) { _, index in
            if selection != index { selection = index }
        }
        .safeAreaInset(edge: .bottom) {
            VStack(alignment: .leading, spacing: 8) {
            HStack {
                Menu {
                    Button("Blank Page") { editor.insertBlankPage(after: editor.currentPageIndex) }
                    Button("Pages from PDF Files…") { editor.insertPagesFromFiles(after: editor.currentPageIndex) }
                } label: {
                    Label("Insert", systemImage: "plus")
                }
                .menuStyle(.borderlessButton)
                .fixedSize()
                .help("Insert pages after the current page")
                Spacer()
                Button { editor.rotatePage(at: editor.currentPageIndex, by: -90) } label: {
                    Image(systemName: "rotate.left")
                }
                .help("Rotate current page left")
                Button { editor.rotatePage(at: editor.currentPageIndex, by: 90) } label: {
                    Image(systemName: "rotate.right")
                }
                .help("Rotate current page right")
                Button { editor.removePage(at: editor.currentPageIndex) } label: {
                    Image(systemName: "trash")
                }
                .help("Delete current page")
                .disabled(editor.pageCount <= 1)
            }
            .buttonStyle(.borderless)
            .foregroundStyle(Brand.ink)
            if let ready = updates.ready {
                Text("New version \(ready) is available.")
                    .font(.caption)
                    .foregroundStyle(Brand.ink)
                Button("Restart to update") { updates.restart() }
                    .font(.caption)
                    .foregroundStyle(Brand.emberInk)
            }
            Text(AppUpdates.versionLabel)
                .font(.caption2.monospacedDigit())
                .foregroundStyle(Brand.muted)
            }
            .padding(10)
            .background(Brand.sand)
            .overlay(alignment: .top) { Rectangle().fill(Brand.hairline).frame(height: 1) }
        }
        .disabled(editor.isLocked)
    }

    @ViewBuilder private func pageMenu(_ index: Int) -> some View {
        Button("Rotate Left") { editor.rotatePage(at: index, by: -90) }
        Button("Rotate Right") { editor.rotatePage(at: index, by: 90) }
        Divider()
        Button("Insert Blank Page After") { editor.insertBlankPage(after: index) }
        Button("Insert Pages from PDF…") { editor.insertPagesFromFiles(after: index) }
        Button("Export Page as PDF…") { editor.exportPage(at: index) }
        Divider()
        Button("Delete Page", role: .destructive) { editor.removePage(at: index) }
            .disabled(editor.pageCount <= 1)
    }
}

private struct PageThumbnail: View {
    let page: PDFPage?
    let index: Int
    let version: Int
    @State private var image: NSImage?

    private var taskKey: String {
        "\(version)-\(page.map { ObjectIdentifier($0).hashValue } ?? 0)-\(page?.rotation ?? 0)"
    }

    var body: some View {
        VStack(spacing: 4) {
            Group {
                if let image {
                    Image(nsImage: image).resizable().aspectRatio(contentMode: .fit)
                } else {
                    Rectangle().fill(Color.white).aspectRatio(0.707, contentMode: .fit)
                }
            }
            .frame(maxHeight: 160)
            .clipShape(RoundedRectangle(cornerRadius: 3, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 3, style: .continuous).strokeBorder(Brand.hairline))
            .shadow(color: .black.opacity(0.10), radius: 3, y: 1)
            Text("\(index + 1)").font(.caption.weight(.medium)).foregroundStyle(Brand.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 4)
        .task(id: taskKey) {
            image = page?.thumbnail(of: CGSize(width: 240, height: 320), for: .cropBox)
        }
    }
}
