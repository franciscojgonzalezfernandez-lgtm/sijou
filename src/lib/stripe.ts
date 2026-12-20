import "server-only";

import Stripe from "stripe";

import type { PaymentsMode } from "@/domain/checkout/mode";
import { paymentsModeOf, serverEnv } from "@/env";

/**
 * The Stripe API version this code was written against (F-032 plan). The webhook destinations
 * are created with the same one (F-033), so events and responses have one shape.
 */
export const STRIPE_API_VERSION = "2026-11-18.endive";

/** F-032 CA-10: off without keys, otherwise test or live (a wrong combination fails the start). */
export function paymentsMode(): Exclude<PaymentsMode, { kind: "error" }>["kind"] {
  const mode = paymentsModeOf(serverEnv(), process.env);
  return mode.kind === "error" ? "off" : mode.kind;
}

/**
 * D-7: «Pagar» only goes on where the webhook can create the order (its signing secret is set)
 * and the switch `PAYMENTS=on` says so, so a payment is never taken without an order.
 */
export function paymentsEnabled(): boolean {
  const env = serverEnv();
  return paymentsMode() !== "off" && Boolean(env.STRIPE_WEBHOOK_SECRET) && env.PAYMENTS === "on";
}

let client: Stripe | undefined;

/** The Stripe client, one per process. Throws without a key: check `paymentsMode()` first. */
export function stripeClient(): Stripe {
  const key = serverEnv().STRIPE_SECRET_KEY;
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  client ??= new Stripe(key, {
    apiVersion: STRIPE_API_VERSION,
    maxNetworkRetries: 2,
    timeout: 8_000,
    appInfo: { name: "sijou" },
  });
  return client;
}

/** The publishable key, for Stripe.js on the checkout page. */
export function publishableKey(): string {
  const key = serverEnv().NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key) throw new Error("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY is not set");
  return key;
}
