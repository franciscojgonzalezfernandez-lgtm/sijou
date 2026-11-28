"use client";

import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";

import { Link } from "@/i18n/navigation";
import { CART_CHANGE_EVENT, countFromEvent, readCartCount } from "@/lib/cart-count";

import { CartIcon } from "./icons";

interface CartState {
  count: number;
  /** True once the count changed on this page: only then is it announced. */
  changed: boolean;
}

const SERVER: CartState = { count: 0, changed: false };
let state: CartState | null = null;
const listeners = new Set<() => void>();

function onChange(event: Event) {
  const count = countFromEvent(event);
  if (count === null) return;
  state = { count, changed: true };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener(CART_CHANGE_EVENT, onChange);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener(CART_CHANGE_EVENT, onChange);
  };
}

function snapshot(): CartState {
  state ??= { count: readCartCount(document.cookie), changed: false };
  return state;
}

/**
 * Cart link with its item count (F-020 CA-8): the count comes from the `cart_count` cookie and
 * `cart:change` events (src/lib/cart-count.ts), never from the server render, so pages stay static.
 */
export function CartLink({ current }: { current: boolean }) {
  const t = useTranslations("Header");
  const { count, changed } = useSyncExternalStore(subscribe, snapshot, () => SERVER);
  return (
    <>
      <Link
        href="/cart"
        aria-current={current ? "page" : undefined}
        className="text-ink hover:bg-subtle relative inline-flex size-11 items-center justify-center rounded-md"
      >
        <CartIcon />
        <span className="sr-only">{t("cart", { count })}</span>
        <span
          aria-hidden="true"
          className="bg-accent text-on-accent absolute top-0.5 right-0 flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-sans text-xs leading-none font-semibold"
        >
          {count > 99 ? "99+" : count}
        </span>
      </Link>
      <span role="status" className="sr-only">
        {changed ? t("cartStatus", { count }) : ""}
      </span>
    </>
  );
}
