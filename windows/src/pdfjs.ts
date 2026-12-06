// pdf.js set-up: the worker and the run-time files copied by scripts/copy-pdfjs.mjs.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const asset = (p: string) => new URL(`./pdfjs/${p}/`, document.baseURI).href;

export type PdfJsDoc = pdfjs.PDFDocumentProxy;
export type PdfJsPage = pdfjs.PDFPageProxy;
export const { AnnotationMode, TextLayer, PasswordResponses } = pdfjs;

const tasks = new WeakMap<PdfJsDoc, pdfjs.PDFDocumentLoadingTask>();

/** Opens bytes with pdf.js. pdf.js takes ownership of the buffer it is given, so pass a copy. */
export async function openPdfJs(data: Uint8Array, password?: string): Promise<PdfJsDoc> {
  const task = pdfjs.getDocument({
    data: data.slice(),
    password,
    cMapUrl: asset("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: asset("standard_fonts"),
    wasmUrl: asset("wasm"),
    iccUrl: asset("iccs"),
    enableXfa: false,
  });
  const doc = await task.promise;
  tasks.set(doc, task);
  return doc;
}

/** Frees a document and its worker resources. */
export function closePdfJs(doc: PdfJsDoc | null | undefined) {
  if (doc) void tasks.get(doc)?.destroy();
}

export function isPasswordError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "PasswordException";
}

export function isWrongPassword(e: unknown): boolean {
  return isPasswordError(e) && (e as { code?: number }).code === pdfjs.PasswordResponses.INCORRECT_PASSWORD;
}
