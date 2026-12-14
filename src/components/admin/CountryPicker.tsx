"use client";

import { FieldDescription, FieldError, useField, useFormFields } from "@payloadcms/ui";
import type { TextFieldClientComponent } from "payload";
import { useId, useMemo, useState } from "react";

import { COUNTRY_CODES, countryName, HOME_COUNTRY } from "@/domain/shipping/countries";

const ZONE_FIELD = /^zones\.(\d+)\.(countries|name)$/;

/** Folds accents and case so «oster» finds «Österreich» and «espana» finds «España». */
function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Countries as native checkboxes with a filter (F-031 CA-1, CA-2, CA-7; constitution II), for a
 * zone's countries and for the blocked list. Payload's default hasMany text widget is a free-text
 * react-select. A country already in another zone is disabled with that zone's name, and
 * Switzerland cannot be blocked; the server checks both again on save.
 */
export const CountryPicker: TextFieldClientComponent = ({ field, path, readOnly }) => {
  const { value, setValue, showError, errorMessage } = useField<string[] | null>({ path });
  const [query, setQuery] = useState("");
  const legendId = useId();
  const filterId = useId();
  const label = typeof field.label === "string" ? field.label : path;
  const selected = useMemo(() => new Set(Array.isArray(value) ? value : []), [value]);
  const isBlockedList = path === "blockedCountries";
  const ownRow = ZONE_FIELD.exec(path)?.[1];

  // Who already has each country: the other zones' rows of the same form.
  const zoneFields = useFormFields(([fields]) =>
    Object.entries(fields).filter(([key]) => ZONE_FIELD.test(key)),
  );
  const takenBy = useMemo(() => {
    const names = new Map<string, string>();
    const countries = new Map<string, unknown>();
    for (const [key, state] of zoneFields) {
      const [, row, kind] = ZONE_FIELD.exec(key) ?? [];
      if (row === undefined) continue;
      if (kind === "name") names.set(row, typeof state.value === "string" ? state.value : "");
      else countries.set(row, state.value);
    }
    const owner = new Map<string, string>();
    for (const [row, codes] of countries) {
      if (row === ownRow || !Array.isArray(codes)) continue;
      for (const code of codes) {
        if (typeof code === "string") owner.set(code, names.get(row) || `Zona ${Number(row) + 1}`);
      }
    }
    return owner;
  }, [zoneFields, ownRow]);

  const all = useMemo(
    () =>
      [...COUNTRY_CODES]
        .map((code) => ({ code, name: countryName(code, "es") }))
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
    [],
  );
  const needle = fold(query.trim());
  const shown = needle
    ? all.filter(({ code, name }) => fold(name).includes(needle) || fold(code) === needle)
    : all;

  function lockReason(code: string): string | null {
    if (isBlockedList) return code === HOME_COUNTRY ? "necesaria para TWINT" : null;
    const owner = takenBy.get(code);
    return owner && !selected.has(code) ? `en ${owner}` : null;
  }

  function toggle(code: string, checked: boolean) {
    const current = [...selected];
    setValue(checked ? [...current, code] : current.filter((c) => c !== code));
  }

  const chosen = all.filter(({ code }) => selected.has(code));

  return (
    <fieldset
      className={`field-type country-picker${showError ? "error" : ""}`}
      aria-labelledby={legendId}
      disabled={readOnly}
    >
      <legend id={legendId} className="field-label">
        {label}
        {field.required && <span className="required">*</span>}
      </legend>
      <FieldError message={errorMessage} path={path} showError={showError} />
      <p className="country-picker__count" aria-live="polite">
        {chosen.length === 1 ? "1 país elegido" : `${chosen.length} países elegidos`}
      </p>
      {chosen.length > 0 && (
        <ul className="country-picker__chosen">
          {chosen.map(({ code, name }) => (
            <li key={code}>
              <button
                type="button"
                className="country-picker__chip"
                onClick={() => toggle(code, false)}
                aria-label={`Quitar ${name}`}
              >
                {name} <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <label htmlFor={filterId} className="country-picker__filter-label">
        Buscar país
      </label>
      <input
        id={filterId}
        type="search"
        className="country-picker__filter"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoComplete="off"
      />
      {shown.length === 0 ? (
        <p>Ningún país coincide.</p>
      ) : (
        <ul className="country-picker__list">
          {shown.map(({ code, name }) => {
            const reason = lockReason(code);
            return (
              <li key={code}>
                <label className="checkbox-relationship__option">
                  <input
                    type="checkbox"
                    value={code}
                    checked={selected.has(code)}
                    disabled={reason !== null}
                    onChange={(event) => toggle(code, event.target.checked)}
                  />
                  {name} ({code})
                  {reason && <span className="country-picker__reason"> · {reason}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {field.admin?.description && (
        <FieldDescription description={field.admin.description} path={path} />
      )}
    </fieldset>
  );
};
