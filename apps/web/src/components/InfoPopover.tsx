import { Info, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface Props {
  title: string;
  body: string;
  techKey?: string;
  inverted?: boolean;
  align?: "left" | "right";
}

export function InfoPopover({ title, body, techKey, inverted = false, align = "left" }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={`More information: ${title}`}
        aria-expanded={open}
        title={title}
        className={`inline-flex h-6 w-6 items-center justify-center rounded-md transition ${
          inverted
            ? "text-white/85 hover:bg-white/15 hover:text-white"
            : "text-brand hover:bg-brand-soft"
        }`}
      >
        <Info className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
          className={`modal-surface absolute top-7 z-[70] w-80 max-w-[85vw] rounded-lg border border-slate-200 bg-white p-3.5 text-left text-slate-800 ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[13px] font-semibold text-slate-900">{title}</div>
              {techKey && (
                <div className="mt-0.5 font-mono text-[10px] text-slate-400">{techKey}</div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close information"
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-600">{body}</p>
        </div>
      )}
    </div>
  );
}
