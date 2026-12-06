// Page space <-> screen pixels, the same transform pdf.js's PageViewport uses
// (so the drawing layer lines up with the rendered page and its text layer).
import type { Box, Pt } from "../shared/types";

export interface Viewport {
  width: number;
  height: number;
  scale: number;
  rotation: number;
  transform: [number, number, number, number, number, number];
  toScreen(p: Pt): Pt;
  toPage(x: number, y: number): Pt;
  /** A page-space distance vector for a screen-space one. */
  deltaToPage(dx: number, dy: number): Pt;
  /** Screen rectangle (left, top, width, height) of a page-space box. */
  boxToScreen(b: Box): { left: number; top: number; width: number; height: number };
}

export function makeViewport(view: [number, number, number, number], rotation: number, scale: number): Viewport {
  const [x0, y0, x1, y1] = view;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let a = 1, b = 0, c = 0, d = -1;
  switch (((rotation % 360) + 360) % 360) {
    case 90: a = 0; b = 1; c = 1; d = 0; break;
    case 180: a = -1; b = 0; c = 0; d = 1; break;
    case 270: a = 0; b = -1; c = -1; d = 0; break;
  }
  let ox: number, oy: number, width: number, height: number;
  if (a === 0) {
    ox = Math.abs(cy - y0) * scale;
    oy = Math.abs(cx - x0) * scale;
    width = (y1 - y0) * scale;
    height = (x1 - x0) * scale;
  } else {
    ox = Math.abs(cx - x0) * scale;
    oy = Math.abs(cy - y0) * scale;
    width = (x1 - x0) * scale;
    height = (y1 - y0) * scale;
  }
  const t: Viewport["transform"] = [a * scale, b * scale, c * scale, d * scale, ox - a * scale * cx - c * scale * cy, oy - b * scale * cx - d * scale * cy];
  const det = t[0] * t[3] - t[1] * t[2];
  const vp: Viewport = {
    width,
    height,
    scale,
    rotation,
    transform: t,
    toScreen: ([x, y]) => [x * t[0] + y * t[2] + t[4], x * t[1] + y * t[3] + t[5]],
    toPage: (sx, sy) => {
      const px = sx - t[4], py = sy - t[5];
      return [(t[3] * px - t[2] * py) / det, (-t[1] * px + t[0] * py) / det];
    },
    deltaToPage: (dx, dy) => [(t[3] * dx - t[2] * dy) / det, (-t[1] * dx + t[0] * dy) / det],
    boxToScreen: (bx) => {
      const p = vp.toScreen([bx.x, bx.y]);
      const q = vp.toScreen([bx.x + bx.w, bx.y + bx.h]);
      return { left: Math.min(p[0], q[0]), top: Math.min(p[1], q[1]), width: Math.abs(q[0] - p[0]), height: Math.abs(q[1] - p[1]) };
    },
  };
  return vp;
}

/** Page size in points as shown (after rotation). */
export function shownSize(view: [number, number, number, number], rotation: number) {
  const w = view[2] - view[0], h = view[3] - view[1];
  return ((rotation / 90) % 2 === 0) ? { w, h } : { w: h, h: w };
}
