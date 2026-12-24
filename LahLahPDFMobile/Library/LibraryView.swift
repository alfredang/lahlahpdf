import PDFKit
import SwiftUI
import UniformTypeIdentifiers

struct LibraryView: View {
    @Environment(LibraryStore.self) private var library
    @State private var importing = false
    @State private var combining = false
    @State private var renaming: LibraryItem?
    @State private var newName = ""
    @State private var deleting: LibraryItem?

    private let columns = [GridItem(.adaptive(minimum: 150, maximum: 220), spacing: 18)]

    var body: some View {
        @Bindable var library = library
        NavigationStack(path: $library.path) {
            ScrollView {
                HStack(spacing: 12) {
                    Button { importing = true } label: {
                        Label("Open PDF", systemImage: "folder").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(InkButtonStyle())
                    Button { combining = true } label: {
                        Label("Combine", systemImage: "doc.on.doc").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(CardButtonStyle())
                }
                .padding(.horizontal, 18)
                .padding(.top, 6)

                if library.items.isEmpty {
                    ContentUnavailableView("No PDFs yet", systemImage: "doc.richtext",
                                           description: Text("Open a PDF to read, edit or sign it. The original file isn't changed."))
                        .padding(.top, 60)
                } else {
                    LazyVGrid(columns: columns, spacing: 22) {
                        ForEach(library.items) { item in
                            NavigationLink(value: item.url) { DocumentCard(item: item) }
                                .buttonStyle(.plain)
                                .contextMenu { menu(for: item) }
                        }
                    }
                    .padding(18)
                }
            }
            .background(Brand.sand)
            .navigationTitle("LahLah PDF")
            .toolbar {
                ToolbarItem(placement: .primaryAction) {
                    Button("New blank PDF", systemImage: "plus") { library.newBlank() }
                }
            }
            .navigationDestination(for: URL.self) { url in
                EditorScreen(url: url).toolbar(.hidden, for: .tabBar)
            }
        }
        .onAppear { library.refresh() }
        .onChange(of: library.path) { library.refresh() }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf]) { result in
            if case .success(let url) = result { library.importAndOpen(url) }
        }
        .sheet(isPresented: $combining) { CombineScreen() }
        .alert("Rename", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) {}
            Button("Rename") { if let item = renaming { library.rename(item, to: newName) } }
        }
        .confirmationDialog("Delete this PDF?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                            titleVisibility: .visible, presenting: deleting) { item in
            Button("Delete “\(item.name)”", role: .destructive) { library.delete(item) }
        } message: { _ in Text("It is removed from LahLah PDF on this device.") }
        .alert("LahLah PDF", isPresented: Binding(get: { library.errorMessage != nil }, set: { if !$0 { library.errorMessage = nil } })) {
            Button("OK") {}
        } message: { Text(library.errorMessage ?? "") }
    }

    @ViewBuilder private func menu(for item: LibraryItem) -> some View {
        ShareLink(item: item.url)
        Button("Rename", systemImage: "pencil") { newName = item.name; renaming = item }
        Button("Duplicate", systemImage: "plus.square.on.square") { library.duplicate(item) }
        Button("Delete", systemImage: "trash", role: .destructive) { deleting = item }
    }
}

private struct DocumentCard: View {
    let item: LibraryItem
    @State private var image: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ZStack {
                Color.white
                if let image { Image(uiImage: image).resizable().scaledToFit() } else {
                    Image(systemName: "doc.richtext").font(.largeTitle).foregroundStyle(Brand.muted.opacity(0.4))
                }
            }
            .aspectRatio(0.77, contentMode: .fit)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Brand.hairline))
            Text(item.name).font(.subheadline.weight(.semibold)).foregroundStyle(Brand.ink).lineLimit(2)
            Text("\(item.modified.formatted(date: .abbreviated, time: .omitted)) · \(item.size.formatted(.byteCount(style: .file)))")
                .font(.caption).foregroundStyle(Brand.muted)
        }
        .contentShape(Rectangle())
        .task(id: item) {
            let url = item.url
            image = await Task.detached(priority: .utility) {
                PDFDocument(url: url)?.page(at: 0)?.thumbnail(of: CGSize(width: 440, height: 560), for: .cropBox)
            }.value
        }
    }
}

/// Merge several PDFs into one, in the order shown.
struct CombineScreen: View {
    private struct Item: Identifiable {
        let id = UUID()
        let name: String
        let document: PDFDocument
    }

    @Environment(LibraryStore.self) private var library
    @Environment(\.dismiss) private var dismiss
    @State private var items: [Item] = []
    @State private var importing = false
    @State private var message: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(items) { item in
                        LabeledContent(item.name, value: "\(item.document.pageCount) page\(item.document.pageCount == 1 ? "" : "s")")
                    }
                    .onMove { items.move(fromOffsets: $0, toOffset: $1) }
                    .onDelete { items.remove(atOffsets: $0) }
                } header: {
                    Text(items.isEmpty ? "Add two or more PDFs" : "Drag to change the order")
                } footer: {
                    if let message { Text(message).foregroundStyle(.red) }
                }
                Section("Add") {
                    Button("From Files", systemImage: "folder") { importing = true }
                    ForEach(library.items) { item in
                        Button(item.name, systemImage: "plus.circle") { add([item.url]) }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(Brand.sand)
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Combine PDFs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Combine", action: combine).disabled(items.count < 2) }
            }
            .fileImporter(isPresented: $importing, allowedContentTypes: [.pdf], allowsMultipleSelection: true) { result in
                if case .success(let urls) = result { add(urls) }
            }
        }
    }

    private func add(_ urls: [URL]) {
        message = nil
        for url in urls {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url), let document = PDFDocument(data: data) else {
                message = "“\(url.lastPathComponent)” isn't a PDF."
                continue
            }
            if document.isLocked {
                message = "“\(url.lastPathComponent)” is password-protected."
                continue
            }
            items.append(Item(name: url.deletingPathExtension().lastPathComponent, document: document))
        }
    }

    private func combine() {
        guard let data = PDFMerger.merge(items.map(\.document)).dataRepresentation() else {
            message = "The PDFs couldn't be combined."
            return
        }
        do {
            let url = try library.save(data, as: "Combined")
            dismiss()
            library.path = [url]
        } catch { message = error.localizedDescription }
    }
}
