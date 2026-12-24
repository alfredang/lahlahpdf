import SwiftUI

/// Saved signatures. With `onPick` (from a document's Sign button) tapping one starts placing it.
struct SignaturesScreen: View {
    let onPick: ((Signature) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var drawing = false
    @State private var renaming: Signature?
    @State private var newName = ""
    @State private var errorMessage: String?
    private var store: SignatureStore { .shared }

    var body: some View {
        ScrollView {
            if store.signatures.isEmpty {
                ContentUnavailableView {
                    Label("No signatures yet", systemImage: "signature")
                } description: {
                    Text("Draw your signature once with your finger or Apple Pencil, then place it on any PDF.")
                } actions: {
                    Button("Draw Signature") { drawing = true }.buttonStyle(InkButtonStyle())
                }
                .padding(.top, 60)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 16)], spacing: 16) {
                    ForEach(store.signatures) { signature in
                        Button { pick(signature) } label: { card(signature) }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button("Rename", systemImage: "pencil") { newName = signature.name; renaming = signature }
                                Button("Delete", systemImage: "trash", role: .destructive) { store.delete(signature) }
                            }
                    }
                }
                .padding(18)
                Text(onPick == nil ? "Saved only on this device. Touch and hold a signature to rename or delete it."
                                   : "Tap a signature, then tap the page where it should go.")
                    .font(.footnote).foregroundStyle(Brand.muted).padding(.horizontal, 24)
            }
        }
        .background(Brand.sand)
        .navigationTitle(onPick == nil ? "Signatures" : "Choose a signature")
        .navigationBarTitleDisplayMode(onPick == nil ? .large : .inline)
        .toolbar {
            if onPick != nil { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            ToolbarItem(placement: .primaryAction) { Button("Draw signature", systemImage: "plus") { drawing = true } }
        }
        .fullScreenCover(isPresented: $drawing) {
            SignaturePad { signature in
                do { try store.add(signature) } catch { errorMessage = error.localizedDescription; return }
                if onPick != nil { pick(signature) }
            }
        }
        .alert("Rename Signature", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) {}
            Button("Rename") { if let signature = renaming { try? store.rename(signature, to: newName) } }
        }
        .alert("Couldn't save the signature", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK") {}
        } message: { Text(errorMessage ?? "") }
    }

    private func pick(_ signature: Signature) {
        guard let onPick else { return }
        onPick(signature)
        dismiss()
    }

    private func card(_ signature: Signature) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            SignatureShape(signature: signature)
                .stroke(Color(uiColor: SignatureInk.defaultColor), style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                .padding(12).frame(height: 96).frame(maxWidth: .infinity).brandCard(cornerRadius: 12)
            Text(signature.name).font(.subheadline.weight(.medium)).foregroundStyle(Brand.ink).lineLimit(1)
            Text(signature.createdAt.formatted(date: .abbreviated, time: .omitted)).font(.caption).foregroundStyle(Brand.muted)
        }
        .contentShape(Rectangle())
    }
}

struct SignaturePad: View {
    let onSave: (Signature) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var strokes: [[CGPoint]] = []
    @State private var current: [CGPoint] = []
    @State private var name = "My signature"

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                ZStack(alignment: .bottom) {
                    Color.white
                    Rectangle().fill(Color.gray.opacity(0.35)).frame(height: 1).padding(.horizontal, 32).padding(.bottom, 64)
                    if strokes.isEmpty, current.isEmpty {
                        Text("Sign here").font(.title3).foregroundStyle(.gray.opacity(0.6)).padding(.bottom, 76)
                    }
                    Canvas { context, _ in
                        for stroke in strokes + [current] where !stroke.isEmpty {
                            context.stroke(Path(InkFactory.bezier(Smoothing.smooth(stroke)).cgPath),
                                           with: .color(Color(uiColor: SignatureInk.defaultColor)),
                                           style: StrokeStyle(lineWidth: 3.2, lineCap: .round, lineJoin: .round))
                        }
                    }
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0, coordinateSpace: .local)
                        .onChanged { current.append($0.location) }
                        .onEnded { _ in
                            strokes.append(current)
                            current = []
                        }
                )
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Brand.hairline))
                .frame(maxHeight: 420)
                .accessibilityElement()
                .accessibilityLabel("Signature area")
                .accessibilityIdentifier("signaturePad")

                HStack(spacing: 12) {
                    TextField("Name", text: $name).textFieldStyle(.roundedBorder)
                    Button("Undo") { _ = strokes.popLast() }.buttonStyle(CardButtonStyle()).disabled(strokes.isEmpty)
                    Button("Clear") { strokes = [] }.buttonStyle(CardButtonStyle()).disabled(strokes.isEmpty)
                }
                Spacer(minLength: 0)
            }
            .padding(18)
            .background(Brand.sand)
            .navigationTitle("Draw your signature")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        let title = name.trimmingCharacters(in: .whitespaces)
                        guard let signature = Signature.make(name: title.isEmpty ? "My signature" : title, source: .phone, rawStrokes: strokes) else { return }
                        dismiss()
                        onSave(signature)
                    }
                    .disabled(strokes.isEmpty)
                }
            }
        }
        .preferredColorScheme(.light)
        .interactiveDismissDisabled()
    }
}
