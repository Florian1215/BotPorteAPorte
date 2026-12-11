import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Centered pop-up over the page (and the admin page): title, close button, Escape or a click outside closes it. */
export function Modal({
  title,
  subtitle,
  action,
  wide = false,
  divider = true,
  onClose,
  children,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Shown on the right of the title, before the close button (e.g. a logo). */
  action?: ReactNode;
  /** The line under the title. */
  divider?: boolean;
  /** Room for a second column (e.g. a map next to a form). */
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[1300] flex animate-[fade-in_.12s_ease-out] items-end justify-center bg-zinc-950/30 p-3 sm:items-center"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal
        className={`flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-xl ${wide ? "max-w-3xl" : "max-w-lg"}`}
      >
        <div className={`flex shrink-0 items-start gap-3 py-3.5 pr-2 pl-5 ${divider ? "border-b border-zinc-950/5" : "pb-0"}`}>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-xl font-semibold tracking-[-0.02em]">{title}</h2>
            {subtitle && <p className="truncate text-sm text-zinc-500">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
          <button
            type="button"
            aria-label="Fermer"
            onClick={onClose}
            className="flex size-9 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
