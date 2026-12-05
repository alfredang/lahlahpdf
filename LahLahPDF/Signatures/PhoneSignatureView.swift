import SwiftUI

/// Shows a QR code; the phone scans it, the user signs with a finger, and the
/// signature arrives here over the local network.
struct PhoneSignatureView: View {
    let onSave: (Signature) -> Void
    let onCancel: () -> Void

    private enum Status: Equatable {
        case starting, waiting, phoneConnected
        case failed(String)
    }

    @State private var server = PhoneSignatureServer()
    @State private var url: URL?
    @State private var status: Status = .starting
    @State private var name = "Phone signature"

    var body: some View {
        VStack(spacing: 14) {
            LahLahMark(size: 34)
            Text("Sign with your phone").font(.title2.bold()).foregroundStyle(Brand.ink)
            Text("Point your phone's camera at this code and open the link. Your phone must be on the same Wi‑Fi network as this Mac.")
                .multilineTextAlignment(.center)
                .foregroundStyle(Brand.muted)
                .frame(maxWidth: 440)

            ZStack {
                Color.clear.frame(width: 250, height: 250).brandCard(cornerRadius: 16)
                if let url, let image = QRCode.cgImage(for: url.absoluteString) {
                    Image(decorative: image, scale: 1)
                        .interpolation(.none)
                        .resizable()
                        .frame(width: 220, height: 220)
                } else if case .failed = status {
                    Image(systemName: "wifi.exclamationmark").font(.system(size: 48)).foregroundStyle(.secondary)
                } else {
                    ProgressView()
                }
            }
            .shadow(color: .black.opacity(0.06), radius: 10, y: 3)

            if let url {
                Text(url.absoluteString)
                    .font(.caption.monospaced())
                    .foregroundStyle(Brand.muted)
                    .textSelection(.enabled)
            }

            statusLine.frame(minHeight: 22)

            HStack {
                TextField("Name for this signature", text: $name).textFieldStyle(.roundedBorder).frame(maxWidth: 240)
                Spacer()
                Button("Cancel", action: onCancel).buttonStyle(CardButtonStyle()).keyboardShortcut(.cancelAction)
            }
            .frame(maxWidth: 460)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear(perform: start)
        .onDisappear { server.stop() }
    }

    @ViewBuilder private var statusLine: some View {
        switch status {
        case .starting:
            Label("Starting…", systemImage: "hourglass").foregroundStyle(Brand.muted)
        case .waiting:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Waiting for your phone…").foregroundStyle(Brand.muted)
            }
        case .phoneConnected:
            HStack(spacing: 8) {
                ProgressView().controlSize(.small)
                Text("Phone connected. Sign on your phone, then tap “Use Signature”.")
            }
            .foregroundStyle(Brand.emberInk)
        case .failed(let message):
            Label(message, systemImage: "exclamationmark.triangle.fill")
                .foregroundStyle(.red)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 460)
        }
    }

    private func start() {
        server.onPageOpened = { status = .phoneConnected }
        server.onSignature = { strokes in
            let title = name.trimmingCharacters(in: .whitespaces)
            if let signature = Signature.make(name: title.isEmpty ? "Phone signature" : title,
                                              source: .phone, rawStrokes: strokes) {
                server.stop()
                onSave(signature)
            }
        }
        server.start { result in
            switch result {
            case .success(let link):
                url = link
                status = .waiting
            case .failure(let error):
                status = .failed(error.localizedDescription)
            }
        }
    }
}
