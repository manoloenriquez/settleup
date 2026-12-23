"use client";

import * as React from "react";
import { useRef, useEffect } from "react";
import { X } from "lucide-react";

type ContentDialogProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
};

const sizes = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
};

export function ContentDialog({
  open,
  onClose,
  title,
  children,
  size = "md",
}: ContentDialogProps): React.ReactElement {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label={title}
      className={`m-auto max-h-[90dvh] backdrop:bg-black/40 rounded-2xl border border-slate-200 bg-white p-0 shadow-lg w-[calc(100%-2rem)] ${sizes[size]} animate-scale-in`}
    >
      <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-100">
        <h3 className="min-w-0 truncate text-lg font-semibold text-slate-900">{title}</h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
        >
          <X size={18} />
        </button>
      </div>
      {/* 90dvh minus the header. Keep a max-height: a flex-grow body collapses to nothing on iOS.
          relative keeps sr-only inputs inside this scroller; otherwise the whole card scrolls too. */}
      <div className="relative max-h-[calc(90dvh-4.5rem)] overflow-y-auto break-words px-6 py-4">
        {children}
      </div>
    </dialog>
  );
}
