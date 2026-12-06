// Sheets: text entry, the signature library (draw here or sign with a phone), Combine PDFs.
import { ArrowDown, ArrowUp, FilePlus2, GripVertical, Laptop, Pencil, Smartphone, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { mergePdfs } from "../shared/pdfio";
import { fromAppleTime, makeSignature, signaturePathData, type Signature } from "../shared/signature";
import type { Pt, RGB } from "../shared/types";
import { api } from "./api";
import { css } from "./AnnotationLayer";
import { LahLahMark } from "./brand";
import { PALETTE, loadSignatures, type Editor, type TextRequest } from "./editor";

export function Sheet({ children, onClose, width = 520, className = "" }: { children: ReactNode; onClose: () => void; width?: number; className?: string }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);
  return (
    <div className="sheet-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`sheet card ${className}`} style={{ width }} role="dialog" aria-modal="true">
        {children}
      </div>
    </div>
  );
}

// ---------- Text ----------

const TEXT_COLORS: { name: string; color: RGB }[] = [{ name: "Black", color: [0, 0, 0] }, ...PALETTE.filter((p) => p.name !== "Ink")];

export function TextDialog({ editor, req }: { editor: Editor; req: TextRequest }) {
  const [text, setText] = useState(req.text);
  const [size, setSize] = useState(req.size);
  const [color, setColor] = useState<RGB>(req.color);
  const isNote = req.kind === "add-note" || (req.kind === "edit" && editor.anns.find((a) => a.id === req.annId)?.kind === "note");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const close = () => {
    editor.textRequest = null;
    editor.change();
  };
  const ok = () => editor.commitText(req, text, size, color);
  return (
    <Sheet onClose={close} width={460}>
      <h2>{req.title}</h2>
      {req.kind === "replace" && <p className="muted">The selected words will be covered with white and this text placed on top.</p>}
      <textarea
        ref={ref}
        value={text}
        rows={isNote ? 6 : 4}
        placeholder={isNote ? "Write a note" : "Type your text"}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) ok();
        }}
        style={isNote ? undefined : { fontSize: Math.min(28, Math.max(12, size)), color: css(color) }}
      />
      {!isNote && (
        <div className="row">
          <label className="field-inline">
            Size
            <input type="number" min={6} max={96} value={size} onChange={(e) => setSize(Math.max(6, Math.min(96, Number(e.target.value) || 14)))} />
            pt
          </label>
          <div className="swatches" role="radiogroup" aria-label="Colour">
            {TEXT_COLORS.map((c) => (
              <button key={c.name} title={c.name} className={`swatch${c.color.join() === color.join() ? " on" : ""}`} style={{ background: css(c.color) }} onClick={() => setColor(c.color)} />
            ))}
          </div>
        </div>
      )}
      <p className="muted small">Ctrl+Enter to finish.{!isNote && " Letters outside Western European languages are saved as ? in the file."}</p>
      <div className="sheet-actions">
        <button className="btn card-btn" onClick={close}>
          Cancel
        </button>
        <button className="btn ink-btn" onClick={ok}>
          OK
        </button>
      </div>
    </Sheet>
  );
}

// ---------- Signatures ----------

function SignaturePreview({ sig, w = 220, h = 80 }: { sig: Signature; w?: number; h?: number }) {
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="sig-preview">
      <path d={signaturePathData(sig, w - 16, h - 12)} transform="translate(8 6)" fill="none" stroke="#0a1a54" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DrawPad({ onStrokes }: { onStrokes: (s: Pt[][]) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Pt[][]>([]);
  const current = useRef<Pt[] | null>(null);
  const draw = useCallback(() => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const r = c.getBoundingClientRect();
    const d = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * d)) {
      c.width = Math.round(r.width * d);
      c.height = Math.round(r.height * d);
    }
    ctx.setTransform(d, 0, 0, d, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    ctx.lineWidth = 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0a1a54";
    for (const s of strokes.current) {
      ctx.beginPath();
      ctx.moveTo(s[0][0], s[0][1]);
      if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
      for (let i = 1; i < s.length - 1; i++) {
        const mx = (s[i][0] + s[i + 1][0]) / 2, my = (s[i][1] + s[i + 1][1]) / 2;
        ctx.quadraticCurveTo(s[i][0], s[i][1], mx, my);
      }
      if (s.length > 1) ctx.lineTo(s[s.length - 1][0], s[s.length - 1][1]);
      ctx.stroke();
    }
    onStrokes(strokes.current.slice());
  }, [onStrokes]);
  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (canvas.current) ro.observe(canvas.current);
    return () => ro.disconnect();
  }, [draw]);
  const pt = (e: { clientX: number; clientY: number }): Pt => {
    const r = canvas.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  return (
    <div className="pad">
      <div className="pad-line" />
      <div className="pad-x">✕</div>
      <canvas
        ref={canvas}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          current.current = [pt(e)];
          strokes.current.push(current.current);
          draw();
        }}
        onPointerMove={(e) => {
          if (!current.current) return;
          const evs = e.nativeEvent.getCoalescedEvents?.() ?? [];
          for (const ev of evs.length ? evs : [e.nativeEvent]) {
            const p = pt(ev), l = current.current[current.current.length - 1];
            if (Math.hypot(p[0] - l[0], p[1] - l[1]) >= 1) current.current.push(p);
          }
          draw();
        }}
        onPointerUp={() => (current.current = null)}
        onPointerCancel={() => (current.current = null)}
      />
      <div className="pad-tools">
        <button
          className="btn card-btn small"
          onClick={() => {
            strokes.current.pop();
            draw();
          }}
        >
          Undo
        </button>
        <button
          className="btn card-btn small"
          onClick={() => {
            strokes.current = [];
            draw();
          }}
        >
          Clear
        </button>
      </div>
    </div>
  );
}

function PhonePanel({ onSignature }: { onSignature: (strokes: Pt[][]) => void }) {
  const [session, setSession] = useState<{ url: string; qr: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api.startPhone().then(
      (s) => alive && setSession(s),
      (e) => alive && setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e)),
    );
    const off = api.on("phone:signature", (payload) => {
      const p = payload as { strokes: Pt[][] };
      onSignature(p.strokes);
    });
    return () => {
      alive = false;
      off();
      void api.stopPhone();
    };
  }, [onSignature]);
  if (error) return <p className="error-text">{error}</p>;
  if (!session) return <p className="muted">Starting…</p>;
  return (
    <div className="phone">
      <img className="qr" src={session.qr} alt="QR code for signing with your phone" width={220} height={220} />
      <div className="phone-steps">
        <ol>
          <li>Open the camera on your phone and point it at the code.</li>
          <li>Tap the link, sign with your finger, then tap <b>Use Signature</b>.</li>
          <li>Your signature appears here and is saved on this computer.</li>
        </ol>
        <p className="muted small">
          Your phone must be on the same Wi-Fi as this computer. If Windows asks whether LahLah PDF may use the network, allow it for private networks.
        </p>
        <p className="url small">{session.url}</p>
        <p className="waiting">
          <span className="dot" /> Waiting for your phone…
        </p>
      </div>
    </div>
  );
}

export function SignatureDialog({ editor, mode }: { editor: Editor; mode: "pick" | "manage" }) {
  const [list, setList] = useState<Signature[] | null>(null);
  const [view, setView] = useState<"list" | "draw" | "phone">("list");
  const [name, setName] = useState("");
  const [drawn, setDrawn] = useState<Pt[][]>([]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    loadSignatures().then(setList, (e) => setError(String(e)));
  }, []);
  useEffect(refresh, [refresh]);

  const close = () => {
    editor.signatureDialog = null;
    editor.change();
  };

  const store = async (strokes: Pt[][], source: "pc" | "phone") => {
    const sig = makeSignature(name || (source === "phone" ? "Phone signature" : "My signature"), source, strokes);
    if (!sig) return setError("Nothing was drawn.");
    try {
      await api.saveSignature(sig);
    } catch (e) {
      return setError(String(e));
    }
    setName("");
    if (mode === "pick") editor.beginPlacing(sig);
    else {
      setView("list");
      refresh();
    }
  };

  // Stable, so typing a name does not restart the phone server.
  const storeRef = useRef(store);
  storeRef.current = store;
  const onPhone = useCallback((strokes: Pt[][]) => void storeRef.current(strokes, "phone"), []);

  return (
    <Sheet onClose={close} width={640} className="signatures">
      <div className="sheet-head">
        <LahLahMark size={30} />
        <div>
          <h2>{view === "draw" ? "Draw Your Signature" : view === "phone" ? "Sign With Your Phone" : mode === "pick" ? "Sign Document" : "Signatures"}</h2>
          <p className="muted small">{view === "list" ? (mode === "pick" ? "Choose a signature, then click on the page to place it." : "Saved on this computer only. Right-click or use the buttons to rename or delete.") : "Signatures are kept as sharp vector lines."}</p>
        </div>
        <button className="icon-btn close" title="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>

      {error && <p className="error-text">{error}</p>}

      {view === "list" && (
        <>
          <div className="sig-grid">
            {list === null && <p className="muted">Loading…</p>}
            {list?.length === 0 && <p className="muted empty">No signatures yet. Draw one here or sign on your phone.</p>}
            {list?.map((sig) => (
              <div key={sig.id} className={`sig-card card${mode === "pick" ? " pickable" : ""}`} onClick={() => mode === "pick" && editor.beginPlacing(sig)} title={mode === "pick" ? "Place this signature" : undefined}>
                <SignaturePreview sig={sig} />
                <div className="sig-meta">
                  {renaming === sig.id ? (
                    <input
                      autoFocus
                      defaultValue={sig.name}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={async (e) => {
                        if (e.key === "Enter") {
                          await api.saveSignature({ ...sig, name: (e.target as HTMLInputElement).value.trim() || sig.name });
                          setRenaming(null);
                          refresh();
                        }
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                      onBlur={() => setRenaming(null)}
                    />
                  ) : (
                    <span className="sig-name">{sig.name}</span>
                  )}
                  <span className="muted small">
                    {sig.source === "phone" ? "Phone" : sig.source === "mac" ? "Mac" : "This computer"} · {fromAppleTime(sig.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <div className="sig-actions">
                  <button
                    className="icon-btn"
                    title="Rename"
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenaming(sig.id);
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn"
                    title="Delete"
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (!confirm(`Delete the signature "${sig.name}"? Documents already signed keep it.`)) return;
                      await api.deleteSignature(sig.id);
                      refresh();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="sheet-actions spread">
            <button className="btn card-btn" onClick={() => void api.showSignaturesFolder()}>
              Show Folder
            </button>
            <span className="spacer" />
            <button className="btn card-btn" onClick={() => setView("draw")}>
              <Laptop size={16} /> Draw on This Computer
            </button>
            <button className="btn ink-btn" onClick={() => setView("phone")}>
              <Smartphone size={16} /> Sign With Phone
            </button>
          </div>
        </>
      )}

      {view === "draw" && (
        <>
          <DrawPad onStrokes={setDrawn} />
          <label className="field">
            Name
            <input value={name} placeholder="My signature" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="sheet-actions">
            <button className="btn card-btn" onClick={() => setView("list")}>
              Back
            </button>
            <button className="btn ink-btn" disabled={!drawn.length} onClick={() => void store(drawn, "pc")}>
              {mode === "pick" ? "Save and Place" : "Save Signature"}
            </button>
          </div>
        </>
      )}

      {view === "phone" && (
        <>
          <PhonePanel onSignature={onPhone} />
          <label className="field">
            Name for the new signature
            <input value={name} placeholder="Phone signature" onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="sheet-actions">
            <button className="btn card-btn" onClick={() => setView("list")}>
              Back
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

// ---------- Combine ----------

interface CombineItem {
  path: string;
  name: string;
  size: number;
}

const kb = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function CombineDialog({ editor }: { editor: Editor }) {
  const [items, setItems] = useState<CombineItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const close = () => {
    editor.combineOpen = false;
    editor.change();
  };
  const add = (more: CombineItem[]) => setItems((list) => [...list, ...more.filter((m) => /\.pdf$/i.test(m.path))]);
  const move = (from: number, to: number) =>
    setItems((list) => {
      const next = list.slice();
      const [m] = next.splice(from, 1);
      next.splice(Math.max(0, Math.min(next.length, to)), 0, m);
      return next;
    });

  const combine = async () => {
    setBusy(true);
    setError(null);
    try {
      const files = [];
      for (const it of items) {
        const f = await api.readFile(it.path);
        files.push({ name: it.name, bytes: f.bytes });
      }
      const bytes = await mergePdfs(files);
      const target = await api.saveAs({ defaultName: "Combined.pdf", bytes, title: "Save Combined PDF" });
      if (target) {
        close();
        await api.openInNewWindow(target);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(e));
    }
    setBusy(false);
  };

  return (
    <Sheet onClose={close} width={600} className="combine">
      <div className="sheet-head">
        <LahLahMark size={30} />
        <div>
          <h2>Combine PDFs</h2>
          <p className="muted small">Add files, drag them into order, then combine them into one PDF.</p>
        </div>
        <button className="icon-btn close" title="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <div
        className={`drop-list${items.length ? "" : " empty"}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          add([...e.dataTransfer.files].map((f) => ({ path: api.pathForFile(f), name: f.name, size: f.size })));
        }}
      >
        {items.length === 0 && (
          <div className="drop-hint">
            <FilePlus2 size={28} />
            <p>Drop PDFs here</p>
          </div>
        )}
        {items.map((it, i) => (
          <div
            key={`${it.path}-${i}`}
            className={`combine-item card${drag === i ? " dragging" : ""}`}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/plain", String(i));
              setDrag(i);
            }}
            onDragOver={(e) => drag !== null && e.preventDefault()}
            onDrop={(e) => {
              if (drag === null) return;
              e.preventDefault();
              e.stopPropagation();
              move(drag, i);
              setDrag(null);
            }}
            onDragEnd={() => setDrag(null)}
          >
            <GripVertical size={16} className="grip" />
            <span className="num">{i + 1}</span>
            <span className="name" title={it.path}>
              {it.name}
            </span>
            <span className="muted small">{kb(it.size)}</span>
            <button className="icon-btn" title="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
              <ArrowUp size={14} />
            </button>
            <button className="icon-btn" title="Move down" disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
              <ArrowDown size={14} />
            </button>
            <button className="icon-btn" title="Remove" onClick={() => setItems((l) => l.filter((_, j) => j !== i))}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="sheet-actions spread">
        <button className="btn card-btn" onClick={async () => add(await api.pick({ multi: true, title: "Add PDFs" }))}>
          <FilePlus2 size={16} /> Add Files…
        </button>
        {editor.hasDoc && editor.path && !editor.dirty && !items.some((x) => x.path === editor.path) && (
          <button className="btn card-btn" onClick={() => add([{ path: editor.path!, name: editor.name, size: editor.base?.length ?? 0 }])}>
            Add This Document
          </button>
        )}
        <span className="spacer" />
        <button className="btn ink-btn" disabled={items.length < 2 || busy} onClick={() => void combine()}>
          {busy ? "Combining…" : "Combine & Save…"}
        </button>
      </div>
    </Sheet>
  );
}
