import { ChevronDown, ChevronUp, Info } from "lucide-react";
import { useState } from "react";

const STORAGE_KEY = "taktsheet_intro_collapsed_v1";

function readCollapsedMap(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeCollapsedState(screenKey: string, collapsed: boolean): void {
  try {
    const map = readCollapsedMap();
    map[screenKey] = collapsed;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

interface Props {
  screenKey: string;
  title: string;
  description: string;
  inline?: boolean;
  onOpenManual?: () => void;
}

export function ScreenIntroStrip({ screenKey, title, description, inline = false, onOpenManual }: Props) {
  const [collapsed, setCollapsed] = useState<boolean>(() => Boolean(readCollapsedMap()[screenKey]));

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    writeCollapsedState(screenKey, next);
  };

  return (
    <div
      className={`trc-intro-strip no-print ${
        inline ? "rounded-md border border-[#d4e4f4] px-3.5 py-2" : "px-4 py-2 sm:px-6"
      }`}
    >
      <div className={inline ? "" : "mx-auto max-w-[1600px]"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-brand" />
            <span className="text-[13px] font-semibold text-slate-900">{title}</span>
          </div>
          <div className="flex items-center gap-3">
            {onOpenManual && (
              <button
                type="button"
                onClick={onOpenManual}
                className="text-xs font-semibold text-brand hover:underline"
              >
                Read the guide
              </button>
            )}
            <button
              type="button"
              onClick={toggle}
              className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
            >
              {collapsed ? "Show guide" : "Hide guide"}
              {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
        {!collapsed && (
          <p className="mt-1 max-w-5xl text-[12.5px] leading-relaxed text-slate-700">{description}</p>
        )}
      </div>
    </div>
  );
}
