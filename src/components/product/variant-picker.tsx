"use client";

import { useEffect, useRef } from "react";

import {
  type PageOption,
  type PageVariant,
  maxUnits,
  photosShown,
  soldOutValues,
  variantBySku,
  variantFor,
} from "@/domain/products/product-page";
import type { Attribute, Combination } from "@/domain/products/variant-options";
import { addToCart } from "@/lib/cart-actions";
import { notifyCartChange } from "@/lib/cart-count";

/** Codes only: the labels are already in the server's HTML. */
export type PickerOption = Pick<PageOption, "attribute"> & { values: { code: string }[] };

/**
 * F-022 D-2, constitution IX: the product page's only island. The server renders everything for
 * the default variant, plus one hidden block (price, stock, SKU, button) per other variant. This
 * only switches between them when a value is chosen, shows that variant's photos, keeps `?v=` in
 * the URL and says the change in the live region. It renders nothing itself.
 */
export function VariantPicker({
  rootId,
  variants,
  options,
}: {
  rootId: string;
  variants: PageVariant[];
  options: PickerOption[];
}) {
  /** The variant the visitor chose: it outlives the effect, which runs again on a new render. */
  const chosen = useRef<string | null>(null);
  useEffect(() => {
    const root = document.getElementById(rootId);
    const form = root?.querySelector<HTMLFormElement>("form[data-purchase]");
    if (!root || !form) return;
    const live = root.querySelector<HTMLElement>("[data-live]");
    const say = (text: string) => {
      if (live) live.textContent = text;
    };
    const radios = [...form.querySelectorAll<HTMLInputElement>("input[type=radio]")];

    const show = (variant: PageVariant, announce: boolean) => {
      for (const radio of radios) {
        radio.checked = variant.values[radio.name as Attribute] === radio.value;
      }
      let text = "";
      for (const panel of root.querySelectorAll<HTMLFieldSetElement>("[data-panel]")) {
        const own = panel.dataset.panel === String(variant.id);
        panel.hidden = !own;
        panel.disabled = !own;
        if (own && panel.dataset.announce) text = panel.dataset.announce;
      }
      const photos = [...root.querySelectorAll<HTMLElement>("[data-photo]")];
      const shown = photosShown(
        photos.map((photo) =>
          photo.dataset.photo ? photo.dataset.photo.split(",").map(Number) : [],
        ),
        variant.id,
      );
      photos.forEach((photo, index) => (photo.hidden = !shown[index]));
      root.querySelector("[data-gallery]")?.scrollTo({ left: 0 });
      const marks = soldOutValues(variants, options, variant.values);
      for (const mark of root.querySelectorAll<HTMLElement>("[data-sold-out]")) {
        mark.hidden = !marks.has(mark.dataset.soldOut ?? "");
      }
      const quantity = form.querySelector<HTMLInputElement>("input[name=quantity]");
      if (quantity) {
        quantity.max = String(maxUnits(variant));
        if (Number(quantity.value) > maxUnits(variant)) quantity.value = "1";
      }
      if (announce) say(text);
    };
    const keepInUrl = (sku: string) => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("v") === sku) return;
      url.searchParams.set("v", sku);
      window.history.replaceState(window.history.state, "", url);
    };

    const checked = (): Combination => {
      const selected: Combination = {};
      for (const radio of radios) {
        if (radio.checked) selected[radio.name as Attribute] = radio.value;
      }
      return selected;
    };

    // CA-4: `?v={sku}` opens on that variant; an unknown one keeps the default. Without it, a
    // value chosen before this island hydrated (or restored by the browser) is kept, so the
    // radios and the visible price, stock and photos never disagree.
    // After adding to the cart, Next.js renders the page again and puts back the URL it had when
    // the button was pressed: a variant chosen since then wins over that old `?v=`.
    const kept = variantBySku(variants, chosen.current, null);
    if (kept) keepInUrl(kept.sku);
    const fromUrl = variantBySku(
      variants,
      new URLSearchParams(window.location.search).get("v"),
      null,
    );
    const fromRadios = fromUrl ? null : variantFor(variants, checked());
    const initial = fromUrl ?? fromRadios;
    const shownPanel = root.querySelector<HTMLElement>("[data-panel]:not([hidden])");
    if (initial && (fromUrl || shownPanel?.dataset.panel !== String(initial.id))) {
      show(initial, false);
    }

    const onChange = (event: Event) => {
      const changed = event.target as HTMLInputElement;
      if (changed.type !== "radio") return;
      const variant = variantFor(variants, checked(), changed.name as Attribute);
      if (!variant) return;
      chosen.current = variant.sku;
      show(variant, true);
      keepInUrl(variant.sku);
    };

    // D-3: the server checks the variant and quantity; its answer goes to the live region.
    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      say("");
      void addToCart(new FormData(form, event.submitter)).then((result) => {
        // F-060 CA-4: a reservation needs an account; the sign-in page explains it and comes back.
        if (result.signIn) {
          window.location.assign(result.signIn);
          return;
        }
        say(result.message);
        // F-030 CA-10: the header's count follows.
        if (result.count !== undefined) notifyCartChange(result.count);
      });
    };

    // Zoom without Invoker Commands (`commandfor`): the same, by hand.
    const onClick = (event: MouseEvent) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[commandfor]");
      if (!button || "command" in HTMLButtonElement.prototype) return;
      const dialog = document.getElementById(button.getAttribute("commandfor") ?? "");
      if (!(dialog instanceof HTMLDialogElement)) return;
      if (button.getAttribute("command") === "show-modal") dialog.showModal();
      else dialog.close();
    };

    form.addEventListener("change", onChange);
    root.dataset.enhanced = "";
    form.addEventListener("submit", onSubmit);
    root.addEventListener("click", onClick);
    return () => {
      form.removeEventListener("change", onChange);
      form.removeEventListener("submit", onSubmit);
      root.removeEventListener("click", onClick);
    };
  }, [rootId, variants, options]);

  return null;
}
