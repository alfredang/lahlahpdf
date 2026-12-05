import SwiftUI

/// Lists saved signatures. In `.pick` mode (from a document's Sign button) choosing one
/// starts placing it; in `.manage` mode (Sign ▸ Manage Signatures…) it is a manager.
struct SignatureLibraryView: View {
    enum Mode {
        case pick((Signature) -> Void)
        case manage
    }
    private enum Screen { case library, pad, phone }

    let mode: Mode
    @Environment(\.dismiss) private var dismiss
    @State private var screen: Screen = .library
    @State private var renaming: Signature?
    @State private var newName = ""
    @State private var errorMessage: String?
    private var store: SignatureStore { SignatureStore.shared }

    private var isPicking: Bool {
        if case .pick = mode { return true }
        return false
    }

    var body: some View {
        Group {
            switch screen {
            case .library:
                library
            case .pad:
                SignaturePadView(onSave: save, onCancel: { screen = .library })
            case .phone:
                PhoneSignatureView(onSave: save, onCancel: { screen = .library })
            }
        }
        .frame(minWidth: 580, minHeight: 440)
        .background(Brand.panel)
        .alert("Rename Signature", isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField("Name", text: $newName)
            Button("Cancel", role: .cancel) { renaming = nil }
            Button("Rename") {
                if let sig = renaming { try? store.rename(sig, to: newName) }
                renaming = nil
            }
        }
        .alert("Couldn't save the signature", isPresented: Binding(get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private var library: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack {
                LahLahMark(size: 34)
                VStack(alignment: .leading, spacing: 2) {
                    Text(isPicking ? "Choose a signature" : "Your signatures")
                        .font(.title2.bold()).foregroundStyle(Brand.ink)
                    Text(isPicking ? "Click a signature, then click on the page where it should go."
                                   : "Saved privately on this Mac and reused whenever you sign.")
                        .foregroundStyle(Brand.muted)
                }
                Spacer()
                if isPicking {
                    Button("Cancel") { dismiss() }
                        .buttonStyle(CardButtonStyle())
                        .keyboardShortcut(.cancelAction)
                }
            }

            if store.signatures.isEmpty {
                ContentUnavailableView {
                    Label("No saved signatures", systemImage: "signature")
                } description: {
                    Text("Draw one with your trackpad, or scan a QR code and sign on your phone.")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .brandCard()
            } else {
                ScrollView {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 170), spacing: 14)], spacing: 14) {
                        ForEach(store.signatures) { signature in
                            SignatureCard(signature: signature, selectable: isPicking)
                                .onTapGesture {
                                    if case .pick(let action) = mode {
                                        action(signature)
                                        dismiss()
                                    }
                                }
                                .contextMenu {
                                    Button("Rename…") {
                                        newName = signature.name
                                        renaming = signature
                                    }
                                    Button("Delete", role: .destructive) { store.delete(signature) }
                                }
                        }
                    }
                    .padding(2)
                }
            }

            HStack {
                Button { screen = .phone } label: { Label("Sign with Phone", systemImage: "qrcode") }
                    .buttonStyle(InkButtonStyle())
                Button { screen = .pad } label: { Label("Draw on Mac", systemImage: "hand.draw") }
                    .buttonStyle(CardButtonStyle())
                Spacer()
                Text("Right-click a signature to rename or delete it.")
                    .font(.caption).foregroundStyle(Brand.muted)
            }
        }
        .padding(20)
    }

    private func save(_ signature: Signature) {
        do {
            try store.add(signature)
        } catch {
            errorMessage = error.localizedDescription
            screen = .library
            return
        }
        if case .pick(let action) = mode {
            action(signature)
            dismiss()
        } else {
            screen = .library
        }
    }
}

private struct SignatureCard: View {
    let signature: Signature
    let selectable: Bool
    @State private var hovering = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            SignatureShape(signature: signature)
                .stroke(Color(nsColor: SignatureInk.defaultColor),
                        style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                .padding(12)
                .frame(height: 90)
                .frame(maxWidth: .infinity)
                .brandCard(cornerRadius: 12)
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .strokeBorder(Brand.ember, lineWidth: 2)
                        .opacity(hovering && selectable ? 1 : 0)
                )
            HStack(spacing: 4) {
                Image(systemName: signature.source == .phone ? "iphone" : "laptopcomputer")
                    .foregroundStyle(Brand.muted)
                Text(signature.name).lineLimit(1).foregroundStyle(Brand.ink)
            }
            .font(.callout.weight(.medium))
            Text(signature.createdAt.formatted(date: .abbreviated, time: .shortened))
                .font(.caption).foregroundStyle(Brand.muted)
        }
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}
