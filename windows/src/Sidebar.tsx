// Page thumbnails: click to go to a page, drag to reorder, right-click for page commands.
import { FilePlus2, FileUp, RotateCcw, RotateCw, Trash2, Download, Plus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PageInfo } from "../shared/types";
import { StaticAnnotations } from "./AnnotationLayer";
import type { Editor } from "./editor";
import { BrandHeader, VersionLine } from "./brand";
import { Menu, MenuItem, MenuSeparator, useContextMenu } from "./menu";
import type { PdfJsPage } from "./pdfjs";
import { makeViewport, shownSize } from "./viewport";

const THUMB_W = 132;
const cache = new Map<string, string>();

function Thumb({ editor, index, info, proxy }: { editor: Editor; index: number; info: PageInfo; proxy?: PdfJsPage }) {
  const ref = useRef<HTMLDivElement>(null);
  const size = shownSize(info.view, info.rotation);
  const scale = THUMB_W / size.w;
  const vp = useMemo(() => makeViewport(info.view, info.rotation, scale), [info.view, info.rotation, scale]);
  const key = `${editor.pdfVersion}:${info.id}:${info.rotation}`;
  const [src, setSrc] = useState(cache.get(key) ?? null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => setVisible(e.some((x) => x.isIntersecting)), { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const hit = cache.get(key);
    if (hit) return setSrc(hit);
    if (!visible || !proxy) return;
    let cancelled = false;
    const viewport = proxy.getViewport({ scale: scale * 2, rotation: info.rotation });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const task = proxy.render({ canvas, viewport, background: "#ffffff" });
    task.promise.then(
      () => {
        if (cancelled) return;
        const url = canvas.toDataURL("image/png");
        cache.set(key, url);
        setSrc(url);
      },
      () => {},
    );
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [key, visible, proxy, scale, info.rotation]);

  const anns = editor.anns.filter((a) => a.page === info.id);
  return (
    <div className="thumb-page" ref={ref} style={{ width: vp.width, height: vp.height }}>
      {src && <img src={src} alt="" draggable={false} />}
      {anns.length > 0 && <StaticAnnotations anns={anns} vp={vp} pageRotation={info.rotation} />}
    </div>
  );
}

export function Sidebar({ editor }: { editor: Editor }) {
  const [drag, setDrag] = useState<{ from: number; over: number | null } | null>(null);
  const menu = useContextMenu<number>();
  const [insertOpen, setInsertOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  // Keep the current page's thumbnail in view.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-thumb="${editor.current}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [editor.current]);

  const n = editor.pages.length;
  const cur = editor.current;
  const readOnly = editor.locked || editor.busy;

  return (
    <aside className="sidebar">
      <BrandHeader />
      <div className="sidebar-title">
        {n} page{n === 1 ? "" : "s"}
      </div>
      <div className="thumbs" ref={listRef}>
        {editor.pages.map((info, i) => (
          <div
            key={info.id}
            data-thumb={i}
            className={`thumb${i === cur ? " current" : ""}${drag && drag.over === i ? (i < drag.from ? " drop-before" : " drop-after") : ""}`}
            draggable={!readOnly}
            onClick={() => editor.goTo(i)}
            onContextMenu={(e) => {
              e.preventDefault();
              editor.goTo(i);
              menu.open(e, i);
            }}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("application/x-lahlah-page", String(i));
              setDrag({ from: i, over: null });
            }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drag.over !== i) setDrag({ ...drag, over: i });
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag && drag.from !== i) editor.movePage(drag.from, i);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
          >
            <Thumb editor={editor} index={i} info={info} proxy={editor.proxies[i]} />
            <div className="thumb-label">{i + 1}</div>
          </div>
        ))}
      </div>
      <div className="sidebar-bar">
        <div className="menu-anchor">
          <button className="icon-btn" title="Insert pages" disabled={readOnly} onClick={() => setInsertOpen(!insertOpen)}>
            <Plus size={16} />
          </button>
          {insertOpen && (
            <Menu onClose={() => setInsertOpen(false)} placement="up">
              <MenuItem icon={<FilePlus2 size={15} />} onClick={() => editor.insertBlankPage(cur + 1)}>
                Blank Page After This One
              </MenuItem>
              <MenuItem icon={<FileUp size={15} />} onClick={() => void editor.insertFromFile(cur + 1)}>
                Pages From a PDF…
              </MenuItem>
            </Menu>
          )}
        </div>
        <button className="icon-btn" title="Rotate left" disabled={readOnly || !n} onClick={() => editor.rotatePage(cur, -90)}>
          <RotateCcw size={16} />
        </button>
        <button className="icon-btn" title="Rotate right" disabled={readOnly || !n} onClick={() => editor.rotatePage(cur, 90)}>
          <RotateCw size={16} />
        </button>
        <span className="spacer" />
        <button className="icon-btn" title="Delete page" disabled={readOnly || n <= 1} onClick={() => editor.deletePage(cur)}>
          <Trash2 size={16} />
        </button>
      </div>
      <VersionLine />
      {menu.state && (
        <Menu at={menu.state.at} onClose={menu.close}>
          <MenuItem icon={<RotateCcw size={15} />} disabled={readOnly} onClick={() => editor.rotatePage(menu.state!.value, -90)}>
            Rotate Left
          </MenuItem>
          <MenuItem icon={<RotateCw size={15} />} disabled={readOnly} onClick={() => editor.rotatePage(menu.state!.value, 90)}>
            Rotate Right
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<FilePlus2 size={15} />} disabled={readOnly} onClick={() => editor.insertBlankPage(menu.state!.value + 1)}>
            Insert Blank Page After
          </MenuItem>
          <MenuItem icon={<FileUp size={15} />} disabled={readOnly} onClick={() => void editor.insertFromFile(menu.state!.value + 1)}>
            Insert Pages From a PDF…
          </MenuItem>
          <MenuItem icon={<Download size={15} />} disabled={editor.locked} onClick={() => void editor.exportPage(menu.state!.value)}>
            Export This Page…
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 size={15} />} disabled={readOnly || n <= 1} danger onClick={() => editor.deletePage(menu.state!.value)}>
            Delete Page
          </MenuItem>
        </Menu>
      )}
    </aside>
  );
}
