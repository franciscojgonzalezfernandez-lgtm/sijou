"use client";

import { useEffect, useRef, useState } from "react";

/** Stripe.js must come from Stripe's own domain; the path pins its release (F-032 plan). */
const STRIPE_JS = "https://js.stripe.com/endive/stripe.js";

interface EmbeddedCheckout {
  mount(element: HTMLElement): void;
  destroy(): void;
}

interface StripeJs {
  createEmbeddedCheckoutPage(options: {
    fetchClientSecret: () => Promise<string>;
  }): Promise<EmbeddedCheckout>;
}

declare global {
  interface Window {
    Stripe?: (publishableKey: string) => StripeJs;
  }
}

function loadStripeJs(): Promise<void> {
  if (window.Stripe) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${STRIPE_JS}"]`);
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("Stripe.js did not load")), {
      once: true,
    });
    if (!existing) {
      script.src = STRIPE_JS;
      script.async = true;
      document.head.append(script);
    }
  });
}

/**
 * F-032, constitution IX: the checkout's only island. The payment form is an iframe that only
 * Stripe.js can mount, so this loads Stripe.js (on this page alone, after the page has painted)
 * and mounts the session the server opened. Card data never touches our pages.
 */
export function StripeCheckout({
  publishableKey,
  clientSecret,
  loading,
  failed,
}: {
  publishableKey: string;
  clientSecret: string;
  loading: string;
  failed: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    let cancelled = false;
    let checkout: EmbeddedCheckout | undefined;
    void (async () => {
      try {
        await loadStripeJs();
        if (cancelled || !window.Stripe) return;
        const mounted = await window.Stripe(publishableKey).createEmbeddedCheckoutPage({
          fetchClientSecret: () => Promise.resolve(clientSecret),
        });
        if (cancelled || !container.current) {
          mounted.destroy();
          return;
        }
        checkout = mounted;
        mounted.mount(container.current);
        setState("ready");
      } catch {
        if (!cancelled) setState("failed");
      }
    })();
    return () => {
      cancelled = true;
      checkout?.destroy();
    };
  }, [publishableKey, clientSecret]);

  return (
    <div className="flex flex-col gap-3">
      <p role="status" className={state === "ready" ? "sr-only" : "type-body text-ink-muted"}>
        {state === "loading" ? loading : state === "failed" ? failed : ""}
      </p>
      <div ref={container} data-stripe-checkout data-state={state} className="min-h-96" />
    </div>
  );
}
