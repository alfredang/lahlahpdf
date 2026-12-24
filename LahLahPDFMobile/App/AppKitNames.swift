import UIKit

// The Mac app's document, geometry and signature code is shared with this target. These names
// let that code compile unchanged on iOS.
typealias NSColor = UIColor
typealias NSFont = UIFont
typealias NSBezierPath = UIBezierPath

extension UIColor {
    convenience init(srgbRed red: CGFloat, green: CGFloat, blue: CGFloat, alpha: CGFloat) {
        self.init(red: red, green: green, blue: blue, alpha: alpha)
    }
}

extension UIBezierPath {
    func line(to point: CGPoint) { addLine(to: point) }
}
