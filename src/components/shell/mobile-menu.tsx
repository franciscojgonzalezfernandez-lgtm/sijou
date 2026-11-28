"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import { cx } from "@/components/ui/cx";

import { CloseIcon, MenuIcon } from "./icons";

interface Props {
  label: string;
  closeLabel: string;
  children: ReactNode;
}

/**
 * Mobile menu panel (F-020 CA-2) on the native `<dialog>` + `showModal()`, like the F-004 Dialog:
 * the browser keeps focus inside and makes the page inert, Esc closes, and focus goes back to the
 * button. The menu itself is server-rendered `children`; following one of its links closes it.
 */
export function MobileMenu({ label, closeLabel, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onClose = () => trigger.current?.focus();
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target === dialog || target.closest("[data-close], a[href]")) dialog.close();
    };
    dialog.addEventListener("close", onClose);
    dialog.addEventListener("click", onClick);
    return () => {
      dialog.removeEventListener("close", onClose);
      dialog.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
        className="text-ink hover:bg-subtle -ml-2 inline-flex min-h-11 items-center gap-2 rounded-md px-2 font-sans text-sm font-medium"
      >
        <MenuIcon />
        {/* Very narrow screens (320px, a 200% zoom): the icon alone, the name stays. */}
        <span className="max-[359px]:sr-only">{label}</span>
      </button>
      <dialog
        ref={ref}
        aria-labelledby={titleId}
        className={cx(
          "bg-raised text-ink shadow-overlay m-0 h-dvh max-h-none w-[min(22rem,88vw)] max-w-none overflow-y-auto p-0",
          "backdrop:bg-[rgb(52_45_34/0.45)] forced-colors:border-r",
          "opacity-0 transition-[opacity,display,overlay] transition-discrete duration-(--duration-base) open:opacity-100 starting:open:opacity-0",
        )}
      >
        <div className="flex flex-col gap-4 p-4">
          <div className="flex items-center justify-between gap-4">
            <h2 id={titleId} className="type-subtitle text-brand">
              {label}
            </h2>
            <button
              type="button"
              data-close
              className="text-ink hover:bg-subtle -mr-2 inline-flex min-h-11 items-center gap-1 rounded-md px-2 font-sans text-sm"
            >
              <CloseIcon />
              {closeLabel}
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </>
  );
}
