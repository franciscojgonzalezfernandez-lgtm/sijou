"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { type AccountToolState, toggleWishAction } from "@/lib/account-data-actions";

/**
 * F-034 CA-3: the heart that saves a product to the wishlist. The page is the same for everyone
 * (and cached); each browser asks once for its own saved ids, and only when it has signed in
 * (plan D-11). Without a session the click leads to the sign-in form and back.
 */

const HINT = "account_hint=1";
let saved: Promise<Set<number>> | null = null;

/** One request per page load, shared by every heart on it. */
function savedIds(): Promise<Set<number>> {
  saved ??= fetch("/api/account/wishlist", { credentials: "same-origin" })
    .then(async (response) => {
      if (response.status === 401) {
        // The hint outlived the session: forget it, so later pages skip the request.
        document.cookie = "account_hint=; path=/; max-age=0";
        return new Set<number>();
      }
      if (!response.ok) return new Set<number>();
      const { ids } = (await response.json()) as { ids: number[] };
      return new Set(ids);
    })
    .catch(() => new Set<number>());
  return saved;
}

const idle: AccountToolState = { status: "idle" };

export function WishButton({
  product,
  locale,
  label,
  className,
}: {
  product: number;
  locale: string;
  /** «Save {name} to your wishlist»: the same in both states; `aria-pressed` tells which. */
  label: string;
  className?: string;
}) {
  const [state, action, pending] = useActionState(toggleWishAction, idle);
  const [known, setKnown] = useState(false);
  const back = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (back.current) back.current.value = `${location.pathname}${location.search}`;
    if (!document.cookie.split("; ").includes(HINT)) return;
    let live = true;
    void savedIds().then((ids) => {
      if (live) setKnown(ids.has(product));
    });
    return () => {
      live = false;
    };
  }, [product]);

  useEffect(() => {
    if (state.status !== "wish" || !saved) return;
    // Later pages of this visit start from what was just saved or removed.
    void saved.then((ids) => {
      if (state.saved) ids.add(product);
      else ids.delete(product);
    });
  }, [state, product]);

  const pressed = state.status === "wish" ? state.saved : known;
  return (
    <form action={action} className={className}>
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="product" value={product} />
      {/* Back to this page after signing in; without JavaScript, to the account. */}
      <input ref={back} type="hidden" name="back" defaultValue="" />
      <button
        type="submit"
        aria-pressed={pressed}
        aria-label={label}
        disabled={pending}
        className="bg-raised/90 text-accent-ink hover:bg-surface-hover inline-flex size-11 items-center justify-center rounded-full shadow-sm disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path
            d="M12 20.5s-7.5-4.6-7.5-10.1A4.4 4.4 0 0 1 12 7.6a4.4 4.4 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1Z"
            fill={pressed ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
        </svg>
      </button>
    </form>
  );
}
