// Turns the text selected in pdf.js text layers into page-space boxes, one per line.
import type { Box, Pt } from "../shared/types";
import type { Viewport } from "./viewport";

export interface PageHandle {
  id: string;
  el: HTMLElement; // the page container (canvas, text layer and drawing layer share its origin)
  vp: Viewport;
}

/** Registered by each visible page so selections can be mapped back to page space. */
export const pageHandles = new Map<string, PageHandle>();

interface Line {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function mergeLines(rects: DOMRect[]): Line[] {
  const sorted = rects
    .filter((r) => r.width > 0.5 && r.height > 0.5)
    .map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))
    .sort((a, b) => a.top - b.top || a.left - b.left);
  if (!sorted.length) return [];
  const heights = sorted.map((r) => r.bottom - r.top).sort((a, b) => a - b);
  const median = heights[Math.floor(heights.length / 2)];
  const widths = sorted.map((r) => r.right - r.left).sort((a, b) => a - b);
  // Text running down the screen (a page turned 90°): keep each run as it is.
  const medianWidth = widths[Math.floor(widths.length / 2)];
  if (medianWidth < median * 0.8) return sorted.filter((r) => r.right - r.left <= medianWidth * 3);
  const lines: Line[] = [];
  for (const r of sorted) {
    const h = r.bottom - r.top;
    if (h > median * 3) continue; // the text layer's own box, not a run of text
    const line = lines.find((l) => {
      const overlap = Math.min(l.bottom, r.bottom) - Math.max(l.top, r.top);
      const gap = Math.max(l.left, r.left) - Math.min(l.right, r.right);
      return overlap > Math.min(h, l.bottom - l.top) * 0.5 && gap < h * 1.5;
    });
    if (line) {
      line.left = Math.min(line.left, r.left);
      line.right = Math.max(line.right, r.right);
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
    } else lines.push({ ...r });
  }
  return lines;
}

export interface SelectionBoxes {
  text: string;
  perPage: Map<string, Box[]>;
}

/** The current selection, as page-space boxes grouped by page id. Null when nothing is selected in a page. */
export function readSelection(): SelectionBoxes | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const rects: DOMRect[] = [];
  for (let i = 0; i < sel.rangeCount; i++) rects.push(...sel.getRangeAt(i).getClientRects());
  const perPage = new Map<string, Box[]>();
  for (const line of mergeLines(rects)) {
    const cx = (line.left + line.right) / 2, cy = (line.top + line.bottom) / 2;
    for (const h of pageHandles.values()) {
      const pr = h.el.getBoundingClientRect();
      if (cx < pr.left || cx > pr.right || cy < pr.top || cy > pr.bottom) continue;
      const a = h.vp.toPage(line.left - pr.left, line.top - pr.top);
      const b = h.vp.toPage(line.right - pr.left, line.bottom - pr.top);
      const box: Box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
      if (!perPage.has(h.id)) perPage.set(h.id, []);
      perPage.get(h.id)!.push(box);
      break;
    }
  }
  if (!perPage.size) return null;
  return { text: sel.toString(), perPage };
}

/** A box as a /QuadPoints quad: upper-left, upper-right, lower-left, lower-right. */
export function boxQuad(b: Box): Pt[] {
  return [
    [b.x, b.y + b.h],
    [b.x + b.w, b.y + b.h],
    [b.x, b.y],
    [b.x + b.w, b.y],
  ];
}

export function union(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
