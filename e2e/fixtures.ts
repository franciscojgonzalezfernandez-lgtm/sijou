import AxeBuilder from "@axe-core/playwright";
import {
  test as base,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

export { expect };

/**
 * Against protected Vercel previews the browser must not send the bypass headers everywhere:
 * cross-origin requests (direct uploads to Vercel Blob, F-011 CA-7) fail CORS on them, and the
 * secret would leave our deployment. The browser gets the bypass cookie instead, which only goes
 * to our origin, and our own pages get the header that hides the Vercel toolbar.
 */
/**
 * Our own pages ask Vercel not to inject its toolbar.
 */
async function hideVercelToolbar(context: BrowserContext, origin: string): Promise<void> {
  await context.route(
    (url) => url.origin === origin,
    (route) =>
      route.request().resourceType() === "document"
        ? route.continue({
            headers: { ...route.request().headers(), "x-vercel-skip-toolbar": "1" },
          })
        : route.continue(),
  );
}

export const test = base.extend({
  context: async ({ context, baseURL }, provide) => {
    const secret = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    if (secret && baseURL) {
      const origin = new URL(baseURL).origin;
      await context.setExtraHTTPHeaders({});
      await context.request.get("/", {
        headers: { "x-vercel-protection-bypass": secret, "x-vercel-set-bypass-cookie": "true" },
        maxRedirects: 0,
      });
      await hideVercelToolbar(context, origin);
    }
    await provide(context);
  },
});

/** WCAG 2.2 AA (constitution II). */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/**
 * Navigates to `url` and fails the test on any axe violation (F-001 CA-4).
 * All E2E navigation must go through this helper; ESLint forbids page.goto elsewhere.
 */
export async function visit(
  page: Page,
  url: string,
  options: {
    /**
     * Element that proves the page has settled (client redirects, hydration) before auditing.
     * For an admin form, ask for an enabled field (`disabled: false`): Payload first renders the
     * form greyed out while it initialises, and axe would audit that state.
     */
    ready?: (page: Page) => Locator;
    /**
     * Elements axe skips. Only for sandboxed frames without scripts (F-006 email preview), where
     * axe cannot run; their content must be audited another way.
     */
    exclude?: string[];
  } = {},
): Promise<void> {
  const response = await page.goto(url);
  // 304: WebKit revalidates a page it has already seen; the cached copy is what it shows.
  const status = response?.status() ?? 0;
  expect(status >= 200 && status < 400, `GET ${url} returned ${status}`).toBe(true);
  await page.waitForLoadState("load");
  if (options.ready) await options.ready(page).waitFor();
  await expectAccessible(page, options.exclude);
}

/** Fails on any axe violation in the page as it is now (an open menu, an error page…). */
export async function expectAccessible(page: Page, exclude: string[] = []): Promise<void> {
  // Audit the settled page: mid-fade elements report false colour-contrast failures.
  // Infinite animations (skeleton pulse, spinners) never finish, so they are not awaited; nor are
  // scroll-driven ones (F-027 card reveal), which finish only when scrolled; nor paused ones (the
  // banner's time line while the pointer rests on it), which finish only when resumed.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.timeline instanceof DocumentTimeline &&
            animation.playState !== "paused" &&
            animation.effect?.getTiming().iterations !== Infinity,
        )
        .map((animation) => animation.finished.catch(() => null)),
    ),
  );
  // React swaps the <title> after a server action; for a moment the page has none. A page that
  // really has no title still fails here.
  await expect(page).toHaveTitle(/\S/);
  const builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  for (const selector of exclude) builder.exclude(selector);
  // A Server Action that sets a cookie refreshes the page, and React takes the <title> out for a
  // moment (F-030). Audit with it in place, and once more if it went away during the audit. A page
  // that really has no title fails here.
  const audit = async () => {
    await expect(page, "the page has a title").toHaveTitle(/\S/);
    return (await builder.analyze()).violations;
  };
  let violations = await audit();
  if (violations.some((v) => v.id === "document-title")) violations = await audit();
  expect(
    violations.map(
      (v) =>
        `${v.id}: ${v.help} (${v.nodes.length} nodes: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")})`,
    ),
    "axe violations",
  ).toEqual([]);
}
