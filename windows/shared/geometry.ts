// Geometry for annotations: bounds, moving, resizing, smoothing, text boxes on rotated pages.
import { StandardFontEmbedder, StandardFonts } from "pdf-lib";
import type { Ann, Box, Pt } from "./types";
import { LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from "./types";

export const norm = (deg: number) => (((Math.round(deg / 90) * 90) % 360) + 360) % 360;

export function boxOfPoints(points: Pt[]): Box | null {
  if (points.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function inset(b: Box, d: number): Box {
  return { x: b.x + d, y: b.y + d, w: Math.max(0, b.w - 2 * d), h: Math.max(0, b.h - 2 * d) };
}

/** The annotation's /Rect: what it covers on the page. */
export function annBox(a: Ann): Box {
  switch (a.kind) {
    case "ink": {
      const b = boxOfPoints(a.paths.flat()) ?? { x: 0, y: 0, w: 0, h: 0 };
      return inset(b, -(a.width / 2 + 1));
    }
    case "highlight":
    case "underline":
    case "strikeout":
      return boxOfPoints(a.quads.flat()) ?? { x: 0, y: 0, w: 0, h: 0 };
    default:
      return a.box;
  }
}

export const movable = (a: Ann) => a.kind === "ink" || a.kind === "text" || a.kind === "note" || a.kind === "rect";
export const resizable = (a: Ann) => a.kind === "ink" || a.kind === "rect";

export function translate(a: Ann, dx: number, dy: number): Ann {
  const mv = (p: Pt): Pt => [p[0] + dx, p[1] + dy];
  switch (a.kind) {
    case "ink":
      return { ...a, paths: a.paths.map((s) => s.map(mv)) };
    case "highlight":
    case "underline":
    case "strikeout":
      return { ...a, quads: a.quads.map((q) => q.map(mv)) };
    default:
      return { ...a, box: { ...a.box, x: a.box.x + dx, y: a.box.y + dy } };
  }
}

/** Scales about the page-space point `anchor` by kx along x and ky along y. */
export function scale(a: Ann, anchor: Pt, kx: number, ky: number): Ann {
  const sc = (p: Pt): Pt => [anchor[0] + (p[0] - anchor[0]) * kx, anchor[1] + (p[1] - anchor[1]) * ky];
  switch (a.kind) {
    case "ink":
      return { ...a, paths: a.paths.map((s) => s.map(sc)), width: a.signature ? a.width * Math.sqrt(kx * ky) : a.width };
    case "rect": {
      const [ax, ay] = sc([a.box.x, a.box.y]);
      const [bx, by] = sc([a.box.x + a.box.w, a.box.y + a.box.h]);
      return { ...a, box: { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) } };
    }
    default:
      return a;
  }
}

/** Drops points closer than `min` to the previous kept point (keeps the last point). */
export function thin(points: Pt[], min: number): Pt[] {
  if (points.length === 0) return [];
  let last = points[0];
  const out: Pt[] = [last];
  for (const p of points.slice(1)) {
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) {
      out.push(p);
      last = p;
    }
  }
  const end = points[points.length - 1];
  if (out.length > 1 && (end[0] !== out[out.length - 1][0] || end[1] !== out[out.length - 1][1])) out.push(end);
  return out;
}

/** Quadratic midpoint smoothing, sampled into a dense polyline: /InkList stores points only. */
export function smooth(pts: Pt[], samples = 5): Pt[] {
  if (pts.length <= 2) return pts;
  const out: Pt[] = [pts[0]];
  let start = pts[0];
  for (let i = 1; i < pts.length - 1; i++) {
    const c = pts[i];
    const end: Pt = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2];
    for (let s = 1; s <= samples; s++) {
      const t = s / samples, u = 1 - t;
      out.push([u * u * start[0] + 2 * u * t * c[0] + t * t * end[0], u * u * start[1] + 2 * u * t * c[1] + t * t * end[1]]);
    }
    start = end;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Rotates p counter-clockwise (y up) by `deg` degrees about the origin. */
export function rotateCCW([x, y]: Pt, deg: number): Pt {
  switch (norm(deg)) {
    case 90:
      return [-y, x];
    case 180:
      return [-x, -y];
    case 270:
      return [y, -x];
    default:
      return [x, y];
  }
}

// ---------- Text boxes ----------

const helvetica = StandardFontEmbedder.for(StandardFonts.Helvetica as never);

/** Replaces characters Helvetica (WinAnsi) cannot encode with "?". The annotation's /Contents keeps the real text. */
export function winAnsi(text: string): string {
  let out = "";
  for (const ch of text) {
    if (ch === "\n") {
      out += ch;
      continue;
    }
    try {
      helvetica.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

export function textWidth(line: string, size: number): number {
  return helvetica.widthOfTextAtSize(winAnsi(line), size);
}

export function textLines(text: string): string[] {
  return (text.length ? text : " ").replace(/\r\n?/g, "\n").split("\n");
}

/** Upright size (as read on screen) of a text box holding `text`. */
export function textSize(text: string, size: number): { w: number; h: number } {
  const lines = textLines(text);
  const w = Math.max(...lines.map((l) => textWidth(l, size)), size * 0.5);
  return { w: Math.ceil(w) + 2 * TEXT_PAD_X, h: Math.ceil(lines.length * size * LINE_HEIGHT) + 2 * TEXT_PAD_Y };
}

/**
 * Page-space box for an upright text box of size w × h whose top-left corner as seen on screen
 * is `anchor`. On 90°/270° pages the page-space width and height are swapped.
 */
export function textBounds(w: number, h: number, anchor: Pt, rotation: number): Box {
  const [x, y] = anchor;
  switch (norm(rotation)) {
    case 90:
      return { x, y, w: h, h: w };
    case 180:
      return { x: x - w, y, w, h };
    case 270:
      return { x: x - h, y: y - w, w: h, h: w };
    default:
      return { x, y: y - h, w, h };
  }
}

/** The page-space corner of `b` that shows top-left on screen. */
export function screenTopLeft(b: Box, rotation: number): Pt {
  switch (norm(rotation)) {
    case 90:
      return [b.x, b.y];
    case 180:
      return [b.x + b.w, b.y];
    case 270:
      return [b.x + b.w, b.y + b.h];
    default:
      return [b.x, b.y + b.h];
  }
}

/** Re-lays out a text box after its text or size changed, keeping its on-screen top-left corner. */
export function refitText<T extends { box: Box; text: string; size: number; rotation: number }>(a: T): T {
  const { w, h } = textSize(a.text, a.size);
  return { ...a, box: textBounds(w, h, screenTopLeft(a.box, a.rotation), a.rotation) };
}
