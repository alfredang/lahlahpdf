import SwiftUI

struct TextAnnotationSheet: View {
    let request: TextRequest
    let onCommit: (String, CGFloat, NSColor) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var text: String
    @State private var fontSize: CGFloat
    @State private var color: Color

    init(request: TextRequest, onCommit: @escaping (String, CGFloat, NSColor) -> Void) {
        self.request = request
        self.onCommit = onCommit
        _text = State(initialValue: request.text)
        _fontSize = State(initialValue: request.fontSize)
        _color = State(initialValue: Color(nsColor: request.color))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(request.title).font(.title3.bold()).foregroundStyle(Brand.ink)
            if request.isReplace {
                Text("The selected words will be covered with white and your text placed on top. This works best on a plain white background.")
                    .font(.callout)
                    .foregroundStyle(Brand.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            TextEditor(text: $text)
                .font(.system(size: 14))
                .frame(minHeight: 110)
                .scrollContentBackground(.hidden)
                .padding(6)
                .brandCard(cornerRadius: 10)

            if !request.isNote {
                HStack(spacing: 16) {
                    Stepper(value: $fontSize, in: 6...96, step: 1) {
                        Text("Size \(Int(fontSize)) pt").monospacedDigit()
                    }
                    ColorPicker("Colour", selection: $color, supportsOpacity: false)
                }
            }

            HStack {
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(CardButtonStyle())
                    .keyboardShortcut(.cancelAction)
                Button("OK") {
                    onCommit(text, fontSize, NSColor(color))
                    dismiss()
                }
                .keyboardShortcut(.return, modifiers: .command)
                .buttonStyle(InkButtonStyle())
                .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(20)
        .frame(width: 440)
        .background(Brand.panel)
    }
}
