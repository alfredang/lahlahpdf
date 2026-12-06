// The pages: pdf.js draws each page and its selectable text; the drawing layer sits on top.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { smooth, thin } from "../shared/geometry";
import { signaturePathData } from "../shared/signature";
import type { Box, PageInfo, Pt } from "../shared/types";
import { AnnotationLayer, css } from "./AnnotationLayer";
import { SIGNATURE_WIDTH, type Editor } from "./editor";
import { AnnotationMode, TextLayer, type PdfJsPage } from "./pdfjs";
import { boxQuad, pageHandles, readSelection } from "./selection";
import { makeViewport, shownSize, type Viewport } from "./viewport";

const GAP = 16;
const PAD = 24;
const MAX_CANVAS_PIXELS = 16_000_000;

function useVisible(ref: React.RefObject<HTMLElement | null>, root: React.RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => setVisible(entries.some((e) => e.isIntersecting)), { root: root.current, rootMargin: "900px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, root]);
  return visible;
}

function PageCanvas({ proxy, info, scale, version }: { proxy: PdfJsPage; info: PageInfo; scale: number; version: number }) {
  const holder = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let dpr = window.devicePixelRatio || 1;
    const base = proxy.getViewport({ scale, rotation: info.rotation });
    while (base.width * base.height * dpr * dpr > MAX_CANVAS_PIXELS && dpr > 0.5) dpr /= 1.5;
    const viewport = proxy.getViewport({ scale: scale * dpr, rotation: info.rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${base.width}px`;
    canvas.style.height = `${base.height}px`;
    const task = proxy.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE, background: "#ffffff" });
    task.promise.then(
      () => {
        if (!cancelled) holder.current?.replaceChildren(canvas);
      },
      () => {},
    );
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [proxy, info.rotation, scale, version]);
  return <div className="page-canvas" ref={holder} />;
}

function PageText({ proxy, info, scale, version }: { proxy: PdfJsPage; info: PageInfo; scale: number; version: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const div = ref.current;
    if (!div) return;
    div.replaceChildren();
    const layer = new TextLayer({ textContentSource: proxy.streamTextContent({ includeMarkedContent: true, disableNormalization: true }), container: div, viewport: proxy.getViewport({ scale, rotation: info.rotation }) });
    layer.render().catch(() => {});
    return () => layer.cancel();
  }, [proxy, info.rotation, scale, version]);
  return <div className="textLayer" ref={ref} />;
}

/** Pointer input for the drawing tools and for placing a signature. */
function ToolCapture({ editor, info, vp }: { editor: Editor; info: PageInfo; vp: Viewport }) {
  const [points, setPoints] = useState<[number, number][] | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const tool = editor.placing ? "place" : editor.tool;
  const local = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as [number, number];
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation(); // the page below would clear the selection this click is about to make
    const p = local(e);
    if (tool === "place") return editor.placeSignature(info.id, vp.toPage(...p));
    if (tool === "text") return editor.requestAddText(info.id, vp.toPage(...p));
    if (tool === "note") return editor.requestAddNote(info.id, vp.toPage(...p));
    if (tool === "draw" || tool === "rect") {
      e.currentTarget.setPointerCapture(e.pointerId);
      setPoints([p]);
    }
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = local(e);
    if (tool === "place") return setHover(p);
    if (!points) return;
    if (tool === "draw") {
      const events = e.nativeEvent.getCoalescedEvents?.() ?? [];
      const r = e.currentTarget.getBoundingClientRect();
      const add = (events.length ? events : [e.nativeEvent]).map((ev) => [ev.clientX - r.left, ev.clientY - r.top] as [number, number]);
      setPoints([...points, ...add]);
    } else setPoints([points[0], p]);
  };
  const up = () => {
    if (!points) return;
    const pts = points;
    setPoints(null);
    if (tool === "draw") {
      const page: Pt[] = smooth(thin(pts.map((p) => vp.toPage(...p)), 0.6 / vp.scale));
      if (!page.length) return;
      editor.add({ id: crypto.randomUUID(), kind: "ink", page: info.id, color: editor.inkColor, paths: [page], width: editor.lineWidth, opacity: 1, signature: false }, false);
    } else if (tool === "rect" && pts.length === 2) {
      const a = vp.toPage(...pts[0]), b = vp.toPage(...pts[1]);
      const box: Box = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
      if (box.w * vp.scale < 4 || box.h * vp.scale < 4) return;
      editor.add({ id: crypto.randomUUID(), kind: "rect", page: info.id, color: editor.inkColor, box, width: editor.lineWidth, fill: null, whiteout: false }, false);
    }
  };

  const preview = (() => {
    if (tool === "place" && hover && editor.placing) {
      const sig = editor.placing;
      const width = Math.min(SIGNATURE_WIDTH, shownSize(info.view, info.rotation).w * 0.6) * vp.scale;
      const height = width / sig.aspectRatio;
      return (
        <g transform={`translate(${hover[0] - width / 2} ${hover[1] - height / 2})`} className="ghost">
          <rect width={width} height={height} rx={4} />
          <path d={signaturePathData(sig, width, height)} />
        </g>
      );
    }
    if (!points) return null;
    if (tool === "draw") return <path d={`M${points.map((p) => p.join(" ")).join("L")}`} fill="none" stroke={css(editor.inkColor)} strokeWidth={editor.lineWidth * vp.scale} strokeLinecap="round" strokeLinejoin="round" />;
    if (tool === "rect" && points.length === 2) {
      const [a, b] = points;
      return <rect x={Math.min(a[0], b[0])} y={Math.min(a[1], b[1])} width={Math.abs(b[0] - a[0])} height={Math.abs(b[1] - a[1])} fill="none" stroke={css(editor.inkColor)} strokeWidth={editor.lineWidth * vp.scale} />;
    }
    return null;
  })();

  return (
    <div className={`tool-capture tool-${tool}`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => setHover(null)}>
      <svg width={vp.width} height={vp.height}>{preview}</svg>
    </div>
  );
}

function PageView({ editor, index, info, proxy, scale, root }: { editor: Editor; index: number; info: PageInfo; proxy: PdfJsPage | undefined; scale: number; root: React.RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useVisible(ref, root);
  const vp = useMemo(() => makeViewport(info.view, info.rotation, scale), [info.view, info.rotation, scale]);
  const anns = editor.anns.filter((a) => a.page === info.id);
  const capture = !!editor.placing || ["draw", "rect", "text", "note"].includes(editor.tool);

  useLayoutEffect(() => {
    if (!ref.current) return;
    pageHandles.set(info.id, { id: info.id, el: ref.current, vp });
    return () => {
      pageHandles.delete(info.id);
    };
  }, [info.id, vp]);

  const hits = editor.hits.map((h, i) => ({ h, i })).filter(({ h }) => h.page === index);

  return (
    <div
      ref={ref}
      className="page"
      data-page={index}
      style={{ width: vp.width, height: vp.height, "--total-scale-factor": scale, "--scale-factor": scale } as CSSProperties}
      onPointerDown={(e) => {
        if (editor.tool === "select" && !(e.target as Element).closest?.(".ann")) editor.select(null);
      }}
    >
      {visible && proxy && (
        <>
          <PageCanvas proxy={proxy} info={info} scale={scale} version={editor.pdfVersion} />
          <PageText proxy={proxy} info={info} scale={scale} version={editor.pdfVersion} />
        </>
      )}
      {hits.length > 0 && (
        <svg className="hit-layer" width={vp.width} height={vp.height}>
          {hits.map(({ h, i }) =>
            h.boxes.map((b, j) => {
              const r = vp.boxToScreen(b);
              return <rect key={`${i}-${j}`} className={i === editor.hitIndex ? "hit current" : "hit"} x={r.left - 1} y={r.top - 1} width={r.width + 2} height={r.height + 2} rx={2} />;
            }),
          )}
        </svg>
      )}
      <AnnotationLayer editor={editor} anns={anns} vp={vp} pageRotation={info.rotation} interactive={!capture && !editor.locked} />
      {capture && !editor.locked && <ToolCapture editor={editor} info={info} vp={vp} />}
      <div className="page-number">{index + 1}</div>
    </div>
  );
}

export function Viewer({ editor }: { editor: Editor }) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  // Fit width.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!editor.fitWidth || !width || !editor.pages.length) return;
    const widest = Math.max(...editor.pages.map((p) => shownSize(p.view, p.rotation).w));
    const avail = width - 2 * PAD - 14;
    const scale = editor.mode === "two" ? (avail - GAP) / 2 / widest : avail / widest;
    const next = Math.max(0.2, Math.min(4, Math.floor(scale * 100) / 100));
    if (Math.abs(next - editor.scale) > 0.004) {
      editor.scale = next;
      editor.change();
    }
  }, [editor, editor.fitWidth, editor.mode, editor.pages, width]);

  // Scroll to a page (thumbnail click, search result).
  const lastRequest = useRef(0);
  useEffect(() => {
    const req = editor.scrollRequest;
    const el = root.current;
    if (!req || !el || req.n === lastRequest.current) return;
    lastRequest.current = req.n;
    requestAnimationFrame(() => {
      const page = el.querySelector<HTMLElement>(`.page[data-page="${req.page}"]`);
      if (!page) return;
      let top = page.offsetTop - PAD;
      let left = 0;
      if (req.box) {
        const info = editor.pages[req.page];
        const r = makeViewport(info.view, info.rotation, editor.scale).boxToScreen(req.box);
        top = page.offsetTop + r.top - el.clientHeight / 3;
        left = page.offsetLeft + r.left - el.clientWidth / 2;
      }
      el.scrollTo({ top: Math.max(0, top), left: Math.max(0, left) });
    });
  });

  // Track the page in view.
  const onScroll = () => {
    const el = root.current;
    if (!el || editor.mode === "single") return;
    const mid = el.scrollTop + el.clientHeight * 0.35;
    let best = editor.current;
    for (const page of el.querySelectorAll<HTMLElement>(".page")) {
      if (page.offsetTop <= mid) best = Number(page.dataset.page);
      else break;
    }
    if (best !== editor.current) {
      editor.current = best;
      editor.change();
    }
  };

  // Ctrl + wheel zooms.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      editor.zoom(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [editor]);

  // Highlight, underline and strike through apply when a selection ends.
  useEffect(() => {
    const up = () => {
      setTimeout(() => {
        const t = editor.tool;
        if (t === "highlight" || t === "underline" || t === "strikeout") {
          const sel = readSelection();
          if (!sel) return;
          const perPage = new Map<string, Pt[][]>();
          for (const [id, boxes] of sel.perPage) perPage.set(id, boxes.map(boxQuad));
          editor.applyMarkup(t, perPage);
          window.getSelection()?.removeAllRanges();
        }
      }, 0);
    };
    const selChange = () => {
      const sel = window.getSelection();
      const has = !!sel && !sel.isCollapsed && !!sel.anchorNode?.parentElement?.closest(".textLayer");
      if (has !== editor.hasTextSelection) {
        editor.hasTextSelection = has;
        editor.change();
      }
    };
    document.addEventListener("pointerup", up);
    document.addEventListener("selectionchange", selChange);
    return () => {
      document.removeEventListener("pointerup", up);
      document.removeEventListener("selectionchange", selChange);
    };
  }, [editor]);

  const indices = editor.mode === "single" ? [editor.current] : editor.pages.map((_, i) => i);
  return (
    <div className={`viewer mode-${editor.mode}${editor.placing || ["draw", "rect", "text", "note"].includes(editor.tool) ? " tool-active" : ""}`} ref={root} onScroll={onScroll}>
      <div className="pages">
        {indices.map((i) => {
          const info = editor.pages[i];
          if (!info) return null;
          return <PageView key={info.id} editor={editor} index={i} info={info} proxy={editor.proxies[i]} scale={editor.scale} root={root} />;
        })}
      </div>
    </div>
  );
}
