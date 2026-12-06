// Small menus: toolbar drop-downs and right-click menus.
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

export function Menu({ children, onClose, at, placement = "down", align = "left" }: { children: ReactNode; onClose: () => void; at?: { x: number; y: number }; placement?: "down" | "up"; align?: "left" | "right" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(at ? { left: at.x, top: at.y } : null);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const t = setTimeout(() => window.addEventListener("pointerdown", down), 0);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", onClose);
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);
  // Keep a right-click menu inside the window.
  useEffect(() => {
    if (!at || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.min(at.x, window.innerWidth - r.width - 8), top: Math.min(at.y, window.innerHeight - r.height - 8) });
  }, [at]);
  const style = at ? { position: "fixed" as const, left: pos?.left, top: pos?.top } : undefined;
  return (
    <div ref={ref} className={`menu ${at ? "context" : `drop ${placement} ${align}`}`} style={style} role="menu" onClick={(e) => e.stopPropagation()}>
      {Array.isArray(children)
        ? children.map((c, i) => (
            <MenuCloser key={i} onClose={onClose}>
              {c}
            </MenuCloser>
          ))
        : <MenuCloser onClose={onClose}>{children}</MenuCloser>}
    </div>
  );
}

function MenuCloser({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div
      className="menu-slot"
      onClick={(e) => {
        if ((e.target as Element).closest("button:not(:disabled)[data-keep-open]")) return;
        if ((e.target as Element).closest("button:not(:disabled)")) onClose();
      }}
    >
      {children}
    </div>
  );
}

export function MenuItem({ children, onClick, icon, disabled, danger, checked, keepOpen }: { children: ReactNode; onClick: () => void; icon?: ReactNode; disabled?: boolean; danger?: boolean; checked?: boolean; keepOpen?: boolean }) {
  return (
    <button className={`menu-item${danger ? " danger" : ""}`} role="menuitem" disabled={disabled} onClick={onClick} data-keep-open={keepOpen ? "" : undefined}>
      <span className="menu-icon">{checked ? "✓" : icon}</span>
      <span className="menu-label">{children}</span>
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-sep" />;
}

export function MenuHeading({ children }: { children: ReactNode }) {
  return <div className="menu-heading">{children}</div>;
}

export function useContextMenu<T>() {
  const [state, setState] = useState<{ at: { x: number; y: number }; value: T } | null>(null);
  return {
    state,
    open: (e: ReactMouseEvent, value: T) => setState({ at: { x: e.clientX, y: e.clientY }, value }),
    close: () => setState(null),
  };
}
