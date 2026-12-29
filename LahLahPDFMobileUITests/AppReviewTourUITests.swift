import UIKit
import XCTest

/// Walks through the whole app at a pace people can follow, for the screen recording App Review
/// asks for (Guideline 2.1, Information Needed). It only ever shows the app's own sample
/// agreement: no share sheet and no Files picker, which would show the owner's contacts and files.
///
/// It clears the app's library first, so it only runs when asked for:
/// `TEST_RUNNER_APP_REVIEW_TOUR=1 xcodebuild test -only-testing:LahLahPDFMobileUITests/AppReviewTourUITests …`
final class AppReviewTourUITests: XCTestCase {
    private func pause(_ seconds: Double = 1.2) { Thread.sleep(forTimeInterval: seconds) }

    @MainActor
    func testTour() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["APP_REVIEW_TOUR"] == "1", "only for the App Review recording")
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["-uiTestReset"]
        XCUIDevice.shared.press(.home)
        pause(2)

        // Launch, then the library with its sample agreement.
        app.launch()
        let card = app.staticTexts["Sample Agreement"].firstMatch
        XCTAssertTrue(card.waitForExistence(timeout: 30))
        pause(3)
        card.tap()
        XCTAssertTrue(app.buttons["Sign"].waitForExistence(timeout: 15))
        pause(2.5)

        let canvas = app.otherElements["pdfCanvas"].firstMatch
        let page = canvas.exists ? canvas : app.windows.firstMatch
        func on(_ x: Double, _ y: Double) -> XCUICoordinate { page.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        // A device that is picked up mid-run rotates, which spoils the recording and moves the signature line.
        func checkUpright() {
            let frame = app.windows.firstMatch.frame
            XCTAssertLessThan(frame.width, frame.height, "the device turned sideways: turn on Rotation Lock in portrait")
        }
        checkUpright()

        // Highlight a line.
        app.buttons["Highlight"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Drag across text to highlight it"].waitForExistence(timeout: 10))
        pause()
        on(0.15, 0.30).press(forDuration: 0.1, thenDragTo: on(0.8, 0.34))
        XCTAssertTrue(app.buttons["Undo"].isEnabled, "the highlight was added")
        pause()
        app.buttons["Done"].firstMatch.tap()
        pause()

        // Add a text box.
        app.buttons["Text"].firstMatch.tap()
        pause()
        on(0.3, isPad ? 0.6 : 0.52).tap()
        let field = app.descendants(matching: .any).matching(NSPredicate(format: "placeholderValue == 'Text'")).firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        pause()
        field.typeText("Approved")
        pause()
        app.buttons["OK"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Delete"].firstMatch.waitForExistence(timeout: 10) || app.buttons["Done"].firstMatch.exists)
        pause(1.5)
        if app.buttons["Done"].firstMatch.exists { app.buttons["Done"].firstMatch.tap() }
        pause()

        // Draw a signature and place it on the signature line.
        checkUpright()
        app.buttons["Sign"].firstMatch.tap()
        let start = app.buttons["Draw Signature"]
        XCTAssertTrue(start.waitForExistence(timeout: 10))
        pause(1.5)
        start.tap()
        let pad = app.descendants(matching: .any)["signaturePad"].firstMatch
        XCTAssertTrue(pad.waitForExistence(timeout: 10))
        pause()
        func at(_ x: Double, _ y: Double) -> XCUICoordinate { pad.coordinate(withNormalizedOffset: CGVector(dx: x, dy: y)) }
        for (from, to) in [((0.15, 0.7), (0.3, 0.25)), ((0.3, 0.25), (0.4, 0.7)), ((0.4, 0.7), (0.55, 0.4)), ((0.55, 0.4), (0.62, 0.68)), ((0.62, 0.68), (0.85, 0.5))] {
            at(from.0, from.1).press(forDuration: 0.02, thenDragTo: at(to.0, to.1))
        }
        pause()
        app.buttons["Save"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Tap where your signature should go"].waitForExistence(timeout: 10))
        pause(1.5)
        checkUpright()
        on(0.3, isPad ? 0.92 : 0.63).tap()
        XCTAssertTrue(app.buttons["Delete"].waitForExistence(timeout: 10), "the placed signature is selected")
        pause(2)
        app.buttons["Done"].firstMatch.tap()
        pause()

        // Find a word.
        app.buttons["More"].firstMatch.tap()
        pause()
        app.buttons["Find"].firstMatch.tap()
        let find = app.textFields["Find in PDF"]
        XCTAssertTrue(find.waitForExistence(timeout: 10))
        find.tap()
        find.typeText("agreement\n")
        pause(2)
        app.buttons["Close"].firstMatch.tap()
        pause()

        // Pages: rotate one and put it back.
        app.buttons["More"].firstMatch.tap()
        pause()
        app.buttons["Pages"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Page 2"].waitForExistence(timeout: 10))
        pause(1.5)
        for turn in ["Rotate Right", "Rotate Left"] {
            // On a device the menu can close again right after it opens, so open it up to three times.
            let item = app.buttons[turn].firstMatch
            for _ in 0..<3 where !item.isHittable {
                app.buttons["Page 2 options"].firstMatch.tap()
                _ = item.waitForExistence(timeout: 3)
                pause()
            }
            XCTAssertTrue(item.isHittable, "the page menu is open")
            item.tap()
            pause(1.5)
        }
        app.buttons["Done"].firstMatch.tap()
        pause()

        // Back to the library, then combine two PDFs.
        app.navigationBars.buttons.firstMatch.tap()
        XCTAssertTrue(app.buttons["Combine"].waitForExistence(timeout: 10))
        pause(1.5)
        app.buttons["Combine"].firstMatch.tap()
        let add = app.collectionViews.buttons["Sample Agreement"].firstMatch
        XCTAssertTrue(add.waitForExistence(timeout: 10))
        pause()
        add.tap()
        pause()
        add.tap()
        pause(1.5)
        app.navigationBars["Combine PDFs"].buttons["Combine"].tap()
        XCTAssertTrue(app.navigationBars["Combined"].waitForExistence(timeout: 15), "the combined PDF opened")
        pause(2.5)
        app.navigationBars.buttons.firstMatch.tap()
        pause(1.5)

        // The other tabs.
        app.buttons["Signatures"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["My signature"].waitForExistence(timeout: 10))
        pause(2)
        app.buttons["Feedback"].firstMatch.tap()
        pause(2)
        app.buttons["About"].firstMatch.tap()
        XCTAssertTrue(app.staticTexts["Tertiary Infotech Academy Pte Ltd"].waitForExistence(timeout: 10))
        pause(3)
    }
}
