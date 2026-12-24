import SwiftUI

struct FeedbackView: View {
    @Environment(\.openURL) private var openURL
    @State private var title = ""
    @State private var message = ""

    private var isEmpty: Bool {
        (title + message).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        Form {
            Section {
                TextField("Title", text: $title)
                TextField("Message", text: $message, axis: .vertical).lineLimit(5...10)
            } header: {
                Text("We'd love your feedback")
            } footer: {
                Text("Opens WhatsApp with your message ready to send. Your documents are never attached.")
            }
            Section {
                Button("Send via WhatsApp", systemImage: "paperplane.fill", action: send).disabled(isEmpty)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Brand.sand)
        .navigationTitle("Feedback")
    }

    private func send() {
        let heading = title.trimmingCharacters(in: .whitespacesAndNewlines)
        var parts = heading.isEmpty ? [] : ["*\(heading)*"]
        parts.append(message.trimmingCharacters(in: .whitespacesAndNewlines))
        var link = URLComponents(string: "https://wa.me/6588666375")!
        link.queryItems = [URLQueryItem(name: "text", value: parts.joined(separator: "\n"))]
        if let url = link.url { openURL(url) }
    }
}

struct AboutView: View {
    private var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] ?? "") (\(info?["CFBundleVersion"] ?? ""))"
    }

    var body: some View {
        Form {
            Section {
                HStack(spacing: 14) {
                    LahLahMark(size: 48)
                    VStack(alignment: .leading, spacing: 3) {
                        Text("LahLah PDF").font(.title3.bold())
                        Text("Read, edit, combine and sign PDFs.").foregroundStyle(Brand.muted)
                    }
                }
                Text("Your PDFs and signatures stay on this device. There is no account, and nothing is uploaded.")
                    .foregroundStyle(Brand.muted)
            }
            Section("Developer") {
                Text("Tertiary Infotech Academy Pte Ltd")
                Link("tertiaryinfotech.com", destination: URL(string: "https://www.tertiaryinfotech.com")!)
            }
            Section {
                Link("Privacy Policy", destination: URL(string: "https://www.tertiaryinfotech.com/privacy")!)
                Link("Terms", destination: URL(string: "https://www.tertiaryinfotech.com/terms")!)
                LabeledContent("Version", value: version)
            }
        }
        .scrollContentBackground(.hidden)
        .background(Brand.sand)
        .navigationTitle("About")
    }
}
