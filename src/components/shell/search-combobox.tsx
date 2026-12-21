"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";

import { isSearchable } from "@/domain/search/search";
import type { Locale } from "@/i18n/locales";

interface Suggestion {
  name: string;
  href: string;
}

interface Props {
  id: string;
  locale: Locale;
  defaultValue?: string;
  className: string;
}

/** Wait after the last key before asking for suggestions. */
const DELAY_MS = 150;

/**
 * F-023 CA-5: the search field as an ARIA 1.2 combobox with a list of up to 5 product
 * suggestions. Plan D-2: the only public island that fetches data, from a CDN-cached GET endpoint.
 * Without JavaScript it is the plain field of the GET form (F-020 CA-1).
 */
export function SearchCombobox({ id, locale, defaultValue = "", className }: Props) {
  const t = useTranslations("SearchForm");
  const [value, setValue] = useState(defaultValue);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState("");
  // What was typed: suggestions follow typing, never the value the page was loaded with.
  const [query, setQuery] = useState("");
  const listId = `${id}-suggestions`;
  const field = useRef<HTMLInputElement>(null);

  // Text typed into the server-rendered field before this island hydrated never fired onChange
  // (React does not replay input events): pick it up, so it shows suggestions like any typing.
  useEffect(() => {
    const typed = field.current?.value ?? "";
    if (typed === defaultValue) return;
    setValue(typed);
    setQuery(typed);
  }, [defaultValue]);

  useEffect(() => {
    if (!isSearchable(query)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ locale, q: query.trim() });
      fetch(`/api/search/suggest?${params.toString()}`, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : { products: [] }))
        .then(({ products }: { products: Suggestion[] }) => {
          setItems(products);
          setActive(-1);
          setOpen(products.length > 0);
          setStatus(
            products.length === 0
              ? t("noSuggestions")
              : t("suggestionCount", { count: products.length }),
          );
        })
        .catch(() => {
          // Aborted by the next key, or offline: the form still works.
        });
    }, DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, locale, t]);

  const close = () => {
    setOpen(false);
    setActive(-1);
  };

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const count = items.length;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (count === 0) return;
        event.preventDefault();
        const down = event.key === "ArrowDown";
        if (!open) {
          setOpen(true);
          setActive(down ? 0 : count - 1);
          return;
        }
        setActive((current) =>
          down ? (current + 1) % count : current <= 0 ? count - 1 : current - 1,
        );
        return;
      }
      case "Enter": {
        const item = open ? items[active] : undefined;
        if (!item) return; // The form searches.
        event.preventDefault();
        window.location.assign(item.href);
        return;
      }
      case "Escape":
        if (open) {
          event.preventDefault();
          close();
        } else if (value) {
          event.preventDefault();
          setValue("");
          setQuery("");
        }
        return;
    }
  }

  const expanded = open && items.length > 0;
  return (
    <div className="relative">
      <input
        ref={field}
        id={id}
        name="q"
        type="search"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          setValue(next);
          setQuery(next);
          if (!isSearchable(next)) {
            setItems([]);
            close();
            setStatus("");
          }
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
        autoComplete="off"
        className={className}
      />
      <div
        id={listId}
        role="listbox"
        tabIndex={-1}
        aria-label={t("suggestions")}
        hidden={!expanded}
        // Keeps the focus in the field while an option is clicked.
        onMouseDown={(event) => event.preventDefault()}
        className="bg-raised text-ink shadow-overlay border-line absolute top-full left-0 z-50 mt-1 w-full min-w-64 rounded-md border py-1"
      >
        {items.map((item, index) => (
          // The field handles the keyboard (ARIA combobox pattern): options are only clicked.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={item.href}
            id={`${listId}-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            onClick={() => window.location.assign(item.href)}
            className="aria-selected:bg-accent-soft hover:bg-surface-hover cursor-pointer px-3 py-2 font-sans text-sm"
          >
            {item.name}
          </div>
        ))}
      </div>
      {/* Not role="status": the header already has one (the cart count). */}
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {status}
      </p>
    </div>
  );
}
