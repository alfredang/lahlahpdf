// End-to-end run of the real app (unpackaged Electron) driven by Playwright: opens a PDF, draws,
// highlights, adds text, signs (drawn and from a phone over HTTP), edits pages, saves, flattens,
// combines and prints. Native dialogs are replaced in the main process; nothing touches the real
// mouse or the user's settings folder.
//   npm run e2e            (screenshots go to $LAHLAH_PDF_E2E_OUT or a temp folder)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument, PDFName, StandardFonts, degrees } from "pdf-lib";
import { _electron as electron } from "playwright-core";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "lahlah-e2e-"));
const shots = process.env.LAHLAH_PDF_E2E_OUT || path.join(work, "shots");
fs.mkdirSync(shots, { recursive: true });

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}`);
  if (!ok) failures++;
};

async function samplePdf(file, title, pages = 4) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const b = await d.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= pages; i++) {
    const pg = d.addPage([595, 842]);
    pg.drawText(title, { x: 72, y: 770, size: 22, font: b });
    let y = 720;
    for (let k = 0; k < 10; k++) {
      pg.drawText(`Clause ${i}.${k + 1}: the supplier will deliver the services in the schedule.`, { x: 72, y, size: 12, font: f });
      y -= 26;
    }
    if (i === 3) pg.setRotation(degrees(90));
  }
  fs.writeFileSync(file, await d.save());
}

async function annots(file) {
  const doc = await PDFDocument.load(fs.readFileSync(file));
  return doc.getPages().map((p) => (p.node.Annots()?.asArray() ?? []).map((r) => doc.context.lookup(r).lookup(PDFName.of("Subtype")).asString()));
}

const agreement = path.join(work, "Agreement.pdf");
const second = path.join(work, "Second.pdf");
await samplePdf(agreement, "Service Agreement");
await samplePdf(second, "Second File", 2);

const env = { ...process.env, LAHLAH_PDF_USER_DATA: path.join(work, "userdata") };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [root, agreement], cwd: root, env });

// Replace native dialogs: each test step queues the answer it needs.
await app.evaluate(({ app: eapp, dialog, webContents }) => {
  globalThis.__answers = [];
  dialog.showSaveDialog = async () => globalThis.__answers.shift() ?? { canceled: true };
  dialog.showOpenDialog = async () => globalThis.__answers.shift() ?? { canceled: true, filePaths: [] };
  globalThis.__printed = [];
  // Replace printing on every page, including windows created after this runs: never open the OS print dialog.
  const stub = (wc) => {
    wc.print = (_o, cb) => {
      wc.executeJavaScript("document.querySelectorAll('#print-root img').length").then((n) => {
        globalThis.__printed.push(n);
        cb(true);
      });
    };
  };
  webContents.getAllWebContents().forEach(stub);
  eapp.on("web-contents-created", (_e, wc) => stub(wc));
});
const answer = (a) => app.evaluate((_e, a) => globalThis.__answers.push(a), a);

const win = await app.firstWindow();
await win.waitForSelector('.page[data-page="0"] canvas', { timeout: 20000 });
await win.waitForSelector('.page[data-page="0"] .textLayer span');
const shot = (name) => win.screenshot({ path: path.join(shots, `${name}.png`) });
const page0 = win.locator('.page[data-page="0"]');
const annCount = () => win.locator('.page[data-page="0"] .ann').count();
const box0 = async () => page0.boundingBox();

check((await win.locator(".thumb").count()) === 4, "opens a 4-page PDF with 4 thumbnails");
check((await win.title()).includes("Agreement.pdf"), "window title names the file");

// Draw
await win.click('button[title="Draw freehand"]');
let b = await box0();
await win.mouse.move(b.x + 120, b.y + 600);
await win.mouse.down();
for (let i = 1; i <= 20; i++) await win.mouse.move(b.x + 120 + i * 8, b.y + 600 + Math.sin(i / 2) * 20);
await win.mouse.up();
check((await annCount()) === 1, "Draw: a freehand stroke becomes an annotation");

// Highlight: select a line of text
await win.click('button[title="Highlight text"]');
const span = win.locator('.page[data-page="0"] .textLayer span').nth(1);
const sb = await span.boundingBox();
await win.mouse.move(sb.x + 2, sb.y + sb.height / 2);
await win.mouse.down();
await win.mouse.move(sb.x + sb.width * 0.6, sb.y + sb.height / 2, { steps: 8 });
await win.mouse.up();
await win.waitForTimeout(200);
check((await annCount()) === 2, "Highlight: selecting text adds a highlight");

// Text
await win.click('button[title="Add text"]');
b = await box0();
await win.mouse.click(b.x + 100, b.y + 120);
await win.waitForSelector(".sheet textarea");
await win.fill(".sheet textarea", "Approved by LahLah");
await win.click('.sheet button:has-text("OK")');
await win.waitForTimeout(150);
check((await win.locator('.page[data-page="0"] .ann text').textContent())?.includes("Approved by LahLah"), "Text: a text box shows its text");

// Sign: draw a signature in the library, then place it
await win.click("button.sign-btn");
await win.click('button:has-text("Draw on This Computer")');
const pad = await win.locator(".pad canvas").boundingBox();
await win.mouse.move(pad.x + 60, pad.y + 150);
await win.mouse.down();
for (let i = 1; i <= 30; i++) await win.mouse.move(pad.x + 60 + i * 12, pad.y + 150 - Math.abs(Math.sin(i / 3)) * 70);
await win.mouse.up();
await win.fill('.sheet input[placeholder="My signature"]', "E2E Signature");
await win.click('button:has-text("Save and Place")');
check((await win.locator(".hint").textContent())?.includes("place your signature"), "Sign: the hint asks where to place it");
b = await box0();
await win.mouse.move(b.x + b.width * 0.6, b.y + 520);
await win.mouse.click(b.x + b.width * 0.6, b.y + 520);
await win.waitForTimeout(150);
check((await annCount()) === 4, "Sign: the signature is placed on the page");
check((await win.locator(".statusbar").textContent())?.includes("Signature placed"), "Sign: status confirms placement");
await shot("1-annotated");

// Move the selected signature
const selBefore = await win.locator(".selection rect").boundingBox();
await win.mouse.move(selBefore.x + selBefore.width / 2, selBefore.y + selBefore.height / 2);
await win.mouse.down();
await win.mouse.move(selBefore.x + selBefore.width / 2 - 80, selBefore.y + selBefore.height / 2 - 40, { steps: 6 });
await win.mouse.up();
const selAfter = await win.locator(".selection rect").boundingBox();
check(Math.abs(selAfter.x - (selBefore.x - 80)) < 3 && Math.abs(selAfter.y - (selBefore.y - 40)) < 3, "Move: dragging moves the signature");
// Resize from the corner dot
const dot = await win.locator(".selection circle").boundingBox();
await win.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
await win.mouse.down();
await win.mouse.move(dot.x + dot.width / 2 + 60, dot.y + dot.height / 2 + 20, { steps: 6 });
await win.mouse.up();
const selResized = await win.locator(".selection rect").boundingBox();
check(selResized.width > selAfter.width + 40, "Resize: the corner dot makes the signature bigger");

// Undo / redo
await win.click('button[title="Undo (Ctrl+Z)"]');
const selUndone = await win.locator(".selection rect").boundingBox();
check(Math.abs(selUndone.width - selAfter.width) < 2, "Undo: reverses the resize");
await win.click('button[title="Redo (Ctrl+Y)"]');

// Save As
const saved = path.join(work, "Agreement signed.pdf");
await answer({ canceled: false, filePath: saved });
await win.click('button[title="Save, export a flattened copy, or print"]');
await win.click('.menu-item:has-text("Save As…")');
await win.waitForTimeout(800);
check(fs.existsSync(saved), "Save As writes the file");
if (fs.existsSync(saved)) {
  const a = await annots(saved);
  check(JSON.stringify(a[0].sort()) === JSON.stringify(["/FreeText", "/Highlight", "/Ink", "/Ink"]), `Saved file has the page-1 annotations (${a[0].join(" ")})`);
}
check(!(await win.title()).includes("edited"), "Title is clean after saving");

// Flattened copy
const flat = path.join(work, "Agreement (signed, flattened).pdf");
await answer({ canceled: false, filePath: flat });
await win.click('button[title="Save, export a flattened copy, or print"]');
await win.click('.menu-item:has-text("Export Flattened Copy")');
await win.waitForTimeout(800);
check(fs.existsSync(flat) && (await annots(flat)).every((p) => p.length === 0), "Flattened copy has no annotations left");

// Pages: rotate, insert blank, delete, reorder
await win.click(".thumb >> nth=0");
await win.click('.sidebar-bar button[title="Rotate right"]');
await win.waitForFunction(() => !document.querySelector(".busy"));
await win.waitForTimeout(300);
const pb = await page0.boundingBox();
check(pb.width > pb.height, "Rotate: page 1 turns landscape");
await win.click('.sidebar-bar button[title="Rotate left"]');
await win.waitForFunction(() => !document.querySelector(".busy"));
await win.click('.sidebar-bar button[title="Insert pages"]');
await win.click('.menu-item:has-text("Blank Page After")');
await win.waitForFunction(() => document.querySelectorAll(".thumb").length === 5);
check(true, "Insert: a blank page is added");
await win.click('.sidebar-bar button[title="Delete page"]');
await win.waitForFunction(() => document.querySelectorAll(".thumb").length === 4);
check(true, "Delete: the page is removed");
await win.locator(".thumb").nth(0).dragTo(win.locator(".thumb").nth(2));
await win.waitForTimeout(800);
check((await win.locator('.page[data-page="2"] .ann').count()) === 4, "Reorder: page 1 and its annotations move to position 3");
await win.click('button[title="Undo (Ctrl+Z)"]');
await win.waitForTimeout(600);
check((await annCount()) === 4, "Undo: the page order comes back");

// Search
await win.fill('.search input', "Clause 2.3");
await win.press(".search input", "Enter");
await win.waitForSelector(".hit.current");
check((await win.locator(".statusbar").textContent())?.includes("1 of 1 matches"), "Find: one match for Clause 2.3");

// Phone signing over HTTP
await win.click("button.sign-btn");
await win.click('button:has-text("Sign With Phone")');
await win.waitForSelector(".phone .url");
const url = (await win.locator(".phone .url").textContent()).trim();
check(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/sign\/[0-9a-f]{32}$/.test(url), `Phone: QR link is a LAN address with a token (${url.replace(/[0-9a-f]{32}$/, "…")})`);
check((await win.locator(".phone img.qr").getAttribute("src"))?.startsWith("data:image/png"), "Phone: QR code image is shown");
const get = await fetch(url);
check(get.status === 200 && (await get.text()).includes("Use Signature"), "Phone: the drawing page loads from the computer");
const post = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ width: 340, height: 200, strokes: [[[20, 120], [60, 60], [100, 130], [140, 70], [180, 120], [220, 80]], [[30, 150], [230, 150]]] }) });
check(post.status === 200, "Phone: posting the strokes is accepted");
await win.waitForSelector(".hint");
check((await win.locator(".hint").textContent())?.includes("place your signature"), "Phone: the phone signature is ready to place");
// Search scrolled away from page 1: place on whichever page is under the middle of the viewer.
const allAnns = () => win.locator(".page .ann").count();
const before = await allAnns();
const vb = await win.locator(".viewer").boundingBox();
await win.mouse.click(vb.x + vb.width * 0.5, vb.y + vb.height * 0.5);
await win.waitForTimeout(200);
check((await allAnns()) === before + 1, "Phone: the phone signature is placed");
const after = await fetch(url).then((r) => r.status, () => "closed");
check(after !== 200, `Phone: the link stops working after use (${after})`);
await shot("2-phone-signed");

// Saved signatures are listed
await win.click("button.sign-btn");
await win.waitForSelector(".sig-card");
check((await win.locator(".sig-card").count()) === 2, "Library: both signatures are saved");
await shot("3-library");
await win.keyboard.press("Escape");

// Print (the print call itself is replaced)
await win.click('button[title="Save, export a flattened copy, or print"]');
await win.click('.menu-item:has-text("Print")');
let printed = [];
for (let i = 0; i < 60 && !printed.length; i++) {
  await win.waitForTimeout(250);
  printed = await app.evaluate(() => globalThis.__printed);
}
check(printed[0] === 4, `Print: all 4 pages are rendered for printing (${printed[0]}; status: ${(await win.locator(".statusbar").textContent())?.trim()})`);

// Combine
const combined = path.join(work, "Combined.pdf");
await win.click('button[title^="Combine several PDFs"]');
await answer({ canceled: false, filePaths: [saved, second] });
await win.click('button:has-text("Add Files")');
await win.waitForSelector(".combine-item >> nth=1");
await answer({ canceled: false, filePath: combined });
await win.click('button:has-text("Combine & Save")');
await win.waitForTimeout(1500);
const merged = fs.existsSync(combined) ? await PDFDocument.load(fs.readFileSync(combined)) : null;
check(merged?.getPageCount() === 6, "Combine: 4 + 2 pages saved as one PDF");
check(app.windows().length === 2, "Combine: the result opens in a new window");
await shot("4-after-combine");

// Locked (encrypted) PDF opens read-only? Not covered here: pdf-lib cannot write encrypted files for a fixture.

await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy()));
await app.close().catch(() => {});
console.log(`\nScreenshots: ${shots}`);
console.log(failures ? `${failures} check(s) failed` : "All checks passed");
process.exit(failures ? 1 : 0);
