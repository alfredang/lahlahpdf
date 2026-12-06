// Saved handwritten signatures: vector strokes, so they stay sharp at any size and become a
// standard PDF ink annotation when placed. The JSON matches the Mac app's Signature (Codable):
// points are [x, y] pairs and createdAt is seconds since 1 January 2001.
import { boxOfPoints, rotateCCW, smooth, thin } from "./geometry";
import type { InkAnn, Pt, RGB } from "./types";
import { SIGNATURE_INK, newId } from "./types";

export interface Signature {
  id: string;
  name: string;
  /** Seconds since 2001-01-01T00:00:00Z (Apple reference date). */
  createdAt: number;
  /** "pc" = drawn on this computer, "phone" = drawn on a phone, "mac" = made by the Mac app. */
  source: "pc" | "phone" | "mac";
  /** Smoothed strokes in unit space: x and y in 0...1, origin top-left, y grows down. */
  strokes: Pt[][];
  /** Width ÷ height of the signature box. */
  aspectRatio: number;
}

const APPLE_EPOCH_MS = Date.UTC(2001, 0, 1);
export const toAppleTime = (ms: number) => (ms - APPLE_EPOCH_MS) / 1000;
export const fromAppleTime = (s: number) => new Date(APPLE_EPOCH_MS + s * 1000);

export function uuid(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().toUpperCase();
  return newId("s").toUpperCase();
}

/**
 * Builds a signature from raw strokes in any top-left-origin space (a canvas on this computer or
 * a phone's browser canvas). Returns null when nothing was drawn.
 */
export function makeSignature(name: string, source: Signature["source"], raw: Pt[][], now = Date.now()): Signature | null {
  const cleaned = raw.map((s) => thin(s.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])), 1)).filter((s) => s.length > 0);
  const box = boxOfPoints(cleaned.flat());
  if (!box) return null;

  const pad = Math.max(box.w, box.h) * 0.05 + 2;
  let width = box.w + 2 * pad;
  let height = box.h + 2 * pad;
  // Keep the box between 1:2 and 8:1 so a dot or a flat line still places sensibly.
  if (width / height > 8) height = width / 8;
  if (width / height < 0.5) width = height * 0.5;
  const ox = box.x + box.w / 2 - width / 2;
  const oy = box.y + box.h / 2 - height / 2;

  const strokes = cleaned.map((s) => smooth(s).map(([x, y]): Pt => [round((x - ox) / width), round((y - oy) / height)]));
  return { id: uuid(), name: name.trim() || "Signature", createdAt: toAppleTime(now), source, strokes, aspectRatio: width / height };
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** Validates a parsed JSON value as a Signature (files may come from the Mac app or be hand-edited). */
export function parseSignature(v: unknown): Signature | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string" || !Array.isArray(o.strokes)) return null;
  const aspect = Number(o.aspectRatio);
  if (!(aspect > 0)) return null;
  const strokes: Pt[][] = [];
  for (const s of o.strokes) {
    if (!Array.isArray(s)) return null;
    const pts: Pt[] = [];
    for (const p of s) {
      if (Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])) pts.push([Number(p[0]), Number(p[1])]);
      else if (p && typeof p === "object" && Number.isFinite((p as { x: number }).x)) pts.push([(p as { x: number }).x, (p as { y: number }).y]);
      else return null;
    }
    strokes.push(pts);
  }
  const source = o.source === "phone" || o.source === "mac" ? o.source : "pc";
  return { id: o.id, name: o.name, createdAt: Number(o.createdAt) || 0, source, strokes, aspectRatio: aspect };
}

/**
 * An ink annotation showing the signature upright on screen, centred on `center` (page space),
 * `displayWidth` points wide, on a page shown rotated clockwise by `pageRotation`.
 */
export function signatureInk(sig: Signature, pageId: string, center: Pt, displayWidth: number, pageRotation: number, view: [number, number, number, number], color: RGB = SIGNATURE_INK): InkAnn {
  const w = displayWidth;
  const h = w / sig.aspectRatio;
  // Upright frame (y up), rotated counter-clockwise by the page rotation, so the clockwise rotation
  // applied on display turns it back upright.
  const corners = ([[0, 0], [w, 0], [0, h], [w, h]] as Pt[]).map((p) => rotateCCW(p, pageRotation));
  const minX = Math.min(...corners.map((p) => p[0]));
  const minY = Math.min(...corners.map((p) => p[1]));
  const fw = Math.max(...corners.map((p) => p[0])) - minX;
  const fh = Math.max(...corners.map((p) => p[1])) - minY;

  let bx = center[0] - fw / 2;
  let by = center[1] - fh / 2;
  // Keep it on the page.
  const [vx0, vy0, vx1, vy1] = view;
  bx = Math.min(Math.max(bx, vx0), Math.max(vx0, vx1 - fw));
  by = Math.min(Math.max(by, vy0), Math.max(vy0, vy1 - fh));

  const paths = sig.strokes.map((s) =>
    s.map(([ux, uy]): Pt => {
      const [rx, ry] = rotateCCW([ux * w, (1 - uy) * h], pageRotation);
      return [bx + rx - minX, by + ry - minY];
    }),
  );
  return { id: newId(), kind: "ink", page: pageId, color, paths, width: Math.max(1, Math.min(3, w * 0.012)), opacity: 1, signature: true };
}

/** SVG path data for a signature fitted in a box of the given size (top-left origin), for previews. */
export function signaturePathData(sig: Signature, boxW: number, boxH: number): string {
  let w = boxW;
  let h = w / sig.aspectRatio;
  if (h > boxH) {
    h = boxH;
    w = h * sig.aspectRatio;
  }
  const ox = (boxW - w) / 2, oy = (boxH - h) / 2;
  const f = (v: number) => (Math.round(v * 100) / 100).toString();
  return sig.strokes
    .filter((s) => s.length)
    .map((s) => {
      const pts = s.map(([x, y]) => `${f(ox + x * w)} ${f(oy + y * h)}`);
      return s.length === 1 ? `M${pts[0]}l0.5 0` : `M${pts[0]}L${pts.slice(1).join(" ")}`;
    })
    .join("");
}
