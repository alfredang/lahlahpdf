// Draws a page's annotations over the rendered page, in screen pixels. Used interactively on the
// page (select, move, resize, double-click to edit) and statically on thumbnails.
import type { PointerEvent as ReactPointerEvent } from "react";
import { annBox, movable, norm, resizable, scale as scaleAnn, translate, textLines } from "../shared/geometry";
import type { Ann, Pt, RGB } from "../shared/types";
import { BASELINE, LINE_HEIGHT, TEXT_PAD_X, TEXT_PAD_Y } from "../shared/types";
import type { Editor } from "./editor";
import type { Viewport } from "./viewport";

export const css = (c: RGB, alpha = 1) => `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${alpha})`;

function pathData(vp: Viewport, path: Pt[]): string {
  if (!path.length) return "";
  const pts = path.map((p) => vp.toScreen(p));
  const f = (v: number) => v.toFixed(2);
  if (pts.length === 1) return `M${f(pts[0][0])} ${f(pts[0][1])}l0.01 0`;
  return `M${f(pts[0][0])} ${f(pts[0][1])}` + pts.slice(1).map((p) => `L${f(p[0])} ${f(p[1])}`).join("");
}

function quadPoints(vp: Viewport, q: Pt[]): string {
  const [ul, ur, ll, lr] = q.map((p) => vp.toScreen(p));
  return [ul, ur, lr, ll].map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(" ");
}

function Shape({ a, vp, pageRotation }: { a: Ann; vp: Viewport; pageRotation: number }) {
  const s = vp.scale;
  switch (a.kind) {
    case "ink":
      return <path d={a.paths.map((p) => pathData(vp, p)).join("")} fill="none" stroke={css(a.color)} strokeOpacity={a.opacity} strokeWidth={Math.max(0.6, a.width * s)} strokeLinecap="round" strokeLinejoin="round" />;
    case "highlight":
      return (
        <g style={{ mixBlendMode: "multiply" }}>
          {a.quads.map((q, i) => (
            <polygon key={i} points={quadPoints(vp, q)} fill={css(a.color)} fillOpacity={a.opacity} />
          ))}
        </g>
      );
    case "underline":
    case "strikeout":
      return (
        <g stroke={css(a.color)} strokeOpacity={a.opacity}>
          {a.quads.map((q, i) => {
            const [ul, , ll, lr] = q;
            const height = Math.hypot(ul[0] - ll[0], ul[1] - ll[1]) || 1;
            const t = Math.max(0.5, height * 0.07);
            const ux = (ul[0] - ll[0]) / height, uy = (ul[1] - ll[1]) / height;
            const k = a.kind === "underline" ? t * 1.2 : height * 0.45;
            const p = vp.toScreen([ll[0] + ux * k, ll[1] + uy * k]);
            const r = vp.toScreen([lr[0] + ux * k, lr[1] + uy * k]);
            return <line key={i} x1={p[0]} y1={p[1]} x2={r[0]} y2={r[1]} strokeWidth={Math.max(1, t * s)} />;
          })}
        </g>
      );
    case "rect": {
      const r = vp.boxToScreen(a.box);
      const w = a.width * s;
      return <rect x={r.left + w / 2} y={r.top + w / 2} width={Math.max(0, r.width - w)} height={Math.max(0, r.height - w)} fill={a.fill ? css(a.fill) : "none"} stroke={a.width > 0 ? css(a.color) : "none"} strokeWidth={w} />;
    }
    case "note": {
      const r = vp.boxToScreen(a.box);
      const k = r.width / 22;
      return (
        <g transform={`translate(${r.left} ${r.top}) scale(${k})`}>
          <path d="M1.5 1.5H20.5V15L15 20.5H1.5Z" fill={css(a.color)} stroke="#5a4d26" strokeWidth="1" strokeLinejoin="round" />
          <path d="M15 20.5V15H20.5" fill="none" stroke="#5a4d26" strokeWidth="1" />
          <path d="M5 6H17M5 10H17M5 14H13" stroke="#5a4d26" strokeWidth="0.9" />
        </g>
      );
    }
    case "text": {
      const r = vp.boxToScreen(a.box);
      // The text reads upright on a page shown at a.rotation. Turn it by the difference.
      const turn = norm(pageRotation - a.rotation);
      const quarter = norm(a.rotation) % 180 !== 0;
      const W = (quarter ? a.box.h : a.box.w) * s;
      const H = (quarter ? a.box.w : a.box.h) * s;
      const lines = textLines(a.text);
      return (
        <g transform={`translate(${r.left + r.width / 2} ${r.top + r.height / 2}) rotate(${turn})`}>
          <text x={-W / 2 + TEXT_PAD_X * s} y={-H / 2} fill={css(a.color)} fontFamily="Helvetica, Arial, sans-serif" fontSize={a.size * s} style={{ whiteSpace: "pre" }}>
            {lines.map((line, i) => (
              <tspan key={i} x={-W / 2 + TEXT_PAD_X * s} y={-H / 2 + (TEXT_PAD_Y + (i * LINE_HEIGHT + BASELINE) * a.size) * s}>
                {line || " "}
              </tspan>
            ))}
          </text>
        </g>
      );
    }
  }
}

/** Static drawing (thumbnails, print previews). */
export function StaticAnnotations({ anns, vp, pageRotation }: { anns: Ann[]; vp: Viewport; pageRotation: number }) {
  return (
    <svg className="ann-layer static" width={vp.width} height={vp.height}>
      {anns.map((a) => (
        <Shape key={a.id} a={a} vp={vp} pageRotation={pageRotation} />
      ))}
    </svg>
  );
}

type Drag = { kind: "move" | "resize"; id: string; start: [number, number]; orig: Ann; moved: boolean };

/** Interactive drawing for one page. */
export function AnnotationLayer({ editor, anns, vp, pageRotation, interactive }: { editor: Editor; anns: Ann[]; vp: Viewport; pageRotation: number; interactive: boolean }) {
  const sel = anns.find((a) => a.id === editor.selected);

  const startDrag = (e: ReactPointerEvent, a: Ann, kind: Drag["kind"]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    editor.select(a.id);
    if (kind === "move" && !movable(a)) return;
    const drag: Drag = { kind, id: a.id, start: [e.clientX, e.clientY], orig: a, moved: false };
    const box0 = vp.boxToScreen(annBox(a));
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - drag.start[0], dy = ev.clientY - drag.start[1];
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      if (!drag.moved) {
        drag.moved = true;
        editor.checkpoint();
      }
      let next: Ann;
      if (drag.kind === "move") {
        const [px, py] = vp.deltaToPage(dx, dy);
        next = translate(drag.orig, px, py);
      } else {
        const minPx = 8;
        let kx = Math.max(minPx, box0.width + dx) / Math.max(1, box0.width);
        let ky = Math.max(minPx, box0.height + dy) / Math.max(1, box0.height);
        if (drag.orig.kind === "ink") kx = ky = Math.max(kx, ky);
        const anchor = vp.toPage(box0.left, box0.top);
        const quarter = norm(pageRotation) % 180 !== 0;
        next = scaleAnn(drag.orig, anchor, quarter ? ky : kx, quarter ? kx : ky);
      }
      editor.anns = editor.anns.map((x) => (x.id === drag.id ? next : x));
      editor.change();
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (drag.moved) editor.syncWindow();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const selBox = sel ? vp.boxToScreen(annBox(sel)) : null;

  return (
    <svg className={`ann-layer${interactive ? " interactive" : ""}`} width={vp.width} height={vp.height}>
      {anns.map((a) => {
        const b = vp.boxToScreen(annBox(a));
        const hit =
          a.kind === "ink" ? (
            <path d={a.paths.map((p) => pathData(vp, p)).join("")} fill="none" stroke="transparent" strokeWidth={Math.max(12, a.width * vp.scale + 10)} strokeLinecap="round" strokeLinejoin="round" />
          ) : a.kind === "highlight" || a.kind === "underline" || a.kind === "strikeout" ? (
            <g fill="transparent">
              {a.quads.map((q, i) => (
                <polygon key={i} points={quadPoints(vp, q)} />
              ))}
            </g>
          ) : (
            <rect x={b.left} y={b.top} width={Math.max(6, b.width)} height={Math.max(6, b.height)} fill="transparent" />
          );
        return (
          <g
            key={a.id}
            data-ann={a.id}
            className={`ann ${movable(a) ? "movable" : ""}`}
            onPointerDown={interactive ? (e) => startDrag(e, a, "move") : undefined}
            onDoubleClick={interactive && (a.kind === "text" || a.kind === "note") ? () => editor.requestEdit(a) : undefined}
          >
            <Shape a={a} vp={vp} pageRotation={pageRotation} />
            {interactive && hit}
            {a.kind === "note" && <title>{a.text}</title>}
          </g>
        );
      })}
      {sel && selBox && interactive && (
        <g className="selection">
          <rect
            x={selBox.left - 3}
            y={selBox.top - 3}
            width={selBox.width + 6}
            height={selBox.height + 6}
            // A selected item moves from anywhere inside its box, not only from its strokes.
            className={movable(sel) ? "grab" : undefined}
            onPointerDown={movable(sel) ? (e) => startDrag(e, sel, "move") : undefined}
            onDoubleClick={sel.kind === "text" || sel.kind === "note" ? () => editor.requestEdit(sel) : undefined}
          />
          {resizable(sel) && <circle cx={selBox.left + selBox.width + 3} cy={selBox.top + selBox.height + 3} r={6} onPointerDown={(e) => startDrag(e, sel, "resize")} />}
        </g>
      )}
    </svg>
  );
}
