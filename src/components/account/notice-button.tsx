"use client";

import { useActionState, useEffect, useRef, useState } from "react";

import { buttonClasses } from "@/components/ui/button";
import { type AccountToolState, toggleNoticeAction } from "@/lib/account-data-actions";

/**
 * F-063 CA-1, CA-3: «Avísame cuando vuelva» on a sold-out variant. The product page is cached and
 * the same for everyone: each browser asks once for its open notices, and only when it has signed
 * in (plan D-6, like the wishlist's heart). Without a session the click leads to sign-in and back.
 */

const HINT = "account_hint=1";
let open: Promise<Set<number>> | null = null;

function openNotices(): Promise<Set<number>> {
  open ??= fetch("/api/account/notices", { credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) return new Set<number>();
      const { ids } = (await response.json()) as { ids: number[] };
      return new Set(ids);
    })
    .catch(() => new Set<number>());
  return open;
}

const idle: AccountToolState = { status: "idle" };

export function NoticeButton({
  variant,
  locale,
  texts,
  secondary = false,
}: {
  variant: number;
  locale: string;
  /** F-060: «Reservar» is the main button beside it. */
  secondary?: boolean;
  texts: { ask: string; asked: string; cancel: string; saved: string; cancelled: string };
}) {
  const [state, action, pending] = useActionState(toggleNoticeAction, idle);
  const [known, setKnown] = useState(false);
  const back = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (back.current) back.current.value = `${location.pathname}${location.search}`;
    if (!document.cookie.split("; ").includes(HINT)) return;
    let live = true;
    void openNotices().then((ids) => {
      if (live) setKnown(ids.has(variant));
    });
    return () => {
      live = false;
    };
  }, [variant]);

  const asked = state.status === "notice" ? state.open : known;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="variant" value={variant} />
      <input ref={back} type="hidden" name="back" defaultValue="" />
      {asked && <p className="type-body-sm text-ink">{texts.asked}</p>}
      <button
        type="submit"
        disabled={pending}
        className={buttonClasses(
          asked || secondary ? "secondary" : "primary",
          "min-w-56 self-start",
        )}
      >
        {asked ? texts.cancel : texts.ask}
      </button>
      <p role="status" className="type-body-sm text-ink min-h-5">
        {state.status === "notice" ? (state.open ? texts.saved : texts.cancelled) : ""}
      </p>
    </form>
  );
}
