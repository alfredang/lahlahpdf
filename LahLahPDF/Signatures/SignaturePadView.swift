import SwiftUI

/// Draw a signature with the trackpad or mouse.
struct SignaturePadView: View {
    let onSave: (Signature) -> Void
    let onCancel: () -> Void

    @State private var strokes: [[CGPoint]] = []
    @State private var current: [CGPoint] = []
    @State private var name = "My signature"

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Draw your signature").font(.title2.bold()).foregroundStyle(Brand.ink)
            Text("Hold the trackpad (or mouse button) down and draw. For a smoother result, sign on your phone instead.")
                .foregroundStyle(Brand.muted)

            ZStack(alignment: .bottomLeading) {
                RoundedRectangle(cornerRadius: 14).fill(Color.white)
                Rectangle()
                    .fill(Color.gray.opacity(0.35))
                    .frame(height: 1)
                    .padding(.horizontal, 40)
                    .padding(.bottom, 60)
                Text("✕").foregroundStyle(.gray).padding(.leading, 40).padding(.bottom, 66)
                Canvas { context, _ in
                    for stroke in strokes + [current] where !stroke.isEmpty {
                        context.stroke(Self.path(stroke), with: .color(Color(nsColor: SignatureInk.defaultColor)),
                                       style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round))
                    }
                }
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 0, coordinateSpace: .local)
                        .onChanged { value in
                            let p = value.location
                            if let last = current.last, hypot(p.x - last.x, p.y - last.y) < 1 { return }
                            current.append(p)
                        }
                        .onEnded { _ in
                            if !current.isEmpty { strokes.append(current) }
                            current = []
                        }
                )
            }
            .frame(minHeight: 230)
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Brand.hairline))

            HStack {
                TextField("Name", text: $name).textFieldStyle(.roundedBorder).frame(maxWidth: 220)
                Button("Undo") { _ = strokes.popLast() }.buttonStyle(CardButtonStyle()).disabled(strokes.isEmpty)
                Button("Clear") { strokes = [] }.buttonStyle(CardButtonStyle()).disabled(strokes.isEmpty)
                Spacer()
                Button("Cancel", action: onCancel).buttonStyle(CardButtonStyle()).keyboardShortcut(.cancelAction)
                Button("Save Signature") {
                    let title = name.trimmingCharacters(in: .whitespaces)
                    if let sig = Signature.make(name: title.isEmpty ? "My signature" : title,
                                                source: .mac, rawStrokes: strokes) {
                        onSave(sig)
                    }
                }
                .buttonStyle(InkButtonStyle())
                .keyboardShortcut(.defaultAction)
                .disabled(strokes.isEmpty)
            }
        }
        .padding(20)
    }

    static func path(_ pts: [CGPoint]) -> Path {
        var path = Path()
        guard let first = pts.first else { return path }
        path.move(to: first)
        if pts.count == 1 {
            path.addLine(to: CGPoint(x: first.x + 0.5, y: first.y))
            return path
        }
        for i in 1..<pts.count - 1 {
            let mid = CGPoint(x: (pts[i].x + pts[i + 1].x) / 2, y: (pts[i].y + pts[i + 1].y) / 2)
            path.addQuadCurve(to: mid, control: pts[i])
        }
        path.addLine(to: pts[pts.count - 1])
        return path
    }
}
