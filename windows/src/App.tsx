// The window: a welcome screen until a PDF is open, then the editor.
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Files,
  FileText,
  FolderOpen,
  Highlighter,
  Lock,
  MousePointer2,
  PanelLeft,
  PenLine,
  Printer,
  Redo2,
  Save,
  Search,
  Share,
  Signature as SignatureIcon,
  Square,
  StickyNote,
  Strikethrough,
  TextCursorInput,
  Trash2,
  Type,
  Underline,
  Undo2,
  ZoomIn,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { OpenedFile } from "./api";
import { api } from "./api";
import { css } from "./AnnotationLayer";
import { BrandHeader, LahLahMark, VersionLine } from "./brand";
import { CombineDialog, SignatureDialog, Sheet, TextDialog } from "./dialogs";
import { PALETTE, TOOL_HINT, useEditor, type Editor, type Tool } from "./editor";
import { Menu, MenuHeading, MenuItem, MenuSeparator } from "./menu";
import { readSelection, union } from "./selection";
import { Sidebar } from "./Sidebar";
import { Viewer } from "./Viewer";

const TOOLS: { tool: Tool; label: string; icon: ReactNode }[] = [
  { tool: "select", label: "Select text and annotations", icon: <MousePointer2 size={17} /> },
  { tool: "highlight", label: "Highlight text", icon: <Highlighter size={17} /> },
  { tool: "underline", label: "Underline text", icon: <Underline size={17} /> },
  { tool: "strikeout", label: "Strike through text", icon: <Strikethrough size={17} /> },
  { tool: "text", label: "Add text", icon: <Type size={17} /> },
  { tool: "note", label: "Add a note", icon: <StickyNote size={17} /> },
  { tool: "draw", label: "Draw freehand", icon: <PenLine size={17} /> },
  { tool: "rect", label: "Draw a rectangle", icon: <Square size={17} /> },
];

const inField = () => {
  const el = document.activeElement;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable);
};

function editSelectedText(editor: Editor) {
  const sel = readSelection();
  if (!sel) return;
  const [pageId, boxes] = [...sel.perPage.entries()][0];
  const heights = boxes.map((b) => Math.min(b.w, b.h)).sort((a, b) => a - b);
  const lineHeight = heights[Math.floor(heights.length / 2)] || 12;
  editor.requestReplace(pageId, union(boxes), sel.text.trim(), lineHeight);
  window.getSelection()?.removeAllRanges();
}

function runCommand(editor: Editor, cmd: string, focusSearch: () => void) {
  const doc = editor.hasDoc;
  const editable = doc && !editor.locked;
  switch (cmd) {
    case "open":
      return void api.openDialog();
    case "save":
      return editable && void editor.save();
    case "save-as":
      return editable && void editor.saveAs();
    case "save-and-close":
      return void editor.saveAndClose();
    case "export-flattened":
      return editable && void editor.exportFlattened();
    case "combine":
      editor.combineOpen = true;
      return editor.change();
    case "print":
      return doc && void editor.print();
    case "undo":
      if (inField()) return document.execCommand("undo");
      return void editor.undo();
    case "redo":
      if (inField()) return document.execCommand("redo");
      return void editor.redo();
    case "delete":
      return editor.deleteSelected();
    case "edit-text":
      return editable && editSelectedText(editor);
    case "find":
      return doc && focusSearch();
    case "zoom-in":
      return editor.zoom(1.25);
    case "zoom-out":
      return editor.zoom(0.8);
    case "zoom-actual":
      return editor.setScale(1);
    case "zoom-fit":
      editor.fitWidth = true;
      return editor.change();
    case "mode-single":
      return editor.setMode("single");
    case "mode-continuous":
      return editor.setMode("continuous");
    case "mode-two":
      return editor.setMode("two");
    case "toggle-sidebar":
      editor.sidebar = !editor.sidebar;
      return editor.change();
    case "sign":
      if (!editable) return;
      editor.signatureDialog = "pick";
      return editor.change();
    case "manage-signatures":
      editor.signatureDialog = "manage";
      return editor.change();
  }
}

function swatch(color: [number, number, number], on = false) {
  return <span className={`dot-swatch${on ? " on" : ""}`} style={{ background: css(color) }} />;
}

function Toolbar({ editor, searchRef }: { editor: Editor; searchRef: React.RefObject<HTMLInputElement | null> }) {
  const [open, setOpen] = useState<"style" | "view" | "export" | null>(null);
  const [query, setQuery] = useState(editor.query);
  const ro = editor.locked;
  const toggle = (m: typeof open) => setOpen(open === m ? null : m);
  return (
    <header className="toolbar">
      <button className={`icon-btn${editor.sidebar ? " on" : ""}`} title="Page thumbnails (Ctrl+Shift+B)" onClick={() => runCommand(editor, "toggle-sidebar", () => {})}>
        <PanelLeft size={18} />
      </button>
      <div className="doc-title" title={editor.path ?? editor.name}>
        <span className="name">{editor.title}</span>
        {editor.dirty && <span className="edited">Edited</span>}
        {ro && (
          <span className="locked-badge" title="Encrypted: you can read and print this PDF but not change it">
            <Lock size={12} /> Read-only
          </span>
        )}
      </div>
      <span className="spacer" />
      <div className="segmented" role="radiogroup" aria-label="Tool">
        {TOOLS.map((t) => (
          <button key={t.tool} role="radio" aria-checked={editor.tool === t.tool && !editor.placing} title={t.label} disabled={ro && t.tool !== "select"} className={editor.tool === t.tool && !editor.placing ? "on" : ""} onClick={() => editor.setTool(t.tool)}>
            {t.icon}
          </button>
        ))}
      </div>
      <button className="btn ink-btn sign-btn" title="Sign this document (Ctrl+Shift+G)" disabled={ro} onClick={() => runCommand(editor, "sign", () => {})}>
        <SignatureIcon size={17} /> Sign
      </button>
      <span className="spacer" />

      <div className="menu-anchor">
        <button className="btn ghost-btn" title="Colour and line width for drawing, shapes and underlines" disabled={ro} onClick={() => toggle("style")}>
          {swatch(editor.inkColor)} Style <ChevronDown size={14} />
        </button>
        {open === "style" && (
          <Menu onClose={() => setOpen(null)} align="right">
            <MenuHeading>Colour</MenuHeading>
            {PALETTE.map((p) => (
              <MenuItem key={p.name} icon={swatch(p.color, p.color.join() === editor.inkColor.join())} onClick={() => ((editor.inkColor = p.color), editor.change())}>
                {p.name}
              </MenuItem>
            ))}
            <MenuSeparator />
            <MenuHeading>Line width</MenuHeading>
            {[1, 2, 3, 5, 8].map((w) => (
              <MenuItem key={w} checked={editor.lineWidth === w} icon={<span />} onClick={() => ((editor.lineWidth = w), editor.change())}>
                {w} pt
              </MenuItem>
            ))}
          </Menu>
        )}
      </div>
      <button className="icon-btn" title="Edit Text: replace the selected text" disabled={ro || !editor.hasTextSelection} onPointerDown={(e) => e.preventDefault()} onClick={() => editSelectedText(editor)}>
        <TextCursorInput size={18} />
      </button>
      <button className="icon-btn" title="Delete the selected annotation (Delete)" disabled={!editor.selected} onClick={() => editor.deleteSelected()}>
        <Trash2 size={18} />
      </button>
      <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!editor.canUndo} onClick={() => void editor.undo()}>
        <Undo2 size={18} />
      </button>
      <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={!editor.canRedo} onClick={() => void editor.redo()}>
        <Redo2 size={18} />
      </button>
      <div className="menu-anchor">
        <button className="icon-btn" title="Zoom and page layout" onClick={() => toggle("view")}>
          <ZoomIn size={18} />
        </button>
        {open === "view" && (
          <Menu onClose={() => setOpen(null)} align="right">
            <MenuItem onClick={() => editor.zoom(1.25)} keepOpen>
              Zoom In
            </MenuItem>
            <MenuItem onClick={() => editor.zoom(0.8)} keepOpen>
              Zoom Out
            </MenuItem>
            <MenuItem onClick={() => editor.setScale(1)}>Actual Size</MenuItem>
            <MenuItem checked={editor.fitWidth} onClick={() => ((editor.fitWidth = true), editor.change())}>
              Zoom to Fit
            </MenuItem>
            <MenuSeparator />
            <MenuItem checked={editor.mode === "single"} onClick={() => editor.setMode("single")}>
              Single Page
            </MenuItem>
            <MenuItem checked={editor.mode === "continuous"} onClick={() => editor.setMode("continuous")}>
              Continuous Scroll
            </MenuItem>
            <MenuItem checked={editor.mode === "two"} onClick={() => editor.setMode("two")}>
              Two Pages
            </MenuItem>
          </Menu>
        )}
      </div>
      <button className="icon-btn" title="Combine several PDFs into one (Ctrl+Shift+M)" onClick={() => runCommand(editor, "combine", () => {})}>
        <Files size={18} />
      </button>
      <div className="menu-anchor">
        <button className="icon-btn" title="Save, export a flattened copy, or print" onClick={() => toggle("export")}>
          <Share size={18} />
        </button>
        {open === "export" && (
          <Menu onClose={() => setOpen(null)} align="right">
            <MenuItem icon={<Save size={15} />} disabled={ro} onClick={() => void editor.save()}>
              Save
            </MenuItem>
            <MenuItem icon={<span />} disabled={ro} onClick={() => void editor.saveAs()}>
              Save As…
            </MenuItem>
            <MenuItem icon={<Lock size={15} />} disabled={ro} onClick={() => void editor.exportFlattened()}>
              Export Flattened Copy…
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<Printer size={15} />} onClick={() => void editor.print()}>
              Print…
            </MenuItem>
          </Menu>
        )}
      </div>
      <div className="search">
        <Search size={15} />
        <input
          ref={searchRef}
          placeholder="Find in PDF"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!e.target.value) editor.clearSearch();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (editor.searched && query === editor.query && editor.hits.length) editor.nextHit(e.shiftKey ? -1 : 1);
              else void editor.search(query);
            }
            if (e.key === "Escape") {
              setQuery("");
              editor.clearSearch();
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
      </div>
    </header>
  );
}

function Hint({ editor }: { editor: Editor }) {
  const text = editor.placing ? TOOL_HINT.place : TOOL_HINT[editor.tool];
  if (!text) return null;
  return (
    <div className="hint card">
      <span className="dot" />
      <span>{text}</span>
      <button className="link-btn" onClick={() => editor.cancelTool()}>
        Done
      </button>
    </div>
  );
}

function StatusBar({ editor }: { editor: Editor }) {
  useEffect(() => {
    if (!editor.notice || editor.printing) return;
    const n = editor.notice;
    const t = setTimeout(() => {
      if (editor.notice === n) {
        editor.notice = null;
        editor.change();
      }
    }, 5000);
    return () => clearTimeout(t);
  }, [editor, editor.notice, editor.printing]);
  const n = editor.pages.length;
  const sel = editor.selectedAnn;
  return (
    <footer className="statusbar">
      <button className="icon-btn small" title="Previous page" disabled={editor.current === 0} onClick={() => editor.goTo(editor.current - 1)}>
        <ChevronUp size={16} />
      </button>
      <button className="icon-btn small" title="Next page" disabled={editor.current >= n - 1} onClick={() => editor.goTo(editor.current + 1)}>
        <ChevronDown size={16} />
      </button>
      <span className="mono">
        Page {Math.min(editor.current + 1, Math.max(n, 1))} of {n}
      </span>
      {editor.hits.length > 0 ? (
        <>
          <span className="sep" />
          <span className="mono">
            {editor.hitIndex + 1} of {editor.hits.length} matches
          </span>
          <button className="icon-btn small" title="Previous match (Shift+Enter)" onClick={() => editor.nextHit(-1)}>
            <ChevronLeft size={16} />
          </button>
          <button className="icon-btn small" title="Next match (Enter)" onClick={() => editor.nextHit(1)}>
            <ChevronRight size={16} />
          </button>
        </>
      ) : editor.searched ? (
        <>
          <span className="sep" />
          <span className="muted">No matches</span>
        </>
      ) : null}
      <span className="spacer" />
      {editor.notice ? (
        <span className="notice">✓ {editor.notice}</span>
      ) : editor.locked ? (
        <span className="muted">Encrypted PDF: you can read and print it, but not change it.</span>
      ) : sel?.kind === "ink" && sel.signature ? (
        <span className="muted">Drag to move · corner dot to resize · when done, Export ▸ Export Flattened Copy to lock it</span>
      ) : sel ? (
        <span className="muted">{sel.kind === "text" || sel.kind === "note" ? "Drag to move · double-click to edit · Delete to remove" : "Drag to move · drag the corner dot to resize · Delete to remove"}</span>
      ) : editor.hasSignature ? (
        <button className="link-btn ember" onClick={() => void editor.exportFlattened()}>
          <Lock size={13} /> Lock signatures: Export Flattened Copy…
        </button>
      ) : null}
      <span className="mono muted">{Math.round(editor.scale * 100)}%</span>
    </footer>
  );
}

function Unlock({ editor }: { editor: Editor }) {
  const [pw, setPw] = useState("");
  return (
    <div className="center-stage">
      <form
        className="card unlock"
        onSubmit={(e) => {
          e.preventDefault();
          void editor.unlock(pw);
        }}
      >
        <LahLahMark size={56} />
        <h2>This PDF is password-protected</h2>
        <input type="password" autoFocus placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} />
        {editor.wrongPassword && <p className="error-text">That password didn't work.</p>}
        <button className="btn ink-btn" type="submit">
          Unlock
        </button>
      </form>
    </div>
  );
}

function Welcome({ editor }: { editor: Editor }) {
  const [recent, setRecent] = useState<{ path: string; name: string; folder: string }[]>([]);
  const [windows, setWindows] = useState(false);
  useEffect(() => {
    void api.recent().then(setRecent);
    void api.info().then((i) => setWindows(i.platform === "win32"));
  }, []);
  return (
    <div className="welcome">
      <div className="welcome-card card">
        <LahLahMark size={72} />
        <h1>LahLah PDF</h1>
        <p className="muted">Read, edit, combine and sign PDFs. Sign from your phone with a QR code.</p>
        <div className="welcome-actions">
          <button className="btn ink-btn big" onClick={() => void api.openDialog()}>
            <FolderOpen size={18} /> Open PDF…
          </button>
          <button className="btn card-btn big" onClick={() => runCommand(editor, "combine", () => {})}>
            <Files size={18} /> Combine PDFs…
          </button>
          <button className="btn card-btn big" onClick={() => runCommand(editor, "manage-signatures", () => {})}>
            <SignatureIcon size={18} /> Signatures…
          </button>
        </div>
        <p className="muted small">or drop a PDF anywhere in this window</p>
        {recent.length > 0 && (
          <div className="recent">
            <div className="recent-title">Recent</div>
            {recent.map((r) => (
              <button key={r.path} className="recent-item" title={r.path} onClick={() => void api.openPath(r.path).catch((e) => editor.fail(e))}>
                <FileText size={16} />
                <span className="name">{r.name}</span>
                <span className="muted small folder">{r.folder}</span>
              </button>
            ))}
          </div>
        )}
        <div className="welcome-foot">
          <button className="link-btn" onClick={() => void editor.newBlank()}>
            New blank PDF
          </button>
          {windows && (
            <button className="link-btn" onClick={() => void api.defaultAppSettings()}>
              Make LahLah PDF my PDF app
            </button>
          )}
        </div>
        <VersionLine />
      </div>
    </div>
  );
}

function ErrorSheet({ editor }: { editor: Editor }) {
  if (!editor.error) return null;
  const close = () => {
    editor.error = null;
    editor.change();
  };
  return (
    <Sheet onClose={close} width={420}>
      <div className="sheet-head">
        <LahLahMark size={30} />
        <h2>LahLah PDF</h2>
      </div>
      <p>{editor.error.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")}</p>
      <div className="sheet-actions">
        <button className="btn ink-btn" autoFocus onClick={close}>
          OK
        </button>
      </div>
    </Sheet>
  );
}

export function App() {
  const editor = useEditor();
  const searchRef = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);

  useEffect(() => {
    const focusSearch = () => {
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    const offMenu = api.on("menu", (cmd) => runCommand(editor, String(cmd), focusSearch));
    const offLoad = api.on("doc:load", (file) => void editor.open(file as OpenedFile));
    void api.initialFile().then(
      (file) => file && editor.open(file),
      (e) => editor.fail(e),
    );
    return () => {
      offMenu();
      offLoad();
    };
  }, [editor]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (inField() || editor.textRequest || editor.signatureDialog || editor.combineOpen) return;
      if ((e.key === "Delete" || e.key === "Backspace") && editor.selected) {
        e.preventDefault();
        editor.deleteSelected();
      } else if (e.key === "Escape") {
        if (editor.placing || editor.tool !== "select") editor.cancelTool();
        else editor.select(null);
      } else if (editor.mode === "single" && (e.key === "ArrowRight" || e.key === "PageDown")) editor.goTo(editor.current + 1);
      else if (editor.mode === "single" && (e.key === "ArrowLeft" || e.key === "PageUp")) editor.goTo(editor.current - 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editor]);

  // Drop PDFs on the window to open them.
  const onDrop = (e: React.DragEvent) => {
    setDropping(false);
    const files = [...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name));
    if (!files.length) return;
    e.preventDefault();
    for (const f of files) void api.openPath(api.pathForFile(f)).catch((err) => editor.fail(err));
  };

  return (
    <div
      className="app"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files") && !editor.combineOpen) {
          e.preventDefault();
          setDropping(true);
        }
      }}
      onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
      onDrop={onDrop}
    >
      {!editor.hasDoc ? (
        editor.loading ? (
          <div className="center-stage muted">Opening…</div>
        ) : (
          <Welcome editor={editor} />
        )
      ) : (
        <>
          <Toolbar editor={editor} searchRef={searchRef} />
          <div className="body">
            {editor.sidebar && !editor.needsPassword && <Sidebar editor={editor} />}
            <main className="stage">
              {editor.needsPassword ? <Unlock editor={editor} /> : <Viewer editor={editor} />}
              <Hint editor={editor} />
              {editor.busy && <div className="busy">Working…</div>}
            </main>
          </div>
          <StatusBar editor={editor} />
        </>
      )}
      {dropping && (
        <div className="drop-overlay">
          <div className="card">
            <BrandHeader />
            <p>Drop to open</p>
          </div>
        </div>
      )}
      {editor.textRequest && <TextDialog key={editor.textRequest.pageId + editor.textRequest.kind} editor={editor} req={editor.textRequest} />}
      {editor.signatureDialog && <SignatureDialog editor={editor} mode={editor.signatureDialog} />}
      {editor.combineOpen && <CombineDialog editor={editor} />}
      <ErrorSheet editor={editor} />
      <div id="print-root" aria-hidden="true">
        {editor.printImages.map((src, i) => (
          <img key={i} src={src} alt="" />
        ))}
      </div>
    </div>
  );
}
