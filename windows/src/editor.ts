// The editor: one per window. Holds the document, the undo history, the view and the current tool,
// and runs every change. React components read it through useEditor() and re-render on change().
import { useSyncExternalStore } from "react";
import { annBox, refitText, screenTopLeft, textBounds, textSize, translate as moveAnn } from "../shared/geometry";
import {
  LockedPdfError,
  blankPdf,
  deletePage,
  exportPage,
  exportPdf,
  flattenedName,
  importPdf,
  insertBlankPage,
  insertPdf,
  movePages,
  rotatePage,
  type PageEdit,
} from "../shared/pdfio";
import { parseSignature, signatureInk, type Signature } from "../shared/signature";
import type { Ann, Box, MarkupAnn, PageInfo, Pt, RGB, RectAnn, TextAnn } from "../shared/types";
import { DEFAULT_INK, HIGHLIGHT, HIGHLIGHT_OPACITY, NOTE_SIZE, NOTE_YELLOW, newId } from "../shared/types";
import { api } from "./api";
import { closePdfJs, isPasswordError, openPdfJs, type PdfJsDoc, type PdfJsPage } from "./pdfjs";
import { shownSize } from "./viewport";

export type Tool = "select" | "highlight" | "underline" | "strikeout" | "text" | "note" | "draw" | "rect";
export type Mode = "continuous" | "single" | "two";

export const TOOL_HINT: Partial<Record<Tool | "place", string>> = {
  highlight: "Select text to highlight it",
  underline: "Select text to underline it",
  strikeout: "Select text to strike it through",
  text: "Click where the text should go",
  note: "Click where the note should go",
  draw: "Draw on the page. Each stroke becomes a drawing",
  rect: "Drag to draw a rectangle",
  place: "Click on the page to place your signature",
};

export interface TextRequest {
  kind: "add-text" | "add-note" | "edit" | "replace";
  title: string;
  text: string;
  size: number;
  color: RGB;
  pageId: string;
  anchor?: Pt; // page space: on-screen top-left of a new text box, or a note's top-left
  annId?: string;
  whiteout?: Box; // replace: the box covered with white
}

export interface SearchHit {
  page: number;
  boxes: Box[];
}

interface Snapshot {
  base: Uint8Array | null;
  pages: PageInfo[];
  anns: Ann[];
}

export const PALETTE: { name: string; color: RGB }[] = [
  { name: "Ember", color: [0.91, 0.455, 0.231] },
  { name: "Red", color: [1, 0.231, 0.188] },
  { name: "Blue", color: [0, 0.478, 1] },
  { name: "Ink", color: [0.11, 0.106, 0.098] },
  { name: "Green", color: [0.204, 0.78, 0.349] },
  { name: "Purple", color: [0.686, 0.322, 0.871] },
];

export const SIGNATURE_WIDTH = 170;

export class Editor {
  // ----- document -----
  hasDoc = false;
  path: string | null = null;
  name = "Untitled.pdf";
  base: Uint8Array | null = null;
  pages: PageInfo[] = [];
  anns: Ann[] = [];
  /** Encrypted documents are read-only: shown and printed from the original bytes. */
  locked = false;
  lockedBytes: Uint8Array | null = null;
  password: string | undefined;
  needsPassword = false;
  wrongPassword = false;
  pdf: PdfJsDoc | null = null;
  proxies: PdfJsPage[] = [];
  pdfVersion = 0;
  loading = false;
  busy = false;

  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  private saved: Snapshot | null = null;

  // ----- view -----
  scale = 1;
  fitWidth = true;
  mode: Mode = "continuous";
  sidebar = true;
  current = 0;
  scrollRequest: { page: number; box?: Box; n: number } | null = null;

  // ----- tools -----
  tool: Tool = "select";
  placing: Signature | null = null;
  inkColor: RGB = DEFAULT_INK;
  lineWidth = 2;
  fontSize = 14;
  textColor: RGB = [0, 0, 0];
  selected: string | null = null;
  hasTextSelection = false;

  // ----- panels -----
  textRequest: TextRequest | null = null;
  signatureDialog: "pick" | "manage" | null = null;
  combineOpen = false;
  notice: string | null = null;
  error: string | null = null;
  printing = false;
  printImages: string[] = [];

  // ----- search -----
  query = "";
  hits: SearchHit[] = [];
  hitIndex = 0;
  searched = false;
  private textCache = new Map<string, { str: string; items: { start: number; end: number; tx: number[]; w: number; h: number }[] }>();

  private version = 0;
  private listeners = new Set<() => void>();

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  change() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  get dirty(): boolean {
    if (!this.hasDoc || this.locked) return false;
    const s = this.saved;
    return !s || s.base !== this.base || s.pages !== this.pages || s.anns !== this.anns;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get hasSignature() {
    return this.anns.some((a) => a.kind === "ink" && a.signature);
  }
  get selectedAnn(): Ann | null {
    return this.anns.find((a) => a.id === this.selected) ?? null;
  }
  get title() {
    return this.name.replace(/\.pdf$/i, "");
  }

  fail(e: unknown) {
    this.error = e instanceof Error ? e.message : String(e);
    this.busy = false;
    this.loading = false;
    this.change();
  }
  say(notice: string) {
    this.notice = notice;
    this.change();
  }

  syncWindow() {
    document.title = this.hasDoc ? `${this.name}${this.dirty ? " (edited)" : ""} - LahLah PDF` : "LahLah PDF";
    void api.setState({ hasDoc: this.hasDoc, dirty: this.dirty, title: this.name, path: this.path });
  }

  // ---------- Opening ----------

  async open(file: { path: string | null; name: string; bytes: Uint8Array }) {
    this.loading = true;
    this.change();
    try {
      this.path = file.path;
      this.name = file.name;
      try {
        const loaded = await importPdf(file.bytes);
        this.locked = false;
        this.lockedBytes = null;
        await this.setBase(loaded.base, loaded.pages);
        this.anns = loaded.anns;
      } catch (e) {
        if (!(e instanceof LockedPdfError)) throw new Error(`${file.name} could not be opened. It may not be a PDF, or it may be damaged.`);
        this.locked = true;
        this.lockedBytes = file.bytes;
        this.anns = [];
        await this.openLocked();
      }
      this.hasDoc = true;
      this.undoStack = [];
      this.redoStack = [];
      this.markSaved();
      this.current = 0;
      this.fitWidth = true;
    } catch (e) {
      this.fail(e);
      return;
    }
    this.loading = false;
    this.change();
    this.syncWindow();
  }

  private async openLocked() {
    try {
      const doc = await openPdfJs(this.lockedBytes!, this.password);
      this.needsPassword = false;
      this.wrongPassword = false;
      await this.adoptPdfJs(doc);
    } catch (e) {
      if (isPasswordError(e)) {
        this.wrongPassword = this.password !== undefined;
        this.needsPassword = true;
        this.pages = [];
        this.proxies = [];
        return;
      }
      throw e;
    }
  }

  async unlock(password: string) {
    this.password = password;
    try {
      await this.openLocked();
    } catch (e) {
      this.fail(e);
    }
    this.change();
  }

  async newBlank() {
    await this.open({ path: null, name: "Untitled.pdf", bytes: await blankPdf() });
    this.saved = null; // a new document has never been saved
    this.change();
    this.syncWindow();
  }

  private async adoptPdfJs(doc: PdfJsDoc, ids?: string[]) {
    const proxies = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
    const old = this.pdf;
    this.pdf = doc;
    this.proxies = proxies;
    this.pages = proxies.map((p, i) => ({ id: ids?.[i] ?? this.pages[i]?.id ?? newId("p"), view: p.view as PageInfo["view"], rotation: p.rotate }));
    this.pdfVersion++;
    this.textCache.clear();
    if (old && old !== doc) closePdfJs(old);
  }

  /** Points pdf.js at a new base document. Page ids come from `pages`; sizes from pdf.js. */
  private async setBase(base: Uint8Array, pages: PageInfo[]) {
    const doc = await openPdfJs(base);
    this.base = base;
    this.pages = pages;
    await this.adoptPdfJs(doc, pages.map((p) => p.id));
  }

  markSaved() {
    this.saved = { base: this.base, pages: this.pages, anns: this.anns };
  }

  // ---------- Undo ----------

  private snapshot(): Snapshot {
    return { base: this.base, pages: this.pages, anns: this.anns };
  }

  /** Records the current state for undo. Call before a change. */
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  private async restore(s: Snapshot) {
    if (s.base !== this.base && s.base) await this.setBase(s.base, s.pages);
    this.pages = s.pages;
    this.anns = s.anns;
    if (this.selected && !this.anns.some((a) => a.id === this.selected)) this.selected = null;
    this.current = Math.min(this.current, Math.max(0, this.pages.length - 1));
  }

  async undo() {
    const s = this.undoStack.pop();
    if (!s || this.busy) return;
    this.redoStack.push(this.snapshot());
    await this.restore(s);
    this.change();
    this.syncWindow();
  }

  async redo() {
    const s = this.redoStack.pop();
    if (!s || this.busy) return;
    this.undoStack.push(this.snapshot());
    await this.restore(s);
    this.change();
    this.syncWindow();
  }

  // ---------- Annotations ----------

  setAnns(anns: Ann[], record = true) {
    if (this.locked) return;
    if (record) this.checkpoint();
    this.anns = anns;
    this.change();
    this.syncWindow();
  }

  add(ann: Ann | Ann[], select = true) {
    const list = Array.isArray(ann) ? ann : [ann];
    this.setAnns([...this.anns, ...list]);
    if (select) this.selected = list[list.length - 1].id;
    this.change();
  }

  replace(ann: Ann, record = true) {
    this.setAnns(this.anns.map((a) => (a.id === ann.id ? ann : a)), record);
  }

  deleteSelected() {
    if (!this.selected) return;
    const id = this.selected;
    this.selected = null;
    this.setAnns(this.anns.filter((a) => a.id !== id));
  }

  select(id: string | null) {
    if (this.selected === id) return;
    this.selected = id;
    this.change();
  }

  nudge(id: string, dx: number, dy: number) {
    const a = this.anns.find((x) => x.id === id);
    if (a) this.replace(moveAnn(a, dx, dy));
  }

  setTool(tool: Tool) {
    this.tool = tool;
    this.placing = null;
    if (tool !== "select") this.selected = null;
    this.change();
  }

  cancelTool() {
    this.tool = "select";
    this.placing = null;
    this.change();
  }

  // ----- text and notes -----

  requestAddText(pageId: string, anchor: Pt) {
    this.textRequest = { kind: "add-text", title: "Add Text", text: "", size: this.fontSize, color: this.textColor, pageId, anchor };
    this.change();
  }

  requestAddNote(pageId: string, anchor: Pt) {
    this.textRequest = { kind: "add-note", title: "Add Note", text: "", size: this.fontSize, color: this.textColor, pageId, anchor };
    this.change();
  }

  requestEdit(ann: Ann) {
    if (ann.kind === "text") this.textRequest = { kind: "edit", title: "Edit Text", text: ann.text, size: ann.size, color: ann.color, pageId: ann.page, annId: ann.id };
    else if (ann.kind === "note") this.textRequest = { kind: "edit", title: "Edit Note", text: ann.text, size: this.fontSize, color: this.textColor, pageId: ann.page, annId: ann.id };
    this.change();
  }

  /** Edit Text: cover the selected words with white and type the replacement on top. */
  requestReplace(pageId: string, box: Box, text: string, lineHeight: number) {
    const page = this.pages.find((p) => p.id === pageId);
    if (!page) return;
    const pad = 1;
    const whiteout: Box = { x: box.x - pad, y: box.y - pad, w: box.w + 2 * pad, h: box.h + 2 * pad };
    this.textRequest = {
      kind: "replace",
      title: "Edit Text",
      text,
      size: Math.max(6, Math.round(lineHeight * 0.8)),
      color: [0, 0, 0],
      pageId,
      anchor: screenTopLeft(whiteout, page.rotation),
      whiteout,
    };
    this.change();
  }

  commitText(req: TextRequest, text: string, size: number, color: RGB) {
    this.textRequest = null;
    const page = this.pages.find((p) => p.id === req.pageId);
    if (!page) return this.change();
    if (req.kind === "add-note") {
      if (!text.trim()) return this.change();
      const [x, y] = req.anchor!;
      this.add({ id: newId(), kind: "note", page: page.id, color: NOTE_YELLOW, box: { x, y: y - NOTE_SIZE, w: NOTE_SIZE, h: NOTE_SIZE }, text });
      this.setTool("select");
      return;
    }
    if (req.kind === "edit") {
      const a = this.anns.find((x) => x.id === req.annId);
      if (!a) return this.change();
      if (a.kind === "note") return this.replace({ ...a, text });
      if (a.kind === "text") {
        if (!text.trim()) {
          this.selected = a.id;
          return this.deleteSelected();
        }
        this.fontSize = size;
        this.textColor = color;
        return this.replace(refitText({ ...a, text, size, color }));
      }
      return this.change();
    }
    if (!text.trim() && req.kind === "add-text") return this.change();
    this.fontSize = size;
    if (req.kind === "add-text") this.textColor = color;
    const { w, h } = textSize(text, size);
    const textAnn: TextAnn = { id: newId(), kind: "text", page: page.id, color, box: textBounds(w, h, req.anchor!, page.rotation), text, size, rotation: page.rotation };
    const list: Ann[] = [];
    if (req.whiteout) list.push({ id: newId(), kind: "rect", page: page.id, color: [1, 1, 1], box: req.whiteout, width: 0, fill: [1, 1, 1], whiteout: true } satisfies RectAnn);
    if (text.trim()) list.push(textAnn);
    if (list.length) this.add(list);
    if (this.tool === "text") this.setTool("select");
  }

  // ----- markup -----

  applyMarkup(kind: MarkupAnn["kind"], perPage: Map<string, Pt[][]>) {
    const list: Ann[] = [];
    for (const [pageId, quads] of perPage) {
      if (!quads.length) continue;
      list.push({ id: newId(), kind, page: pageId, color: kind === "highlight" ? HIGHLIGHT : this.inkColor, quads, opacity: kind === "highlight" ? HIGHLIGHT_OPACITY : 1 });
    }
    if (list.length) this.add(list, false);
  }

  // ----- signatures -----

  beginPlacing(sig: Signature) {
    this.signatureDialog = null;
    this.tool = "select";
    this.selected = null;
    this.placing = sig;
    this.change();
  }

  placeSignature(pageId: string, center: Pt) {
    const sig = this.placing;
    const page = this.pages.find((p) => p.id === pageId);
    if (!sig || !page) return;
    const width = Math.min(SIGNATURE_WIDTH, (shownSize(page.view, page.rotation).w || 600) * 0.6);
    const ink = signatureInk(sig, page.id, center, width, page.rotation, page.view);
    this.placing = null;
    this.add(ink);
    this.say("Signature placed. Drag to move it, or drag the corner dot to resize.");
  }

  // ---------- Pages ----------

  private async pageEdit(run: () => Promise<PageEdit>, after?: (r: PageEdit) => void) {
    if (this.locked || !this.base || this.busy) return;
    this.busy = true;
    this.change();
    try {
      const r = await run();
      this.checkpoint();
      await this.setBase(r.base, r.pages);
      after?.(r);
      const ids = new Set(this.pages.map((p) => p.id));
      this.anns = this.anns.filter((a) => ids.has(a.page));
    } catch (e) {
      this.fail(e);
      return;
    }
    this.busy = false;
    this.change();
    this.syncWindow();
  }

  movePage(from: number, to: number) {
    if (from === to || from < 0 || from >= this.pages.length) return;
    const order = this.pages.map((_, i) => i);
    const [m] = order.splice(from, 1);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, m);
    void this.pageEdit(() => movePages(this.base!, this.pages, order), () => (this.current = order.indexOf(from)));
  }

  rotatePage(index: number, delta: number) {
    void this.pageEdit(() => rotatePage(this.base!, this.pages, index, delta));
  }

  deletePage(index: number) {
    if (this.pages.length <= 1) return this.fail(new Error("A PDF needs at least one page."));
    void this.pageEdit(() => deletePage(this.base!, this.pages, index), () => (this.current = Math.min(index, this.pages.length - 1)));
  }

  insertBlankPage(at: number) {
    const ref = this.pages[Math.max(0, at - 1)];
    const size: [number, number] | undefined = ref ? [ref.view[2] - ref.view[0], ref.view[3] - ref.view[1]] : undefined;
    void this.pageEdit(() => insertBlankPage(this.base!, this.pages, at, size), () => (this.current = at));
  }

  async insertFromFile(at: number) {
    const picked = await api.pick({ title: "Insert Pages From", multi: false });
    if (!picked.length) return;
    try {
      const file = await api.readFile(picked[0].path);
      const other = await importPdf(file.bytes);
      await this.pageEdit(
        () => insertPdf(this.base!, this.pages, at, other),
        () => {
          this.anns = [...this.anns, ...other.anns];
          this.current = at;
        },
      );
      this.say(`Inserted ${other.pages.length} page${other.pages.length === 1 ? "" : "s"} from ${picked[0].name}.`);
    } catch (e) {
      this.fail(e instanceof LockedPdfError ? new Error(`${picked[0].name} is encrypted, so its pages cannot be copied.`) : e);
    }
  }

  async exportPage(index: number) {
    if (!this.base) return;
    try {
      const bytes = await exportPage(this.base, this.pages, this.anns, index);
      const saved = await api.saveAs({ defaultName: `${this.title} (page ${index + 1}).pdf`, bytes, title: "Export Page", reveal: true });
      if (saved) this.say(`Page ${index + 1} exported.`);
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Saving ----------

  private async bytes(flatten = false): Promise<Uint8Array> {
    if (!this.base) throw new Error("This document cannot be saved.");
    return exportPdf(this.base, this.pages, this.anns, { flatten });
  }

  async save(): Promise<boolean> {
    if (this.locked) {
      this.fail(new Error("This PDF is encrypted, so LahLah PDF cannot save changes to it."));
      return false;
    }
    if (!this.path) return this.saveAs();
    try {
      const bytes = await this.bytes();
      await api.save(this.path, bytes);
      this.markSaved();
      this.say("Saved.");
      this.syncWindow();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async saveAs(): Promise<boolean> {
    if (this.locked) return false;
    try {
      const bytes = await this.bytes();
      const target = await api.saveAs({ defaultName: this.name, bytes, becomesDocument: true });
      if (!target) return false;
      this.path = target;
      this.name = target.split(/[\\/]/).pop() ?? this.name;
      this.markSaved();
      this.say("Saved.");
      this.syncWindow();
      return true;
    } catch (e) {
      this.fail(e);
      return false;
    }
  }

  async saveAndClose() {
    if (await this.save()) await api.closeWindow();
  }

  async exportFlattened() {
    if (this.locked || !this.base) return;
    try {
      const bytes = await this.bytes(true);
      const target = await api.saveAs({ defaultName: flattenedName(this.name), bytes, title: "Export Flattened Copy", reveal: true });
      if (target) this.say(`Flattened copy saved: ${target.split(/[\\/]/).pop()}. Its signatures can no longer be moved or removed.`);
    } catch (e) {
      this.fail(e);
    }
  }

  // ---------- Printing ----------

  async print() {
    if (this.printing || !this.hasDoc) return;
    this.printing = true;
    this.say("Preparing to print…");
    let doc: PdfJsDoc | null = null;
    try {
      doc = this.locked ? await openPdfJs(this.lockedBytes!, this.password) : await openPdfJs(await this.bytes(true));
      const images: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 2 }); // 144 dpi
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        await page.render({ canvas, viewport: vp, background: "#ffffff" }).promise;
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
        if (blob) images.push(URL.createObjectURL(blob));
      }
      this.printImages = images;
      this.change();
      await new Promise((r) => setTimeout(r, 150));
      await Promise.all([...document.querySelectorAll<HTMLImageElement>("#print-root img")].map((img) => (img.complete ? null : new Promise((r) => (img.onload = img.onerror = r)))));
      this.notice = null;
      this.change();
      await api.print();
    } catch (e) {
      this.fail(e);
    } finally {
      closePdfJs(doc);
      for (const u of this.printImages) URL.revokeObjectURL(u);
      this.printImages = [];
      this.printing = false;
      this.change();
    }
  }

  // ---------- View ----------

  setScale(scale: number) {
    this.scale = Math.min(5, Math.max(0.2, scale));
    this.fitWidth = false;
    this.change();
  }
  zoom(factor: number) {
    this.setScale(Math.round(this.scale * factor * 100) / 100);
  }
  setMode(mode: Mode) {
    this.mode = mode;
    this.fitWidth = true;
    this.change();
  }
  goTo(page: number, box?: Box) {
    if (!this.pages.length) return;
    this.current = Math.max(0, Math.min(this.pages.length - 1, page));
    this.scrollRequest = { page: this.current, box, n: (this.scrollRequest?.n ?? 0) + 1 };
    this.change();
  }

  // ---------- Search ----------

  private async pageText(i: number) {
    const key = `${this.pdfVersion}:${i}`;
    const hit = this.textCache.get(key);
    if (hit) return hit;
    const content = await this.proxies[i].getTextContent();
    let str = "";
    const items: { start: number; end: number; tx: number[]; w: number; h: number }[] = [];
    for (const it of content.items) {
      if (!("str" in it)) continue;
      const start = str.length;
      str += it.str;
      items.push({ start, end: str.length, tx: it.transform, w: it.width, h: it.height });
      str += it.hasEOL ? "\n" : "";
    }
    const v = { str, items };
    this.textCache.set(key, v);
    return v;
  }

  async search(query: string) {
    this.query = query;
    const q = query.trim().toLowerCase();
    this.hits = [];
    this.hitIndex = 0;
    this.searched = !!q;
    if (!q || !this.proxies.length) return this.change();
    const hits: SearchHit[] = [];
    for (let i = 0; i < this.proxies.length; i++) {
      const { str, items } = await this.pageText(i);
      const hay = str.toLowerCase();
      let from = 0;
      for (;;) {
        const at = hay.indexOf(q, from);
        if (at < 0) break;
        from = at + q.length;
        const boxes: Box[] = [];
        for (const it of items) {
          const s = Math.max(at, it.start), e = Math.min(at + q.length, it.end);
          if (s >= e) continue;
          const len = it.end - it.start || 1;
          const [a, b, , d, x, y] = it.tx;
          const h = it.h || Math.hypot(b, d) || 10;
          if (Math.abs(b) > 0.01) {
            // Vertical or slanted text: mark the whole item.
            boxes.push({ x: x - h, y, w: h * 1.2, h: it.w || h });
            continue;
          }
          const x0 = x + ((s - it.start) / len) * it.w * Math.sign(a || 1);
          const w = ((e - s) / len) * it.w;
          boxes.push({ x: x0, y: y - h * 0.22, w, h: h * 1.15 });
        }
        if (boxes.length) hits.push({ page: i, boxes });
      }
      if (hits.length > 2000) break;
    }
    this.hits = hits;
    this.change();
    if (hits.length) this.goTo(hits[0].page, hits[0].boxes[0]);
  }

  nextHit(step: number) {
    if (!this.hits.length) return;
    this.hitIndex = (this.hitIndex + step + this.hits.length) % this.hits.length;
    const h = this.hits[this.hitIndex];
    this.goTo(h.page, h.boxes[0]);
  }

  clearSearch() {
    this.query = "";
    this.hits = [];
    this.searched = false;
    this.change();
  }
}

export async function loadSignatures(): Promise<Signature[]> {
  const list = await api.listSignatures();
  return list.map(parseSignature).filter((s): s is Signature => !!s);
}

// One editor per window.
export const editor = new Editor();

export function useEditor(): Editor {
  useSyncExternalStore(editor.subscribe, editor.getVersion);
  return editor;
}

export { annBox };
