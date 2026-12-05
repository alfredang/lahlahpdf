import SwiftUI

/// The LahLah family look (source of truth: LahLah Voice, Apps/Shared/Brand.swift):
/// warm paper, dark ink and one ember accent. Light appearance only.
enum Brand {
    static let sand = Color(red: 0.953, green: 0.945, blue: 0.922)    // app background, sidebar
    static let panel = Color(red: 0.988, green: 0.984, blue: 0.973)   // content panels
    static let card = Color.white                                      // cards and inputs
    static let ink = Color(red: 0.11, green: 0.106, blue: 0.098)       // text, prominent buttons
    static let muted = Color(red: 0.42, green: 0.41, blue: 0.38)       // secondary text
    static let hairline = Color.black.opacity(0.08)                    // borders
    static let ember = Color(red: 0.91, green: 0.455, blue: 0.231)     // the one accent
    static let emberInk = Color(red: 0.706, green: 0.322, blue: 0.122) // ember dark enough for small text
    static let emberSoft = ember.opacity(0.12)
    static let stage = Color(red: 0.914, green: 0.902, blue: 0.867)    // around the page
    static let localBadge = Color(red: 0.90, green: 0.92, blue: 0.985)
    static let localText = Color(red: 0.25, green: 0.36, blue: 0.80)

    static let accent = ember

    static let stageNS = NSColor(srgbRed: 0.914, green: 0.902, blue: 0.867, alpha: 1)
}

extension View {
    /// A white card with a thin border, the main surface throughout the LahLah apps.
    func brandCard(cornerRadius: CGFloat = 14) -> some View {
        background(Brand.card, in: RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                    .strokeBorder(Brand.hairline)
            }
    }

    /// The family's window treatment: light appearance, ember tint.
    func brandWindow() -> some View {
        preferredColorScheme(.light)
            .tint(Brand.accent)
    }
}

/// Prominent action: ink fill, white text (as in LahLah Voice).
struct InkButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .background(Brand.ink.opacity(configuration.isPressed ? 0.8 : 1),
                        in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .opacity(isEnabled ? 1 : 0.35)
    }
}

/// Secondary action: white card with a hairline.
struct CardButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.medium))
            .foregroundStyle(Brand.ink)
            .padding(.horizontal, 14)
            .padding(.vertical, 7)
            .background(configuration.isPressed ? Brand.sand : Brand.card,
                        in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 9, style: .continuous).strokeBorder(Brand.hairline))
            .opacity(isEnabled ? 1 : 0.4)
    }
}

/// The logo: a signature inside an ember ring, as on the app icon.
struct LahLahMark: View {
    var size: CGFloat = 28

    var body: some View {
        Image(systemName: "signature")
            .font(.system(size: size * 0.42, weight: .bold))
            .foregroundStyle(Brand.ink)
            .frame(width: size, height: size)
            .background(.white, in: Circle())
            .overlay { Circle().strokeBorder(Brand.ember, lineWidth: max(1.5, size * 0.07)) }
            .accessibilityHidden(true)
    }
}

/// "LahLah PDF" wordmark with the ring logo and the "Local" badge.
struct BrandHeader: View {
    var body: some View {
        HStack(spacing: 8) {
            LahLahMark(size: 26)
            Text("LahLah PDF")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(Brand.ink)
            Text("Local")
                .font(.system(size: 10, weight: .semibold))
                .foregroundStyle(Brand.localText)
                .padding(.horizontal, 6)
                .padding(.vertical, 2)
                .background(Brand.localBadge, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
                .help("Your PDFs and signatures stay on this Mac")
        }
    }
}
