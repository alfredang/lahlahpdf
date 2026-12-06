// Writes sample saved and flattened PDFs, one file per page, for checking by eye in other viewers.
// Runs only when LAHLAH_PDF_VISUAL_OUT names a folder:
//   LAHLAH_PDF_VISUAL_OUT=/tmp/vis npx vitest run tests/visual.test.ts
//   (macOS) for f in /tmp/vis/*.pdf; do qlmanage -t -s 900 -o /tmp/vis "$f"; done
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { it } from "vitest";
import { textBounds, textSize } from "../shared/geometry";
import { exportPdf, importPdf } from "../shared/pdfio";
import { makeSignature, signatureInk } from "../shared/signature";
import type { Ann } from "../shared/types";
import { samplePdf } from "./pdfio.test";

const out = process.env.LAHLAH_PDF_VISUAL_OUT;

it.skipIf(!out)("writes visual samples", async () => {
  const l = await importPdf(await samplePdf());
  const [p1, p2] = l.pages.map((p) => p.id);
  const sig = makeSignature("A", "pc", [[[10, 50], [30, 20], [50, 60], [70, 25], [90, 55]], [[20, 70], [80, 72]]])!;
  const t1 = textSize("Hello upright\nSecond line", 14);
  const t2 = textSize("Rotated page text", 14);
  const anns: Ann[] = [
    { id: "i1", kind: "ink", page: p1, color: [1, 0.23, 0.19], paths: [[[100, 100], [150, 140], [200, 110], [260, 160]]], width: 3, opacity: 1, signature: false },
    { id: "h1", kind: "highlight", page: p1, color: [1, 0.86, 0.1], quads: [[[70, 778], [330, 778], [70, 755], [330, 755]]], opacity: 0.55 },
    { id: "s1", kind: "strikeout", page: p1, color: [0, 0, 1], quads: [[[70, 778], [200, 778], [70, 755], [200, 755]]], opacity: 1 },
    { id: "t1", kind: "text", page: p1, color: [0, 0, 0], box: textBounds(t1.w, t1.h, [72, 650], 0), text: "Hello upright\nSecond line", size: 14, rotation: 0 },
    { id: "n1", kind: "note", page: p1, color: [1, 0.84, 0.2], box: { x: 400, y: 600, w: 22, h: 22 }, text: "A note" },
    { id: "r1", kind: "rect", page: p1, color: [0.2, 0.4, 0.9], box: { x: 300, y: 300, w: 150, h: 80 }, width: 2, fill: null, whiteout: false },
    { id: "w1", kind: "rect", page: p1, color: [1, 1, 1], box: { x: 230, y: 753, w: 120, h: 28 }, width: 0, fill: [1, 1, 1], whiteout: true },
    signatureInk(sig, p1, [300, 200], 180, 0, l.pages[0].view),
    { id: "t2", kind: "text", page: p2, color: [0.7, 0, 0], box: textBounds(t2.w, t2.h, [400, 100], 90), text: "Rotated page text", size: 14, rotation: 90 },
    signatureInk(sig, p2, [300, 400], 180, 90, l.pages[1].view),
  ];
  fs.mkdirSync(out!, { recursive: true });
  const files = { saved: await exportPdf(l.base, l.pages, anns), flat: await exportPdf(l.base, l.pages, anns, { flatten: true }) };
  for (const [name, bytes] of Object.entries(files)) {
    const src = await PDFDocument.load(bytes);
    for (const i of [0, 1]) {
      const d = await PDFDocument.create();
      const [c] = await d.copyPages(src, [i]);
      d.addPage(c);
      fs.writeFileSync(path.join(out!, `${name}-p${i + 1}.pdf`), await d.save());
    }
  }
});
