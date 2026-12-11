import { ChevronDown, Plus } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/**
 * Admin picker: a button showing the selected item; open, it lists the other items, then a "Créer" button
 * (or the creation form once that button is clicked). Closes on a click outside or Escape.
 */
export function Dropdown({
  open,
  onOpenChange,
  selected,
  children,
  createLabel,
  creating,
  onCreate,
  createForm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Content of the closed button (the selected item). */
  selected: ReactNode;
  /** The other items, as <DropdownItem>s. */
  children?: ReactNode;
  /** Optional "Créer" button at the bottom, then its form once clicked. */
  createLabel?: string;
  creating?: boolean;
  onCreate?: () => void;
  createForm?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !root.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={root} className="relative max-w-xl">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`flex w-full items-center gap-3 rounded-2xl bg-white p-3.5 text-left ring-1 transition hover:bg-zinc-50 ${
          open ? "ring-2 ring-brand-500" : "ring-zinc-950/[0.08]"
        }`}
      >
        <span className="min-w-0 flex-1">{selected}</span>
        <ChevronDown className={`size-5 shrink-0 text-zinc-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-2 animate-[fade-in_.1s_ease-out] overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-zinc-950/[0.08]">
          {children && <ul className="max-h-80 divide-y divide-zinc-950/5 overflow-y-auto">{children}</ul>}
          {createLabel && (
            <div className={`p-2 ${children ? "border-t border-zinc-950/5" : ""}`}>
              {creating ? (
                createForm
              ) : (
                <button
                  type="button"
                  onClick={onCreate}
                  className="flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50"
                >
                  <Plus className="size-4" strokeWidth={2.5} />
                  {createLabel}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One of the other items of a <Dropdown>: a main button, and optional actions on its right. */
export function DropdownItem({
  onClick,
  disabled,
  children,
  actions,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <li className="flex items-center">
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className="min-w-0 flex-1 px-3.5 py-3 text-left hover:bg-zinc-50 disabled:opacity-50"
      >
        {children}
      </button>
      {actions}
    </li>
  );
}
