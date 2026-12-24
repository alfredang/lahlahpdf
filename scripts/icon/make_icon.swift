import AppKit
import ImageIO
import UniformTypeIdentifiers

// Renders the LahLah PDF icon in the LahLah family style (same paper, white disc and ember ring
// as LahLah Plan, Voice and Video), with only a PDF page in the centre.
//
// Usage (from the repo root): swift scripts/icon/make_icon.swift
// Writes every Mac size and the iPhone/iPad icon into the asset catalogs. Then run `npm run icons` in windows/.

let space = CGColorSpace(name: CGColorSpace.sRGB)!
func color(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: space, components: [r, g, b, a])!
}
let ink = color(0.11, 0.106, 0.098)
let ember = color(0.91, 0.455, 0.231)
let white = color(1, 1, 1)

/// `layer` leaves out the paper and shrinks the art into Android's adaptive-icon safe area.
func render(size: Int, rounded: Bool = true, layer: Bool = false) -> CGImage {
    let alpha: CGImageAlphaInfo = rounded || layer ? .premultipliedLast : .noneSkipLast
    let context = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
                            space: space, bitmapInfo: alpha.rawValue)!
    // Everything is drawn on a 1024 grid, origin at the bottom left.
    context.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)

    // macOS icon grid: 824pt shape centred in the 1024pt canvas.
    if rounded {
        context.addPath(CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824),
                               cornerWidth: 185, cornerHeight: 185, transform: nil))
        context.clip()
    }
    let paper = CGGradient(colorsSpace: space,
                           colors: [color(0.985, 0.978, 0.958), color(0.925, 0.912, 0.878)] as CFArray,
                           locations: [0, 1])!
    if !layer {
        context.drawLinearGradient(paper, start: CGPoint(x: 0, y: 1024), end: CGPoint(x: 1024, y: 0), options: [])
    }

    if rounded || layer {
        let shrink = layer ? 0.74 : 0.8
        context.translateBy(x: 512, y: 512)
        context.scaleBy(x: shrink, y: shrink)
        context.translateBy(x: -512, y: -512)
    }

    let centre = CGPoint(x: 512, y: 512)
    let radius: CGFloat = 390

    // The white disc with a soft shadow, then the ember ring.
    context.saveGState()
    context.setShadow(offset: CGSize(width: 0, height: -14 * CGFloat(size) / 1024),
                      blur: 40 * CGFloat(size) / 1024, color: color(0, 0, 0, 0.2))
    context.setFillColor(white)
    context.addArc(center: centre, radius: radius, startAngle: 0, endAngle: .pi * 2, clockwise: false)
    context.fillPath()
    context.restoreGState()
    context.setStrokeColor(ember)
    context.setLineWidth(52)
    context.addArc(center: centre, radius: radius - 26, startAngle: 0, endAngle: .pi * 2, clockwise: false)
    context.strokePath()

    // The page: an ink outline with an ember folded corner.
    let page = CGRect(x: 342, y: 282, width: 340, height: 460)
    let fold: CGFloat = 112, corner: CGFloat = 52
    let outline = CGMutablePath()
    outline.move(to: CGPoint(x: page.midX, y: page.minY))
    outline.addArc(tangent1End: CGPoint(x: page.maxX, y: page.minY),
                   tangent2End: CGPoint(x: page.maxX, y: page.maxY), radius: corner)
    outline.addLine(to: CGPoint(x: page.maxX, y: page.maxY - fold))
    outline.addLine(to: CGPoint(x: page.maxX - fold, y: page.maxY))
    outline.addArc(tangent1End: CGPoint(x: page.minX, y: page.maxY),
                   tangent2End: CGPoint(x: page.minX, y: page.minY), radius: corner)
    outline.addArc(tangent1End: CGPoint(x: page.minX, y: page.minY),
                   tangent2End: CGPoint(x: page.maxX, y: page.minY), radius: corner)
    outline.closeSubpath()
    let flap = CGMutablePath()
    flap.move(to: CGPoint(x: page.maxX - fold, y: page.maxY))
    flap.addLine(to: CGPoint(x: page.maxX - fold, y: page.maxY - fold))
    flap.addLine(to: CGPoint(x: page.maxX, y: page.maxY - fold))
    flap.closeSubpath()
    context.addPath(flap)
    context.setFillColor(ember)
    context.fillPath()
    context.setStrokeColor(ink)
    context.setLineWidth(34)
    context.setLineJoin(.round)
    context.addPath(outline)
    context.strokePath()
    context.addPath(flap)
    context.strokePath()

    // A line of text above and below the label.
    context.setFillColor(ink)
    for bar in [CGRect(x: 396, y: 620, width: 118, height: 36), CGRect(x: 396, y: 336, width: 232, height: 36)] {
        context.addPath(CGPath(roundedRect: bar, cornerWidth: 14, cornerHeight: 14, transform: nil))
        context.fillPath()
    }

    // The "PDF" label across the page.
    let label = CGRect(x: 282, y: 412, width: 460, height: 166)
    context.setFillColor(ember)
    context.addPath(CGPath(roundedRect: label, cornerWidth: 40, cornerHeight: 40, transform: nil))
    context.fillPath()
    let base = NSFont.systemFont(ofSize: 150, weight: .heavy)
    let font = NSFont(descriptor: base.fontDescriptor.withDesign(.rounded)!, size: 150)!
    let line = CTLineCreateWithAttributedString(NSAttributedString(
        string: "PDF", attributes: [.font: font, .foregroundColor: NSColor.white, .kern: 8]))
    let glyphs = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
    context.textPosition = CGPoint(x: label.midX - glyphs.midX, y: label.midY - glyphs.midY)
    CTLineDraw(line, context)
    return context.makeImage()!
}

func write(_ image: CGImage, to path: String) {
    let destination = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL,
                                                      UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(destination, image, nil)
    CGImageDestinationFinalize(destination)
    print("Wrote \(path)")
}

for size in [16, 32, 64, 128, 256, 512, 1024] {
    write(render(size: size), to: "LahLahPDF/Resources/Assets.xcassets/AppIcon.appiconset/icon_\(size).png")
}
// The iPhone and iPad icon is an opaque square; iOS rounds it.
write(render(size: 1024, rounded: false), to: "LahLahPDFMobile/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png")

// The Android app lives in its own project next to this one.
let android = "../../Android/lahlahpdfapp"
if FileManager.default.fileExists(atPath: android) {
    write(render(size: 432, rounded: false, layer: true), to: "\(android)/app/src/main/res/drawable-nodpi/ic_launcher_foreground.png")
    write(render(size: 512, rounded: false), to: "\(android)/store/play-icon-512.png")
}
