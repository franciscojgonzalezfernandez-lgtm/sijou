import { getPayload, type Payload, type PayloadRequest } from "payload";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import config from "@/payload.config";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidateTag: vi.fn(), cacheTag: vi.fn(), cacheLife: vi.fn() }));

/**
 * F-070 CA-4: every admin action refuses a visitor without a panel session. Shop customers sign
 * in with Better Auth (F-007), which never gives a Payload user, so to the panel they are this
 * visitor (the E2E checks `/api/users/me` with a customer's cookie). The lists come from the
 * config: a new collection, global or endpoint is checked without touching this file.
 */
let payload: Payload;

/** What a visitor may read: the shop's own content, filtered by its access rules. */
const PUBLIC_READ = new Set([
  "products",
  "variants",
  "categories",
  "product-collections",
  "promotions",
  "media",
  "pages",
  "ingredients",
  "posts",
  "post-topics",
]);

/** Payload's own routes: their access rules are the ones the two tests above go through. */
const BUILT_IN = new Set([
  "/",
  "/:id",
  "/count",
  "/access",
  "/access/:id?",
  "/versions",
  "/versions/:id",
  "/:id/duplicate",
  "/init",
  "/login",
  "/logout",
  "/me",
  "/refresh-token",
  "/first-register",
  "/forgot-password",
  "/reset-password",
  "/unlock",
  "/verify/:token",
  "/verify/:id",
  "/file/:filename",
  "/paste-url/:id?",
]);

const isRefusal = (error: unknown) =>
  error instanceof Error && ["Forbidden", "UnauthorizedError"].includes(error.name);

async function refused(run: () => Promise<unknown>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (error) {
    if (isRefusal(error)) return true;
    throw error;
  }
}

beforeAll(async () => {
  payload = await getPayload({ config });
});

afterAll(async () => {
  await payload.destroy();
});

describe("admin access (F-070 CA-4)", () => {
  it("refuses to create, change or delete anything in any collection", async () => {
    const failures: string[] = [];
    for (const { slug } of payload.config.collections) {
      const collection = slug as never;
      const where = { id: { equals: -1 } };
      const checks = {
        create: () => payload.create({ collection, data: {} as never, overrideAccess: false }),
        update: () =>
          payload.update({ collection, where, data: {} as never, overrideAccess: false }),
        delete: () => payload.delete({ collection, where, overrideAccess: false }),
      };
      for (const [action, run] of Object.entries(checks)) {
        if (!(await refused(run))) failures.push(`${slug}: ${action}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("refuses to read the private collections and every global", async () => {
    const failures: string[] = [];
    for (const { slug } of payload.config.collections) {
      if (PUBLIC_READ.has(slug) || slug.startsWith("payload-")) continue;
      const read = () =>
        payload.find({ collection: slug as never, limit: 1, overrideAccess: false });
      if (!(await refused(read))) failures.push(`${slug}: read`);
    }
    for (const { slug } of payload.config.globals) {
      const read = () => payload.findGlobal({ slug: slug as never, overrideAccess: false });
      const update = () =>
        payload.updateGlobal({ slug: slug as never, data: {}, overrideAccess: false });
      if (!(await refused(read))) failures.push(`${slug}: read`);
      if (!(await refused(update))) failures.push(`${slug}: update`);
    }
    expect(failures).toEqual([]);
  });

  it("answers 401 or 403 from every custom endpoint of the panel", async () => {
    const failures: string[] = [];
    const endpoints = [
      ...payload.config.collections.flatMap(({ slug, endpoints }) =>
        (endpoints || []).map((endpoint) => ({ owner: slug, endpoint })),
      ),
      ...payload.config.globals.flatMap(({ slug, endpoints }) =>
        (endpoints || []).map((endpoint) => ({ owner: `globals/${slug}`, endpoint })),
      ),
    ].filter(
      ({ owner, endpoint }) => !owner.startsWith("payload-") && !BUILT_IN.has(endpoint.path),
    );
    expect(endpoints.length).toBeGreaterThan(10);
    for (const { owner, endpoint } of endpoints) {
      const params: Record<string, string> = {};
      for (const match of endpoint.path.matchAll(/:(\w+)/g)) params[match[1] ?? ""] = "1";
      const req = {
        payload,
        user: null,
        routeParams: params,
        headers: new Headers(),
        searchParams: new URLSearchParams(),
        url: `http://localhost/api/${owner}${endpoint.path}`,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve("{}"),
        i18n: { t: (key: string) => key },
        t: (key: string) => key,
        context: {},
      } as unknown as PayloadRequest;
      let status = 0;
      try {
        const response = await endpoint.handler(req);
        status = response.status;
      } catch (error) {
        status = isRefusal(error) ? 403 : 500;
      }
      if (status !== 401 && status !== 403) {
        failures.push(`${endpoint.method.toUpperCase()} ${owner}${endpoint.path}: ${status}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
