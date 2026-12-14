"use client";

import { useEffect, useState } from "react";

import { acknowledgeCart, changeCart } from "@/lib/cart-actions";
import { notifyCartChange } from "@/lib/cart-count";

/** Waits (a few frames at most) until the server's new cart is on the page. */
function whenGone(selector: string, then: () => void, frames = 60) {
  if (frames === 0 || !document.querySelector(selector)) then();
  else requestAnimationFrame(() => whenGone(selector, then, frames - 1));
}

/**
 * D-3, CA-9, CA-10: the cart page's only island. The forms work without it (they post to the
 * Server Action and the page comes back); with it they post in place, the server's answer is
 * said in a live region, the header count follows (F-020) and the focus moves to the next line
 * when one is removed. D-4: it also saves the corrections the page showed on load.
 */
export function CartEnhancer({ rootId, locale }: { rootId: string; locale: string }) {
  const [message, setMessage] = useState("");

  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;

    if (root.dataset.stale !== undefined) {
      void acknowledgeCart(locale).then((result) => {
        if (result.count !== undefined) notifyCartChange(result.count);
      });
    }

    const onSubmit = (event: SubmitEvent) => {
      const form = event.target as HTMLFormElement;
      if (!form.matches("[data-cart-form]")) return;
      event.preventDefault();
      const data = new FormData(form, event.submitter);
      const line = form.closest<HTMLElement>("[data-line]");
      const removing =
        line !== null &&
        (data.get("intent") === "remove" ||
          (data.get("intent") === "update" && data.get("quantity") === "0"));
      const next = line?.nextElementSibling ?? line?.previousElementSibling ?? null;
      const nextId = next instanceof HTMLElement ? next.dataset.line : undefined;
      setMessage("");
      void changeCart(data)
        .then((result) => {
          setMessage(result.message);
          if (result.count !== undefined) notifyCartChange(result.count);
          if (!removing || !result.ok || !line) return;
          whenGone(`[data-line="${line.dataset.line}"]`, () => {
            const target =
              (nextId &&
                document.querySelector<HTMLElement>(
                  `[data-line="${nextId}"] input[name=quantity], [data-line="${nextId}"] button`,
                )) ||
              document.querySelector<HTMLElement>("#main");
            target?.focus();
          });
        })
        .catch(() => setMessage(root.dataset.error ?? ""));
    };

    root.addEventListener("submit", onSubmit);
    return () => root.removeEventListener("submit", onSubmit);
  }, [rootId, locale]);

  return (
    <p role="status" className="type-body text-ink empty:hidden">
      {message}
    </p>
  );
}
