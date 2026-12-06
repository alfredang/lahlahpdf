// The document model shared by the window, the PDF reader/writer and the tests.
// Pure: no DOM and no Node imports.
//
// Coordinates are PDF user space of the page as stored (y grows up, before the page's /Rotate),
// the same space as an annotation's /Rect. pdf.js viewports map this space to the screen.

export type RGB = [number, number, number]; // 0...1
export type Pt = [number, number];

/** An axis-aligned box in page space; (x, y) is the bottom-left corner. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageInfo {
  /** Stable id, kept while pages are reordered, so annotations follow their page. */
  id: string;
  /** Crop box [x0, y0, x1, y1] in page space. */
  view: [number, number, number, number];
  /** 0, 90, 180 or 270: clockwise rotation applied when the page is shown. */
  rotation: number;
}

interface AnnBase {
  id: string;
  /** PageInfo.id of the page it sits on. */
  page: string;
  color: RGB;
}

/** Freehand drawing or a placed signature (/Ink). Paths are absolute page-space points. */
export interface InkAnn extends AnnBase {
  kind: "ink";
  paths: Pt[][];
  width: number;
  opacity: number;
  signature: boolean;
}

/** Text markup. Each quad is four points in /QuadPoints order: upper-left, upper-right, lower-left, lower-right. */
export interface MarkupAnn extends AnnBase {
  kind: "highlight" | "underline" | "strikeout";
  quads: Pt[][];
  opacity: number;
}

/** A text box (/FreeText). `rotation` is the clockwise page rotation it was written for: it reads upright on that page. */
export interface TextAnn extends AnnBase {
  kind: "text";
  box: Box;
  text: string;
  size: number;
  rotation: number;
}

/** A sticky note (/Text). */
export interface NoteAnn extends AnnBase {
  kind: "note";
  box: Box;
  text: string;
}

/** A rectangle (/Square). A whiteout is a white-filled box with no border. */
export interface RectAnn extends AnnBase {
  kind: "rect";
  box: Box;
  width: number;
  fill: RGB | null;
  whiteout: boolean;
}

export type Ann = InkAnn | MarkupAnn | TextAnn | NoteAnn | RectAnn;
export type AnnKind = Ann["kind"];

export const SIGNATURE_MARKER = "LahLah PDF Signature";
export const WHITEOUT_MARKER = "LahLah PDF Whiteout";
export const CREATOR = "LahLah PDF";

export const DEFAULT_INK: RGB = [1, 0.231, 0.188]; // systemRed
export const SIGNATURE_INK: RGB = [0.04, 0.1, 0.33];
export const HIGHLIGHT: RGB = [1, 0.86, 0.1];
export const HIGHLIGHT_OPACITY = 0.55;
export const NOTE_YELLOW: RGB = [1, 0.84, 0.2];
export const NOTE_SIZE = 22;

/** Padding inside a text box, matching the Mac app (width + 12, height + 8). */
export const TEXT_PAD_X = 6;
export const TEXT_PAD_Y = 4;
export const LINE_HEIGHT = 1.2; // × font size
export const BASELINE = 0.856; // first baseline below the top of a line box, × font size (Helvetica)

let counter = 0;
export function newId(prefix = "a"): string {
  counter = (counter + 1) % 1_000_000;
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}
