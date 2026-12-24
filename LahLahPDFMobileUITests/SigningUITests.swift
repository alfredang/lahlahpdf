import UIKit
import XCTest

final class SigningUITests: XCTestCase {
    private func shot(_ app: XCUIApplication, _ name: String) {
        let attachment = XCTAttachment(screenshot: app.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    @MainActor
    func testDrawAndPlaceSignature() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchArguments = ["-uiTestReset"]
        app.launch()

        let card = app.staticTexts["Sample Agreement"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 20))
        shot(app, "1-library")
        card.tap()

        let canvas = app.otherElements["pdfCanvas"].firstMatch
        XCTAssertTrue(app.buttons["Sign"].waitForExistence(timeout: 10))
        sleep(2)

        // Highlight a line by dragging across it.
        // Tap the button's corner, not its icon: the whole button must take taps.
        app.buttons["Highlight"].coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.06)).tap()
        XCTAssertTrue(app.staticTexts["Drag across text to highlight it"].waitForExistence(timeout: 10), "the tool is on")
        let page = canvas.exists ? canvas : app.windows.firstMatch
        page.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.30)).press(forDuration: 0.05, thenDragTo: page.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.34)))
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "the highlight was added")
        app.buttons["Done"].firstMatch.tap()

        // Where the signature line is on screen.
        let spot = UIDevice.current.userInterfaceIdiom == .pad ? CGVector(dx: 0.3, dy: 0.92) : CGVector(dx: 0.3, dy: 0.63)
        app.buttons["Sign"].tap()
        let start = app.buttons["Draw Signature"]
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        start.tap()
        let pad = app.descendants(matching: .any)["signaturePad"].firstMatch
        XCTAssertTrue(pad.waitForExistence(timeout: 10))
        func at(_ x: Double, _ y: Double) -> XCUICoordinate { pad.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        for (from, to) in [((0.15, 0.7), (0.3, 0.25)), ((0.3, 0.25), (0.4, 0.7)), ((0.4, 0.7), (0.55, 0.4)), ((0.55, 0.4), (0.62, 0.68)), ((0.62, 0.68), (0.85, 0.5))] {
            at(from.0, from.1).press(forDuration: 0.02, thenDragTo: at(to.0, to.1))
        }
        shot(app, "2-signature-pad")
        app.buttons["Save"].tap()

        XCTAssertTrue(app.staticTexts["Tap where your signature should go"].waitForExistence(timeout: 10))
        sleep(1)
        page.coordinate(withNormalizedOffset: spot).tap()
        XCTAssertTrue(app.buttons["Delete"].waitForExistence(timeout: 10), "the placed signature is selected")
        sleep(1)
        shot(app, "3-signed")
        app.buttons["Done"].firstMatch.tap()

        app.buttons["More"].tap()
        app.buttons["Pages"].tap()
        XCTAssertTrue(app.staticTexts["Page 2"].waitForExistence(timeout: 10))
        sleep(1)
        shot(app, "4-pages")
        app.buttons["Done"].firstMatch.tap()

        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["Combine"].waitForExistence(timeout: 10))
        app.buttons["Signatures"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["My signature"].waitForExistence(timeout: 10))
        app.buttons["About"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Tertiary Infotech Academy Pte Ltd"].waitForExistence(timeout: 10))
    }
}
