import { PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts, degrees } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { annBox, refitText, screenTopLeft, textBounds, textSize, translate } from "../shared/geometry";
import { deletePage, exportPage, exportPdf, flattenedName, importPdf, insertBlankPage, insertPdf, mergePdfs, movePages, rotatePage } from "../shared/pdfio";
import { makeSignature, parseSignature, signatureInk } from "../shared/signature";
import type { Ann, InkAnn, Pt, TextAnn } from "../shared/types";
import { SIGNATURE_MARKER } from "../shared/types";

/** A three-page PDF with real text; page 2 is rotated 90°, page 3 has a link. */
export async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i++) {
    const p = doc.addPage([595, 842]);
    p.drawText(`Page ${i}: the quick brown fox`, { x: 72, y: 760, size: 18, font });
    if (i === 2) p.setRotation(degrees(90));
  }
  const page3 = doc.getPage(2);
  const link = doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [72, 700, 200, 720], A: { S: "URI", URI: "https://example.com" } } as never));
  page3.node.addAnnot(link);
  doc.setTitle("Sample");
  return doc.save();
}

function sampleAnns(pageIds: string[]): Ann[] {
  const [p1, p2] = pageIds;
  return [
    { id: "i1", kind: "ink", page: p1, color: [1, 0, 0], paths: [[[100, 100], [150, 140], [200, 110]]], width: 2, opacity: 1, signature: false },
    { id: "h1", kind: "highlight", page: p1, color: [1, 0.86, 0.1], quads: [[[72, 780], [300, 780], [72, 755], [300, 755]]], opacity: 0.55 },
    { id: "u1", kind: "underline", page: p1, color: [0, 0, 1], quads: [[[72, 780], [300, 780], [72, 755], [300, 755]]], opacity: 1 },
    { id: "t1", kind: "text", page: p2, color: [0, 0, 0], box: { x: 300, y: 300, w: 30, h: 120 }, text: "Hello world", size: 14, rotation: 90 },
    { id: "n1", kind: "note", page: p1, color: [1, 0.84, 0.2], box: { x: 400, y: 600, w: 22, h: 22 }, text: "A note" },
    { id: "r1", kind: "rect", page: p1, color: [1, 1, 1], box: { x: 70, y: 750, w: 100, h: 30 }, width: 0, fill: [1, 1, 1], whiteout: true },
  ];
}

async function annotSubtypes(bytes: Uint8Array): Promise<string[][]> {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const list = p.node.Annots();
    if (!list) return [];
    return list.asArray().map((r) => {
      const d = doc.context.lookup(r) as PDFDict;
      return (d.lookup(PDFName.of("Subtype")) as PDFName).asString();
    });
  });
}

describe("pdfio", () => {
  it("opens a PDF, keeps links in the base and finds no editable annotations", async () => {
    const loaded = await importPdf(await samplePdf());
    expect(loaded.pages).toHaveLength(3);
    expect(loaded.pages[1].rotation).toBe(90);
    expect(loaded.anns).toHaveLength(0);
    expect(loaded.title).toBe("Sample");
    expect(await annotSubtypes(loaded.base)).toEqual([[], [], ["/Link"]]);
  });

  it("saves annotations as standard PDF annotations and reads them back", async () => {
    const loaded = await importPdf(await samplePdf());
    const anns = sampleAnns(loaded.pages.map((p) => p.id));
    const saved = await exportPdf(loaded.base, loaded.pages, anns);
    expect(await annotSubtypes(saved)).toEqual([["/Ink", "/Highlight", "/Underline", "/Text", "/Square"], ["/FreeText"], ["/Link"]]);

    const again = await importPdf(saved);
    expect(again.anns.map((a) => a.kind).sort()).toEqual(["highlight", "ink", "note", "rect", "text", "underline"]);
    const ink = again.anns.find((a) => a.kind === "ink") as InkAnn;
    expect(ink.paths[0]).toEqual([[100, 100], [150, 140], [200, 110]]);
    expect(ink.width).toBe(2);
    const text = again.anns.find((a) => a.kind === "text") as TextAnn;
    expect(text.text).toBe("Hello world");
    expect(text.size).toBe(14);
    expect(text.rotation).toBe(90);
    expect(text.box).toEqual({ x: 300, y: 300, w: 30, h: 120 });
    const rect = again.anns.find((a) => a.kind === "rect");
    expect(rect && rect.kind === "rect" && rect.whiteout).toBe(true);
    // The link is not editable, so it stays in the base.
    expect(await annotSubtypes(again.base)).toEqual([[], [], ["/Link"]]);
  });

  it("every saved annotation has an appearance stream", async () => {
    const loaded = await importPdf(await samplePdf());
    const saved = await exportPdf(loaded.base, loaded.pages, sampleAnns(loaded.pages.map((p) => p.id)));
    const doc = await PDFDocument.load(saved);
    for (const p of doc.getPages()) {
      for (const r of p.node.Annots()?.asArray() ?? []) {
        const d = doc.context.lookup(r) as PDFDict;
        if ((d.lookup(PDFName.of("Subtype")) as PDFName).asString() === "/Link") continue;
        expect(d.lookup(PDFName.of("AP"))).toBeInstanceOf(PDFDict);
      }
    }
  });

  it("flattens annotations into the page so none are left to remove", async () => {
    const loaded = await importPdf(await samplePdf());
    const flat = await exportPdf(loaded.base, loaded.pages, sampleAnns(loaded.pages.map((p) => p.id)), { flatten: true });
    expect(await annotSubtypes(flat)).toEqual([[], [], ["/Link"]]);
    const again = await importPdf(flat);
    expect(again.anns).toHaveLength(0);
    const doc = await PDFDocument.load(flat);
    expect(doc.getCreator()).toBe("LahLah PDF");
    // The page now draws the appearances.
    const xobjects = (doc.getPage(0).node.Resources()!.lookup(PDFName.of("XObject")) as PDFDict).keys().map((k) => k.asString());
    expect(xobjects.filter((k) => k.startsWith("/LahLahAp")).length).toBe(5);
    expect(flattenedName("Contract.pdf")).toBe("Contract (signed, flattened).pdf");
  });

  it("reorders, rotates, deletes and inserts pages, and annotations follow their page", async () => {
    const loaded = await importPdf(await samplePdf());
    const ids = loaded.pages.map((p) => p.id);
    let state = await movePages(loaded.base, loaded.pages, [2, 0, 1]);
    expect(state.pages.map((p) => p.id)).toEqual([ids[2], ids[0], ids[1]]);
    state = await rotatePage(state.base, state.pages, 0, 90);
    expect(state.pages[0].rotation).toBe(90);
    state = await rotatePage(state.base, state.pages, 0, -90);
    expect(state.pages[0].rotation).toBe(0);
    state = await insertBlankPage(state.base, state.pages, 1);
    expect(state.pages).toHaveLength(4);
    state = await deletePage(state.base, state.pages, 1);
    expect(state.pages.map((p) => p.id)).toEqual([ids[2], ids[0], ids[1]]);

    const anns = sampleAnns(ids);
    const saved = await exportPdf(state.base, state.pages, anns);
    // Page 1 of the original is now page 2.
    expect((await annotSubtypes(saved))[1]).toEqual(["/Ink", "/Highlight", "/Underline", "/Text", "/Square"]);
    expect((await annotSubtypes(saved))[0]).toEqual(["/Link"]);
  });

  it("inserts the pages of another PDF with their annotations", async () => {
    const loaded = await importPdf(await samplePdf());
    const otherSaved = await exportPdf(loaded.base, loaded.pages, sampleAnns(loaded.pages.map((p) => p.id)));
    const other = await importPdf(otherSaved);
    const host = await importPdf(await samplePdf());
    const state = await insertPdf(host.base, host.pages, 1, other);
    expect(state.pages).toHaveLength(6);
    expect(state.pages.slice(1, 4).map((p) => p.id)).toEqual(other.pages.map((p) => p.id));
    const saved = await exportPdf(state.base, state.pages, other.anns);
    expect((await annotSubtypes(saved))[1]).toHaveLength(5);
  });

  it("exports one page with its annotations", async () => {
    const loaded = await importPdf(await samplePdf());
    const one = await exportPage(loaded.base, loaded.pages, sampleAnns(loaded.pages.map((p) => p.id)), 0);
    const doc = await PDFDocument.load(one);
    expect(doc.getPageCount()).toBe(1);
    expect(await annotSubtypes(one)).toEqual([["/Ink", "/Highlight", "/Underline", "/Text", "/Square"]]);
  });

  it("combines PDFs in order and keeps their annotations", async () => {
    const a = await samplePdf();
    const loaded = await importPdf(a);
    const b = await exportPdf(loaded.base, loaded.pages, sampleAnns(loaded.pages.map((p) => p.id)));
    const merged = await mergePdfs([{ name: "a.pdf", bytes: a }, { name: "b.pdf", bytes: b }]);
    const doc = await PDFDocument.load(merged);
    expect(doc.getPageCount()).toBe(6);
    expect((await annotSubtypes(merged))[3]).toHaveLength(5);
    await expect(mergePdfs([{ name: "x.pdf", bytes: new Uint8Array([1, 2, 3]) }])).rejects.toThrow(/x.pdf/);
  });
});

describe("signatures", () => {
  const raw: Pt[][] = [
    [[10, 50], [30, 20], [50, 60], [70, 25], [90, 55]],
    [[20, 70], [80, 72]],
  ];

  it("normalises strokes into a unit box and survives JSON", () => {
    const sig = makeSignature("Alfred", "pc", raw)!;
    expect(sig.strokes).toHaveLength(2);
    for (const p of sig.strokes.flat()) {
      expect(p[0]).toBeGreaterThanOrEqual(0);
      expect(p[0]).toBeLessThanOrEqual(1);
      expect(p[1]).toBeGreaterThanOrEqual(0);
      expect(p[1]).toBeLessThanOrEqual(1);
    }
    expect(sig.aspectRatio).toBeGreaterThan(1);
    expect(parseSignature(JSON.parse(JSON.stringify(sig)))).toEqual(sig);
    expect(makeSignature("x", "pc", [])).toBeNull();
  });

  it("reads a signature written by the Mac app", () => {
    const mac = { id: "8C1D9E1A-0000-4000-8000-000000000000", name: "Mac", createdAt: 786000000.5, source: "mac", strokes: [[[0.1, 0.2], [0.5, 0.8]]], aspectRatio: 3 };
    expect(parseSignature(mac)?.strokes).toEqual([[[0.1, 0.2], [0.5, 0.8]]]);
  });

  it("places upright on upright and rotated pages, inside the page", () => {
    const sig = makeSignature("A", "pc", raw)!;
    const view: [number, number, number, number] = [0, 0, 595, 842];
    const upright = signatureInk(sig, "p", [300, 400], 180, 0, view);
    const b0 = annBox(upright);
    expect(b0.w).toBeGreaterThan(b0.h); // wide on an upright page
    const turned = signatureInk(sig, "p", [300, 400], 180, 90, view);
    const b1 = annBox(turned);
    expect(b1.h).toBeGreaterThan(b1.w); // tall in page space, wide on screen
    const corner = signatureInk(sig, "p", [590, 5], 180, 0, view);
    const b2 = annBox(corner);
    expect(b2.x + b2.w).toBeLessThanOrEqual(595 + 4);
    expect(b2.y).toBeGreaterThanOrEqual(-4);
    expect(upright.signature).toBe(true);
  });

  it("saves a placed signature with the shared marker", async () => {
    const loaded = await importPdf(await samplePdf());
    const sig = makeSignature("A", "pc", raw)!;
    const ink = signatureInk(sig, loaded.pages[0].id, [300, 300], 180, 0, loaded.pages[0].view);
    const saved = await exportPdf(loaded.base, loaded.pages, [ink]);
    const doc = await PDFDocument.load(saved);
    const d = doc.context.lookup((doc.getPage(0).node.Annots() as PDFArray).get(0)) as PDFDict;
    expect((d.lookup(PDFName.of("T")) as unknown as { decodeText(): string }).decodeText()).toBe(SIGNATURE_MARKER);
    expect((await importPdf(saved)).anns[0]).toMatchObject({ kind: "ink", signature: true });
  });
});

describe("geometry", () => {
  it("lays text boxes out upright on rotated pages", () => {
    const { w, h } = textSize("Hello\nWorld", 14);
    expect(h).toBeGreaterThan(30);
    for (const r of [0, 90, 180, 270]) {
      const b = textBounds(w, h, [200, 300], r);
      expect(screenTopLeft(b, r)).toEqual([200, 300]);
      expect(r % 180 ? b.w : b.h).toBeCloseTo(h);
    }
    const t: TextAnn = { id: "t", kind: "text", page: "p", color: [0, 0, 0], box: textBounds(w, h, [200, 300], 90), text: "Hello\nWorld, longer line", size: 14, rotation: 90 };
    const refit = refitText(t);
    expect(screenTopLeft(refit.box, 90)).toEqual([200, 300]);
    expect(refit.box.h).toBeGreaterThan(t.box.h);
    expect(annBox(translate(t, 5, -5)).x).toBe(t.box.x + 5);
  });
});
