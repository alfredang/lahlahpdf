// Reads and writes PDFs with pdf-lib. Pure (no DOM, no Node): runs in the window and in tests.
//
// Opening a file splits it in two:
//   base  the PDF with the annotations LahLah PDF can edit taken out (pdf.js draws it)
//   anns  those annotations as plain objects (the editor draws and changes them)
// Saving puts them back as standard PDF annotations with appearance streams, so Acrobat, Edge,
// Chrome, Preview and the Mac app all show them. A flattened copy draws them into the page
// content instead, so they can no longer be selected, moved or deleted.
import {
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFPage,
  PDFRef,
  PDFString,
  StandardFonts,
  concatTransformationMatrix,
  degrees,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFFont,
  type PDFObject,
} from "pdf-lib";
import { annBox, inset, norm, textLines, winAnsi } from "./geometry";
import type { Ann, Box, InkAnn, MarkupAnn, NoteAnn, PageInfo, Pt, RGB, RectAnn, TextAnn } from "./types";
import { BASELINE, CREATOR, LINE_HEIGHT, NOTE_SIZE, NOTE_YELLOW, SIGNATURE_MARKER, TEXT_PAD_X, TEXT_PAD_Y, WHITEOUT_MARKER, newId } from "./types";

export interface Loaded {
  base: Uint8Array;
  pages: PageInfo[];
  anns: Ann[];
  title: string | null;
}

export class LockedPdfError extends Error {
  constructor() {
    super("This PDF is encrypted, so LahLah PDF can show and print it but not change it.");
  }
}

const SAVE = { useObjectStreams: true, updateFieldAppearances: false } as const;

async function load(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
  } catch (e) {
    if (e instanceof EncryptedPDFError) throw new LockedPdfError();
    throw e;
  }
}

function pageInfo(page: PDFPage, id: string): PageInfo {
  const c = page.getCropBox();
  return { id, view: [c.x, c.y, c.x + c.width, c.y + c.height], rotation: norm(page.getRotation().angle) };
}

// ---------- Reading ----------

const nums = (o: PDFObject | undefined): number[] => (o instanceof PDFArray ? o.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN)) : []);

function lookupNum(d: PDFDict, key: string): number | undefined {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
}

function lookupText(d: PDFDict, key: string): string {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : "";
}

function color(d: PDFDict, key: string): RGB | null {
  const c = nums(d.lookup(PDFName.of(key)));
  if (c.length === 1) return [c[0], c[0], c[0]];
  if (c.length === 3) return [c[0], c[1], c[2]];
  if (c.length === 4) {
    const k = 1 - c[3];
    return [(1 - c[0]) * k, (1 - c[1]) * k, (1 - c[2]) * k];
  }
  return null;
}

function rectOf(d: PDFDict): Box | null {
  const r = nums(d.lookup(PDFName.of("Rect")));
  if (r.length !== 4 || r.some((v) => !Number.isFinite(v))) return null;
  return { x: Math.min(r[0], r[2]), y: Math.min(r[1], r[3]), w: Math.abs(r[2] - r[0]), h: Math.abs(r[3] - r[1]) };
}

function borderWidth(d: PDFDict, fallback: number): number {
  const bs = d.lookup(PDFName.of("BS"));
  if (bs instanceof PDFDict) {
    const w = lookupNum(bs, "W");
    if (w !== undefined) return w;
  }
  const border = nums(d.lookup(PDFName.of("Border")));
  if (border.length >= 3 && Number.isFinite(border[2])) return border[2];
  return fallback;
}

function parseAnnot(d: PDFDict, pageId: string, pageRotation: number): Ann | null {
  const subtype = d.lookup(PDFName.of("Subtype"));
  if (!(subtype instanceof PDFName)) return null;
  const flags = lookupNum(d, "F") ?? 0;
  if (flags & 2) return null; // hidden: leave it alone
  const title = lookupText(d, "T");
  const id = newId();
  switch (subtype.asString()) {
    case "/Ink": {
      const list = d.lookup(PDFName.of("InkList"));
      if (!(list instanceof PDFArray)) return null;
      const paths: Pt[][] = [];
      for (const s of list.asArray()) {
        const arr = s instanceof PDFRef ? d.context.lookup(s) : s;
        const n = nums(arr as PDFObject);
        const path: Pt[] = [];
        for (let i = 0; i + 1 < n.length; i += 2) if (Number.isFinite(n[i]) && Number.isFinite(n[i + 1])) path.push([n[i], n[i + 1]]);
        if (path.length) paths.push(path);
      }
      if (!paths.length) return null;
      return { id, kind: "ink", page: pageId, color: color(d, "C") ?? [0, 0, 0], paths, width: borderWidth(d, 1), opacity: lookupNum(d, "CA") ?? 1, signature: title === SIGNATURE_MARKER };
    }
    case "/Highlight":
    case "/Underline":
    case "/StrikeOut": {
      const q = nums(d.lookup(PDFName.of("QuadPoints")));
      const quads: Pt[][] = [];
      for (let i = 0; i + 7 < q.length; i += 8) {
        const pts: Pt[] = [[q[i], q[i + 1]], [q[i + 2], q[i + 3]], [q[i + 4], q[i + 5]], [q[i + 6], q[i + 7]]];
        if (pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) quads.push(pts);
      }
      if (!quads.length) {
        const r = rectOf(d);
        if (!r) return null;
        quads.push([[r.x, r.y + r.h], [r.x + r.w, r.y + r.h], [r.x, r.y], [r.x + r.w, r.y]]);
      }
      const kind = subtype.asString() === "/Highlight" ? "highlight" : subtype.asString() === "/Underline" ? "underline" : "strikeout";
      return { id, kind, page: pageId, color: color(d, "C") ?? [1, 0.86, 0.1], quads, opacity: lookupNum(d, "CA") ?? 1 };
    }
    case "/FreeText": {
      const box = rectOf(d);
      if (!box) return null;
      const da = lookupText(d, "DA");
      const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1]) || 12;
      let c: RGB = [0, 0, 0];
      const rg = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
      const g = /([\d.]+)\s+g\b/.exec(da);
      if (rg) c = [Number(rg[1]), Number(rg[2]), Number(rg[3])];
      else if (g) c = [Number(g[1]), Number(g[1]), Number(g[1])];
      // Acrobat and LahLah PDF write /Rotate; PDFKit (the Mac app) shows FreeText upright on the page as displayed.
      const rotation = norm(lookupNum(d, "Rotate") ?? pageRotation);
      return { id, kind: "text", page: pageId, color: c, box, text: lookupText(d, "Contents"), size, rotation };
    }
    case "/Text": {
      const r = rectOf(d);
      if (!r) return null;
      const box: Box = { x: r.x, y: r.y + r.h - NOTE_SIZE, w: NOTE_SIZE, h: NOTE_SIZE };
      return { id, kind: "note", page: pageId, color: color(d, "C") ?? NOTE_YELLOW, box, text: lookupText(d, "Contents") };
    }
    case "/Square": {
      const box = rectOf(d);
      if (!box) return null;
      const stroke = color(d, "C");
      const fill = color(d, "IC");
      let width = borderWidth(d, 1);
      if (!stroke) width = 0;
      const white = (c: RGB | null) => !!c && c.every((v) => v > 0.99);
      const whiteout = title === WHITEOUT_MARKER || (white(fill) && width === 0);
      return { id, kind: "rect", page: pageId, color: stroke ?? fill ?? [0, 0, 0], box, width, fill, whiteout };
    }
    default:
      return null;
  }
}

/** Opens a PDF: the base document without the editable annotations, its pages, and the annotations. */
export async function importPdf(bytes: Uint8Array): Promise<Loaded> {
  const doc = await load(bytes);
  const pages: PageInfo[] = [];
  const anns: Ann[] = [];
  for (const page of doc.getPages()) {
    const info = pageInfo(page, newId("p"));
    pages.push(info);
    const list = page.node.Annots();
    if (!list) continue;
    const keep: PDFObject[] = [];
    const removed = new Set<string>();
    const popups = new Set<string>();
    for (const raw of list.asArray()) {
      const d = raw instanceof PDFRef ? doc.context.lookup(raw) : raw;
      if (!(d instanceof PDFDict)) {
        keep.push(raw);
        continue;
      }
      let ann: Ann | null = null;
      try {
        ann = parseAnnot(d, info.id, info.rotation);
      } catch {
        ann = null;
      }
      if (ann) {
        anns.push(ann);
        if (raw instanceof PDFRef) removed.add(raw.tag);
        const popup = d.get(PDFName.of("Popup"));
        if (popup instanceof PDFRef) popups.add(popup.tag);
      } else {
        keep.push(raw);
      }
    }
    if (keep.length === list.size()) continue;
    const kept = keep.filter((r) => !(r instanceof PDFRef && (popups.has(r.tag) || removed.has(r.tag))));
    if (kept.length) page.node.set(PDFName.of("Annots"), doc.context.obj(kept));
    else page.node.delete(PDFName.of("Annots"));
  }
  const base = await doc.save(SAVE);
  return { base, pages, anns, title: doc.getTitle() ?? null };
}

// ---------- Writing ----------

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
const rgb = (c: RGB) => c.map((v) => f(Math.min(1, Math.max(0, v)))).join(" ");

interface Appearance {
  bbox: [number, number, number, number];
  matrix: Matrix;
  ops: string;
  font?: boolean;
  gs?: { CA?: number; ca?: number; BM?: string };
}

const apply = (m: Matrix, [x, y]: Pt): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * The matrix A that fits an appearance into its annotation rectangle (PDF 2.0, 12.5.5, Algorithm 1).
 * A viewer draws the appearance with its /Matrix and then A. Drawing the form XObject with `Do`
 * applies its /Matrix already, so flattening concatenates A alone.
 */
function appearanceToRect(ap: Appearance, rect: Box): Matrix {
  const [x0, y0, x1, y1] = ap.bbox;
  const pts = ([[x0, y0], [x1, y0], [x0, y1], [x1, y1]] as Pt[]).map((p) => apply(ap.matrix, p));
  const tx0 = Math.min(...pts.map((p) => p[0])), tx1 = Math.max(...pts.map((p) => p[0]));
  const ty0 = Math.min(...pts.map((p) => p[1])), ty1 = Math.max(...pts.map((p) => p[1]));
  const sx = tx1 > tx0 ? rect.w / (tx1 - tx0) : 1;
  const sy = ty1 > ty0 ? rect.h / (ty1 - ty0) : 1;
  return [sx, 0, 0, sy, rect.x - tx0 * sx, rect.y - ty0 * sy];
}

function rotationMatrix(deg: number): Matrix {
  switch (norm(deg)) {
    case 90:
      return [0, 1, -1, 0, 0, 0];
    case 180:
      return [-1, 0, 0, -1, 0, 0];
    case 270:
      return [0, -1, 1, 0, 0, 0];
    default:
      return IDENTITY;
  }
}

function polyline(path: Pt[]): string {
  if (!path.length) return "";
  const [x, y] = path[0];
  if (path.length === 1) return `${f(x)} ${f(y)} m ${f(x + 0.01)} ${f(y)} l`;
  return `${f(x)} ${f(y)} m ` + path.slice(1).map(([px, py]) => `${f(px)} ${f(py)} l`).join(" ");
}

function boxArray(b: Box): [number, number, number, number] {
  return [b.x, b.y, b.x + b.w, b.y + b.h];
}

function appearance(a: Ann, font: PDFFont): Appearance {
  const r = annBox(a);
  switch (a.kind) {
    case "ink": {
      const body = a.paths.map(polyline).join(" ");
      return {
        bbox: boxArray(r),
        matrix: IDENTITY,
        ops: `${a.opacity < 1 ? "/GS0 gs " : ""}${rgb(a.color)} RG ${f(a.width)} w 1 J 1 j ${body} S`,
        gs: a.opacity < 1 ? { CA: a.opacity, ca: a.opacity } : undefined,
      };
    }
    case "highlight": {
      const body = a.quads.map((q) => `${f(q[0][0])} ${f(q[0][1])} m ${f(q[1][0])} ${f(q[1][1])} l ${f(q[3][0])} ${f(q[3][1])} l ${f(q[2][0])} ${f(q[2][1])} l h`).join(" ");
      return { bbox: boxArray(r), matrix: IDENTITY, ops: `/GS0 gs ${rgb(a.color)} rg ${body} f`, gs: { BM: "Multiply", ca: a.opacity, CA: a.opacity } };
    }
    case "underline":
    case "strikeout": {
      const lines = a.quads.map((q) => {
        const [ul, ur, ll, lr] = q;
        const height = Math.hypot(ul[0] - ll[0], ul[1] - ll[1]);
        const t = Math.max(0.5, height * 0.07);
        // Unit vector from the bottom edge towards the top edge.
        const ux = (ul[0] - ll[0]) / (height || 1), uy = (ul[1] - ll[1]) / (height || 1);
        const k = a.kind === "underline" ? t * 1.2 : height * 0.45;
        return `${f(t)} w ${f(ll[0] + ux * k)} ${f(ll[1] + uy * k)} m ${f(lr[0] + ux * k)} ${f(lr[1] + uy * k)} l S`;
      });
      return { bbox: boxArray(inset(r, -2)), matrix: IDENTITY, ops: `${rgb(a.color)} RG 0 J ${lines.join(" ")}` };
    }
    case "text": {
      const quarter = norm(a.rotation) % 180 !== 0;
      const W = quarter ? a.box.h : a.box.w;
      const H = quarter ? a.box.w : a.box.h;
      const lines = textLines(winAnsi(a.text));
      const body = lines
        .map((line, i) => {
          const y = H - TEXT_PAD_Y - (i * LINE_HEIGHT + BASELINE) * a.size;
          return `1 0 0 1 ${f(TEXT_PAD_X)} ${f(y)} Tm ${font.encodeText(line).toString()} Tj`;
        })
        .join(" ");
      return {
        bbox: [0, 0, W, H],
        matrix: rotationMatrix(a.rotation),
        ops: `0 0 ${f(W)} ${f(H)} re W n BT /Helv ${f(a.size)} Tf ${rgb(a.color)} rg ${body} ET`,
        font: true,
      };
    }
    case "note": {
      const s = NOTE_SIZE;
      const ops = [
        `${rgb(a.color)} rg 0.35 0.3 0.15 RG 1 w 1 j`,
        `1.5 1.5 m ${f(s - 7)} 1.5 l ${f(s - 1.5)} 7 l ${f(s - 1.5)} ${f(s - 1.5)} l 1.5 ${f(s - 1.5)} l h B`,
        `${f(s - 7)} 1.5 m ${f(s - 7)} 7 l ${f(s - 1.5)} 7 l S`,
        `0.8 w 5 ${f(s - 6)} m ${f(s - 5)} ${f(s - 6)} l 5 ${f(s - 10)} m ${f(s - 5)} ${f(s - 10)} l 5 ${f(s - 14)} m ${f(s - 9)} ${f(s - 14)} l S`,
      ].join(" ");
      return { bbox: [0, 0, s, s], matrix: IDENTITY, ops };
    }
    case "rect": {
      const w = a.width;
      const inner = inset(a.box, w / 2);
      const paint = a.fill && w > 0 ? "B" : a.fill ? "f" : "S";
      return {
        bbox: boxArray(a.box),
        matrix: IDENTITY,
        ops: `${a.fill ? rgb(a.fill) + " rg " : ""}${w > 0 ? `${rgb(a.color)} RG ${f(w)} w 0 j ` : ""}${f(inner.x)} ${f(inner.y)} ${f(inner.w)} ${f(inner.h)} re ${paint}`,
      };
    }
  }
}

function formXObject(doc: PDFDocument, ap: Appearance, font: PDFFont): PDFRef {
  const resources: Record<string, unknown> = {};
  if (ap.font) resources.Font = { Helv: font.ref };
  if (ap.gs) {
    const gs: Record<string, unknown> = { Type: "ExtGState" };
    if (ap.gs.CA !== undefined) gs.CA = ap.gs.CA;
    if (ap.gs.ca !== undefined) gs.ca = ap.gs.ca;
    if (ap.gs.BM) gs.BM = ap.gs.BM;
    resources.ExtGState = { GS0: gs };
  }
  const stream = doc.context.flateStream(ap.ops, {
    Type: "XObject",
    Subtype: "Form",
    FormType: 1,
    BBox: ap.bbox,
    Matrix: ap.matrix,
    Resources: resources,
  } as never);
  return doc.context.register(stream);
}

const SUBTYPE: Record<Ann["kind"], string> = { ink: "Ink", highlight: "Highlight", underline: "Underline", strikeout: "StrikeOut", text: "FreeText", note: "Text", rect: "Square" };

function annotationDict(doc: PDFDocument, a: Ann, apRef: PDFRef, pageRef: PDFRef, now: PDFString): PDFRef {
  const r = annBox(a);
  const dict: Record<string, unknown> = {
    Type: "Annot",
    Subtype: SUBTYPE[a.kind],
    Rect: boxArray(r),
    F: 4,
    P: pageRef,
    NM: PDFString.of(a.id),
    M: now,
    CreationDate: now,
    AP: { N: apRef },
  };
  switch (a.kind) {
    case "ink":
      dict.InkList = a.paths.map((p) => p.flat());
      dict.C = a.color;
      dict.BS = { W: a.width, S: "S" };
      if (a.opacity < 1) dict.CA = a.opacity;
      if (a.signature) {
        dict.T = PDFHexString.fromText(SIGNATURE_MARKER);
        dict.Contents = PDFHexString.fromText("Signature");
      }
      break;
    case "highlight":
    case "underline":
    case "strikeout":
      dict.QuadPoints = a.quads.flat(2);
      dict.C = a.color;
      if (a.opacity < 1) dict.CA = a.opacity;
      break;
    case "text":
      dict.Contents = PDFHexString.fromText(a.text);
      dict.DA = PDFString.of(`/Helv ${f(a.size)} Tf ${rgb(a.color)} rg`);
      dict.DS = PDFString.of(`font: Helvetica ${f(a.size)}pt; color: #${a.color.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`);
      dict.Rotate = norm(a.rotation);
      dict.Q = 0;
      dict.BS = { W: 0 };
      dict.Border = [0, 0, 0];
      break;
    case "note":
      dict.Contents = PDFHexString.fromText(a.text);
      dict.C = a.color;
      dict.Name = "Note";
      dict.Open = false;
      break;
    case "rect":
      if (a.width > 0) dict.C = a.color;
      else dict.C = [];
      if (a.fill) dict.IC = a.fill;
      dict.BS = { W: a.width, S: "S" };
      dict.Border = [0, 0, a.width];
      if (a.whiteout) dict.T = PDFHexString.fromText(WHITEOUT_MARKER);
      break;
  }
  return doc.context.register(doc.context.obj(dict as never));
}

/** Writes the annotations into `doc` (pages in the order of `pages`). */
async function writeAnnotations(doc: PDFDocument, pages: PageInfo[], anns: Ann[], flatten: boolean) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const now = PDFString.fromDate(new Date());
  const docPages = doc.getPages();
  const wrapped = new Set<number>();
  pages.forEach((info, i) => {
    const page = docPages[i];
    if (!page) return;
    for (const a of anns.filter((x) => x.page === info.id)) {
      const ap = appearance(a, font);
      const apRef = formXObject(doc, ap, font);
      if (flatten) {
        if (!wrapped.has(i)) {
          // Leave the original content's graphics state exactly as it ends: draw on top in a clean state.
          page.node.normalize();
          page.node.wrapContentStreams(doc.context.getPushGraphicsStateContentStream(), doc.context.getPopGraphicsStateContentStream());
          wrapped.add(i);
        }
        const name = page.node.newXObject("LahLahAp", apRef);
        const m = appearanceToRect(ap, a.kind === "note" ? a.box : annBox(a));
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), drawObject(name), popGraphicsState());
      } else {
        page.node.addAnnot(annotationDict(doc, a, apRef, page.ref, now));
      }
    }
  });
}

function stamp(doc: PDFDocument) {
  doc.setModificationDate(new Date());
  doc.setProducer(`${CREATOR} (pdf-lib)`);
}

/** The PDF to save: the base document with the annotations put back (or burned in when flattening). */
export async function exportPdf(base: Uint8Array, pages: PageInfo[], anns: Ann[], opts: { flatten?: boolean } = {}): Promise<Uint8Array> {
  const doc = await load(base);
  await writeAnnotations(doc, pages, anns, !!opts.flatten);
  if (opts.flatten) {
    try {
      doc.getForm().flatten({ updateFieldAppearances: false });
    } catch {
      /* forms that pdf-lib cannot read stay as they are */
    }
    doc.setCreator(CREATOR);
  }
  stamp(doc);
  return doc.save(SAVE);
}

/** One page, with its annotations, as a new PDF. */
export async function exportPage(base: Uint8Array, pages: PageInfo[], anns: Ann[], index: number): Promise<Uint8Array> {
  const src = await load(base);
  const out = await PDFDocument.create({ updateMetadata: false });
  const [copy] = await out.copyPages(src, [index]);
  out.addPage(copy);
  const info = pages[index];
  await writeAnnotations(out, [info], anns.filter((a) => a.page === info.id), false);
  out.setCreator(CREATOR);
  stamp(out);
  return out.save(SAVE);
}

// ---------- Pages ----------

export interface PageEdit {
  base: Uint8Array;
  pages: PageInfo[];
}

async function rewrite(base: Uint8Array, pages: PageInfo[], edit: (doc: PDFDocument, ids: string[]) => Promise<string[]> | string[]): Promise<PageEdit> {
  const doc = await load(base);
  const ids = await edit(doc, pages.map((p) => p.id));
  const out = await doc.save(SAVE);
  // pdf-lib's removePage leaves its page cache stale, so read the pages back from the saved file.
  const saved = await load(out);
  const list = saved.getPages();
  if (list.length !== ids.length) throw new Error(`Page edit left ${list.length} pages, expected ${ids.length}.`);
  return { base: out, pages: list.map((p, i) => pageInfo(p, ids[i])) };
}

/** Moves the pages at `from` (indices) so that they start at index `to` of the remaining pages. */
export function movePages(base: Uint8Array, pages: PageInfo[], order: number[]): Promise<PageEdit> {
  return rewrite(base, pages, (doc, ids) => {
    const all = doc.getPages();
    for (let i = all.length - 1; i >= 0; i--) doc.removePage(i);
    order.forEach((src) => doc.addPage(all[src]));
    return order.map((src) => ids[src]);
  });
}

export function rotatePage(base: Uint8Array, pages: PageInfo[], index: number, delta: number): Promise<PageEdit> {
  return rewrite(base, pages, (doc, ids) => {
    const page = doc.getPage(index);
    page.setRotation(degrees(norm(page.getRotation().angle + delta)));
    return ids;
  });
}

export function deletePage(base: Uint8Array, pages: PageInfo[], index: number): Promise<PageEdit> {
  return rewrite(base, pages, (doc, ids) => {
    doc.removePage(index);
    return ids.filter((_, i) => i !== index);
  });
}

export const A4: [number, number] = [595.28, 841.89];

export function insertBlankPage(base: Uint8Array, pages: PageInfo[], at: number, size: [number, number] = A4): Promise<PageEdit> {
  return rewrite(base, pages, (doc, ids) => {
    doc.insertPage(at, size);
    return [...ids.slice(0, at), newId("p"), ...ids.slice(at)];
  });
}

/** Inserts every page of `other` (an imported PDF) at `at`. Its annotations keep their page ids. */
export function insertPdf(base: Uint8Array, pages: PageInfo[], at: number, other: Loaded): Promise<PageEdit> {
  return rewrite(base, pages, async (doc, ids) => {
    const src = await load(other.base);
    const copies = await doc.copyPages(src, src.getPageIndices());
    copies.forEach((p, i) => doc.insertPage(at + i, p));
    return [...ids.slice(0, at), ...other.pages.map((p) => p.id), ...ids.slice(at)];
  });
}

/** Combines whole PDFs, in order, into one. Annotations, links and form fields come along with their pages. */
export async function mergePdfs(files: { name: string; bytes: Uint8Array }[]): Promise<Uint8Array> {
  const out = await PDFDocument.create({ updateMetadata: false });
  for (const file of files) {
    let src: PDFDocument;
    try {
      src = await load(file.bytes);
    } catch (e) {
      if (e instanceof LockedPdfError) throw new Error(`${file.name} is encrypted. Remove its password first, then combine.`);
      throw new Error(`${file.name} could not be read as a PDF.`);
    }
    const copies = await out.copyPages(src, src.getPageIndices());
    copies.forEach((p) => out.addPage(p));
  }
  out.setCreator(CREATOR);
  stamp(out);
  return out.save(SAVE);
}

/** A new, empty one-page document. */
export async function blankPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage(A4);
  doc.setCreator(CREATOR);
  return doc.save(SAVE);
}

export function flattenedName(title: string | null | undefined): string {
  const name = (title || "Document").replace(/\.pdf$/i, "");
  return `${name} (signed, flattened).pdf`;
}

export type { NoteAnn, TextAnn, RectAnn, InkAnn, MarkupAnn };
