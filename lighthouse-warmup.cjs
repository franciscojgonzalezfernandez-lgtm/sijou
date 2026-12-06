// lhci `puppeteerScript`: runs in the browser Lighthouse uses, once per URL before its runs.
//
// 1. On Vercel (deployment protection), it loads the page with the protection bypass and
//    `x-vercel-set-bypass-cookie`, so:
//    - the bypass cookie lands in the browser's cookie jar, and Lighthouse's own fetches
//      (robots.txt) get through without the measured navigation going through the set-cookie
//      redirect;
//    - the edge cache for that URL is warm before the first measured run.
// 2. F-030 D-6: a cart URL with `?lines=2` is measured with two demo products in the cart. They
//    are added the way a customer without JavaScript adds them (the form posts and lands on the
//    cart), so the cookie is the real one. Every other URL is measured with an empty cart.
// Fail-safe: a slow or failing step only logs; Lighthouse still runs and asserts.
const TIMEOUT_MS = 30_000;

// F-008: the demo cream and the demo pack (keep in sync with lighthouserc.cjs DEMO_PATHS).
const DEMO_PRODUCTS = {
  en: ["/en/products/demo-lavender-cream", "/en/products/demo-bath-ritual"],
  de: ["/de/produkte/demo-lavendelcreme", "/de/produkte/demo-badritual"],
  es: ["/es/productos/demo-crema-de-lavanda", "/es/productos/demo-ritual-de-bano"],
};

async function warmUp(browser, url, bypass) {
  const page = await browser.newPage();
  try {
    await page.setExtraHTTPHeaders({
      "x-vercel-protection-bypass": bypass,
      "x-vercel-set-bypass-cookie": "true",
      "x-vercel-skip-toolbar": "1",
    });
    const response = await page.goto(url, { waitUntil: "load", timeout: TIMEOUT_MS });
    const cookies = await browser.cookies();
    const hasBypassCookie = cookies.some((c) => c.name === "_vercel_jwt");
    console.log(`Warm-up ${url}: ${response?.status()}, bypass cookie: ${hasBypassCookie}`);
  } catch (error) {
    console.warn(`Warm-up ${url} failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    await page.close();
  }
}

async function prepareCart(browser, url) {
  const target = new URL(url);
  const page = await browser.newPage();
  try {
    await page.deleteCookie(
      { name: "cart", url: target.origin },
      { name: "cart_count", url: target.origin },
    );
    if (target.searchParams.get("lines") !== "2") return;
    const locale = target.pathname.split("/")[1];
    await page.setJavaScriptEnabled(false);
    for (const path of DEMO_PRODUCTS[locale] ?? []) {
      await page.goto(new URL(path, target.origin).toString(), {
        waitUntil: "load",
        timeout: TIMEOUT_MS,
      });
      await Promise.all([
        page.waitForNavigation({ waitUntil: "load", timeout: TIMEOUT_MS }),
        page.click("form[data-purchase] fieldset:not([disabled]) button[type=submit]"),
      ]);
    }
    const cart = (await browser.cookies()).find((c) => c.name === "cart_count");
    console.log(`Cart for ${url}: ${cart?.value ?? 0} items`);
  } catch (error) {
    console.warn(`Cart for ${url} failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    await page.close();
  }
}

module.exports = async (browser, { url }) => {
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) await warmUp(browser, url, bypass);
  await prepareCart(browser, url);
};
