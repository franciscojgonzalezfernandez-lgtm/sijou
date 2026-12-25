import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { isCategoryPath, movedCategoryPath } from "./lib/category-gate";
import { productRoute } from "./lib/product-gate";
import { collectionExists, currentSlug, reservationLinkExists } from "./lib/slug-gate";
import proxy from "./proxy";

vi.mock("./lib/category-gate", () => ({
  isCategoryPath: vi.fn(),
  movedCategoryPath: vi.fn(() => Promise.resolve(null)),
}));
vi.mock("./lib/product-gate", () => ({ productRoute: vi.fn() }));
vi.mock("./lib/slug-gate", () => ({
  collectionExists: vi.fn(() => Promise.resolve(true)),
  currentSlug: vi.fn(() => Promise.resolve(null)),
  reservationLinkExists: vi.fn(() => Promise.resolve(true)),
}));
const gate = vi.mocked(isCategoryPath);
const products = vi.mocked(productRoute);
const movedCategory = vi.mocked(movedCategoryPath);
const collections = vi.mocked(collectionExists);
const current = vi.mocked(currentSlug);

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, "https://shop.test"), {
    headers: { "sec-fetch-dest": "document", ...headers },
  });
}

function redirectTarget(response: Response) {
  const location = response.headers.get("location");
  return location ? new URL(location).pathname : null;
}

describe("proxy: language negotiation", () => {
  it("CA-2: redirects / to the browser language", async () => {
    const res = await proxy(request("/", { "accept-language": "de-CH,de;q=0.9,en;q=0.8" }));
    expect(res.status).toBe(307);
    expect(redirectTarget(res)).toBe("/de");
  });

  it("CA-2: respects weights in Accept-Language", async () => {
    const res = await proxy(request("/", { "accept-language": "fr;q=1, es;q=0.8, en;q=0.5" }));
    expect(redirectTarget(res)).toBe("/es");
  });

  it("CA-2: an unsupported browser language falls back to English", async () => {
    expect(redirectTarget(await proxy(request("/", { "accept-language": "fr-FR" })))).toBe("/en");
  });

  it("CA-3: the locale cookie wins over the browser language", async () => {
    const res = await proxy(request("/", { "accept-language": "de", cookie: "NEXT_LOCALE=es" }));
    expect(redirectTarget(res)).toBe("/es");
  });

  it("CA-3: an invalid cookie is ignored", async () => {
    const res = await proxy(request("/", { "accept-language": "de", cookie: "NEXT_LOCALE=xx" }));
    expect(redirectTarget(res)).toBe("/de");
  });

  it("CA-9: a crawler without Accept-Language gets English", async () => {
    expect(redirectTarget(await proxy(request("/")))).toBe("/en");
  });

  it("CA-9: prefixed URLs are never redirected (no loops)", async () => {
    const res = await proxy(request("/de", { "accept-language": "es" }));
    expect(res.headers.get("location")).toBeNull();
  });

  it("CA-1: unprefixed paths get a prefix", async () => {
    expect(redirectTarget(await proxy(request("/about", { "accept-language": "es" })))).toBe(
      "/es/about",
    );
  });

  it("CA-4: visiting another language stores the choice in the cookie", async () => {
    const res = await proxy(request("/es", { "accept-language": "en" }));
    expect(res.headers.get("set-cookie")).toMatch(/NEXT_LOCALE=es/);
  });

  it("CA-4: background requests (prefetch) never change the cookie", async () => {
    const res = await proxy(request("/es", { "accept-language": "en", "sec-fetch-dest": "empty" }));
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

describe("proxy: unknown pages (F-020 D-5)", () => {
  beforeEach(() => {
    gate.mockReset();
    gate.mockImplementation((_locale, segments) =>
      Promise.resolve(segments.join("/") === "rostro/cremas"),
    );
  });

  const rewrite = (res: Response) => res.headers.get("x-middleware-rewrite");

  it("a path that is no category is rewritten to the 404 page", async () => {
    const res = await proxy(request("/de/no-existe"));
    expect(new URL(rewrite(res) ?? "").pathname).toBe("/de/404");
    expect(gate).toHaveBeenCalledWith("de", ["no-existe"]);
  });

  it("an existing category goes through, with its segments decoded", async () => {
    const res = await proxy(request("/es/rostro/cremas"));
    expect(rewrite(res)).toBeNull();
    await proxy(request("/es/oto%C3%B1o"));
    expect(gate).toHaveBeenLastCalledWith("es", ["otoño"]);
    await proxy(request("/es/%E0%A4%A"));
    expect(gate).toHaveBeenLastCalledWith("es", ["%E0%A4%A"]);
  });

  it("F-021 D-2: a category page is checked as its category; an invalid page is a 404", async () => {
    expect(rewrite(await proxy(request("/es/rostro/cremas/pagina/2")))).toBeNull();
    expect(gate).toHaveBeenLastCalledWith("es", ["rostro", "cremas"]);
    gate.mockClear();
    const res = await proxy(request("/es/rostro/cremas/pagina/1"));
    expect(new URL(rewrite(res) ?? "").pathname).toBe("/es/404");
    expect(gate).not.toHaveBeenCalled();
  });

  it("fixed pages and the home page never ask for categories", async () => {
    products.mockResolvedValue({ kind: "show" });
    for (const path of [
      "/es",
      "/es/productos/crema",
      "/es/productos/pagina/2",
      "/de/warenkorb",
      "/en/404",
    ]) {
      await proxy(request(path));
    }
    expect(gate).not.toHaveBeenCalled();
  });
});

describe("proxy: product pages (F-022 D-4)", () => {
  beforeEach(() => {
    products.mockReset();
    products.mockImplementation((_locale, slug) =>
      Promise.resolve(
        slug === "crema"
          ? { kind: "show" }
          : slug === "vieja"
            ? { kind: "moved", category: ["rostro", "otoño"] }
            : slug === "sola"
              ? { kind: "moved", category: null }
              : { kind: "missing" },
      ),
    );
  });

  const rewrite = (res: Response) => res.headers.get("x-middleware-rewrite");

  it("a published product goes through, with its slug decoded", async () => {
    // next-intl rewrites the translated path to the route's own.
    expect(new URL(rewrite(await proxy(request("/es/productos/crema"))) ?? "").pathname).toBe(
      "/es/products/crema",
    );
    expect(products).toHaveBeenLastCalledWith("es", "crema");
    await proxy(request("/de/produkte/cr%C3%A8me"));
    expect(products).toHaveBeenLastCalledWith("de", "crème");
  });

  it("an unknown or hidden product is rewritten to the 404 page", async () => {
    const res = await proxy(request("/en/products/hidden"));
    expect(new URL(rewrite(res) ?? "").pathname).toBe("/en/404");
  });

  it("an archived product moves (301) to its main category, or to all products", async () => {
    const moved = await proxy(request("/es/productos/vieja"));
    expect(moved.status).toBe(301);
    expect(redirectTarget(moved)).toBe("/es/rostro/oto%C3%B1o");
    const alone = await proxy(request("/de/produkte/sola"));
    expect(alone.status).toBe(301);
    expect(redirectTarget(alone)).toBe("/de/produkte");
  });

  it("listing pages and other paths never ask for products", async () => {
    for (const path of [
      "/es/productos",
      "/es/productos/pagina",
      "/es/productos/pagina/2",
      "/es/rostro",
    ]) {
      await proxy(request(path));
    }
    expect(products).not.toHaveBeenCalled();
  });
});

describe("proxy: old slugs (F-025 CA-8)", () => {
  const rewrite = (res: Response) => res.headers.get("x-middleware-rewrite");
  const target = (res: Response) => {
    const location = res.headers.get("location");
    return location
      ? decodeURIComponent(new URL(location).pathname) + new URL(location).search
      : null;
  };

  beforeEach(() => {
    gate.mockReset();
    gate.mockResolvedValue(false);
    movedCategory.mockReset();
    movedCategory.mockImplementation((_locale, segments) =>
      Promise.resolve(segments[0] === "cara" ? ["rostro", ...segments.slice(1)] : null),
    );
    products.mockReset();
    products.mockResolvedValue({ kind: "missing" });
    collections.mockReset();
    collections.mockImplementation((_locale, slug) => Promise.resolve(slug === "verano"));
    current.mockReset();
    current.mockImplementation((kind, _locale, slug) =>
      Promise.resolve(
        kind === "product" && slug === "crema-vieja"
          ? "crema"
          : kind === "collection" && slug === "estio"
            ? "verano"
            : null,
      ),
    );
  });

  it("a category path with an old slug moves in one hop, keeping its page", async () => {
    const moved = await proxy(request("/es/cara/cremas"));
    expect(moved.status).toBe(301);
    expect(target(moved)).toBe("/es/rostro/cremas");
    expect(target(await proxy(request("/es/cara/pagina/3")))).toBe("/es/rostro/pagina/3");
    expect(movedCategory).toHaveBeenLastCalledWith("es", ["cara"]);
    const unknown = await proxy(request("/es/nada"));
    expect(new URL(rewrite(unknown) ?? "").pathname).toBe("/es/404");
  });

  it("a product's old slug moves to its current URL, keeping the chosen variant", async () => {
    const moved = await proxy(request("/es/productos/crema-vieja?v=A-50"));
    expect(moved.status).toBe(301);
    expect(target(moved)).toBe("/es/productos/crema?v=A-50");
    expect(current).toHaveBeenLastCalledWith("product", "es", "crema-vieja");
    const unknown = await proxy(request("/es/productos/nunca"));
    expect(new URL(rewrite(unknown) ?? "").pathname).toBe("/es/404");
  });

  it("a collection's old slug moves; a slug that never was one is a real 404", async () => {
    const moved = await proxy(request("/es/colecciones/estio/pagina/2"));
    expect(moved.status).toBe(301);
    expect(target(moved)).toBe("/es/colecciones/verano/pagina/2");
    expect(rewrite(await proxy(request("/de/kollektionen/verano")))).not.toContain("/404");
    const unknown = await proxy(request("/en/collections/nunca"));
    expect(new URL(rewrite(unknown) ?? "").pathname).toBe("/en/404");
    expect(current).not.toHaveBeenCalledWith("collection", "de", "verano");
  });
});

describe("F-061 CA-3: the link of an overdue reservation", () => {
  const exists = vi.mocked(reservationLinkExists);
  const token = "t".repeat(43);
  const rewritten = (res: Response) => res.headers.get("x-middleware-rewrite");

  it("lets a known secret through, in its own language's address", async () => {
    exists.mockResolvedValueOnce(true);
    expect(rewritten(await proxy(request(`/de/reservierung/${token}`))) ?? "").not.toMatch(/404$/);
    expect(exists).toHaveBeenCalledWith(token);
  });

  it("answers 404 to an unknown, malformed or longer one", async () => {
    exists.mockResolvedValueOnce(false);
    expect(rewritten(await proxy(request(`/es/reserva/${token}`)))).toMatch(/\/es\/404$/);
    exists.mockClear();
    for (const path of ["/es/reserva/x", `/es/reserva/${token}/more`, "/en/reservation"]) {
      expect(rewritten(await proxy(request(path)))).toMatch(/404$/);
    }
    expect(exists).not.toHaveBeenCalled();
  });
});
