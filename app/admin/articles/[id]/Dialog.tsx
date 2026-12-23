"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/** A question that needs an answer before something changes. Escape and Cancel close it. */
export function Dialog({
  title,
  confirm,
  busy = false,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  confirm: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
  }, []);
  return (
    <dialog ref={ref} className="ask" aria-labelledby={id} onClose={onClose}>
      <h2 id={id} className="text-[26px]">
        {title}
      </h2>
      <div className="mt-4 grid gap-4">{children}</div>
      <p className="mt-6 flex flex-wrap gap-3">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onConfirm}>
          {busy ? "One moment…" : confirm}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => ref.current?.close()}>
          Cancel
        </button>
      </p>
    </dialog>
  );
}
