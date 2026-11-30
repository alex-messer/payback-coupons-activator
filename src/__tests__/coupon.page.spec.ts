import { test, expect, mockHosts } from "./fixtures/chrome.fixture";
import { CouponPage } from "../pages/coupon.page";

const BASE = "https://www.payback.de";

// Simulates PayBack's coupon page: the server remembers activations, the page renders what is still open,
// clicking POSTs an activation, and the button flips to "-activated" only after the server confirmed it.
// extraHtml adds markup outside the coupon list, e.g. an ad pixel.
// pageSize renders only the first N open coupons per page load, like PayBack after many clicks.
function couponSite({
  ids,
  stuck = [],
  extraHtml = "",
  pageSize = Number.POSITIVE_INFINITY,
}: {
  ids: string[];
  stuck?: string[];
  extraHtml?: string;
  pageSize?: number;
}) {
  const activated = new Set<string>();
  let couponPageLoads = 0;

  const renderCoupons = () => {
    const open = ids.filter(id => !activated.has(id)).slice(0, pageSize);
    const buttons = open
      .map(id => `<button data-testid="coupon-button-${id}-not_activated" onclick="activate(this)">Aktivieren</button>`)
      .join("\n");
    // PayBack always shows the "not activated" headline with a count, even when it is 0.
    const headline = `<h1 data-testid="not-activated-coupons-headline">Nicht aktiviert (${open.length})</h1>`;
    return `<!doctype html><html><body><div data-testid="coupons-list-stack">${headline}${buttons}</div>${extraHtml}
<script>
async function activate(button) {
  const id = button.dataset.testid.replace(/^coupon-button-/, "").replace(/-not_activated$/, "");
  const response = await fetch("/api/activate/" + id);
  if (!response.ok) return;
  button.dataset.testid = "coupon-button-" + id + "-activated";
}
</script></body></html>`;
  };

  return {
    activated,
    get couponPageLoads() {
      return couponPageLoads;
    },
    handler: (url: URL, method: string) => {
      if (url.origin !== BASE) return undefined;
      if (url.pathname === "/coupons") {
        couponPageLoads++;
        return { body: renderCoupons() };
      }
      const match = url.pathname.match(/^\/api\/activate\/(.+)$/);
      if (match && method === "GET") {
        const id = match[1];
        if (stuck.includes(id)) return { status: 500, contentType: "text/plain", body: "stuck" };
        activated.add(id);
        return { contentType: "text/plain", body: "ok" };
      }
      return undefined;
    },
  };
}

// Long enough for the first mocked fetch after page load; still far below the production 10 s.
const FAST = { clickTimeoutMs: 1_500, reloadEvery: 50 };

test("activates every open coupon and reports the total", async ({ page }) => {
  const site = couponSite({ ids: ["a", "b", "c"] });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  const activated = await coupons.activateAllCoupons();

  expect(activated).toBe(3);
  expect([...site.activated].sort()).toEqual(["a", "b", "c"]);
  expect(coupons.activatedCount).toBe(3);
  expect(await coupons.countAvailableCoupons()).toBe(0);
});

test("countAvailableCoupons counts only not-activated buttons", async ({ page }) => {
  await mockHosts(page, couponSite({ ids: ["a", "b", "c", "d"] }).handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  expect(await coupons.countAvailableCoupons()).toBe(4);
});

test("does not stop while a reload still shows open coupons", async ({ page }) => {
  const site = couponSite({ ids: ["a", "b", "c", "d", "e"], pageSize: 2 });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  expect(await coupons.activateAllCoupons()).toBe(5);
  expect(site.activated.size).toBe(5);
  // initial navigate + reload after a, b + after c, d + after e (empty: done)
  expect(site.couponPageLoads).toBe(4);
});

test("stops after the given limit and leaves the rest open", async ({ page }) => {
  const site = couponSite({ ids: ["a", "b", "c", "d", "e"] });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  const activated = await coupons.activateAllCoupons(3);

  expect(activated).toBe(3);
  expect(site.activated.size).toBe(3);
  expect(await coupons.countAvailableCoupons()).toBe(2);
});

test("a second call continues the running total and respects its own limit", async ({ page }) => {
  await mockHosts(page, couponSite({ ids: ["a", "b", "c", "d", "e"] }).handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  await coupons.activateAllCoupons(2);
  const total = await coupons.activateAllCoupons(2);

  expect(total).toBe(4);
  expect(coupons.activatedCount).toBe(4);
});

test("a stuck coupon is skipped after the click timeout and does not block the rest", async ({ page }) => {
  const site = couponSite({ ids: ["stuck", "ok1", "ok2"], stuck: ["stuck"] });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  const activated = await coupons.activateAllCoupons();

  expect(activated).toBe(2);
  expect([...site.activated].sort()).toEqual(["ok1", "ok2"]);
  expect(await coupons.countAvailableCoupons()).toBe(1);
});

test("reloads the coupon page after every reloadEvery activations", async ({ page }) => {
  const site = couponSite({ ids: ["a", "b", "c", "d", "e"] });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, { ...FAST, reloadEvery: 2 });
  await coupons.navigate();

  await coupons.activateAllCoupons();

  // initial navigate + one reload after 2 activations + one after 4 + the final check after 5
  expect(site.couponPageLoads).toBe(4);
  expect(site.activated.size).toBe(5);
});

test("does nothing and reports 0 when no coupons are open", async ({ page }) => {
  const site = couponSite({ ids: [] });
  await mockHosts(page, site.handler);
  const coupons = new CouponPage(page, FAST);
  await coupons.navigate();

  expect(await coupons.activateAllCoupons()).toBe(0);
  expect(site.couponPageLoads).toBe(1);
});

// Ad iframes and tracking pixels hold back the load event; the coupon list does not need it.
test("navigate does not wait for a load event that a hanging ad request holds back", async ({ page }) => {
  const site = couponSite({ ids: ["a"], extraHtml: '<img src="https://ads.example/pixel.gif" alt="">' });
  await mockHosts(page, site.handler);
  await page.route("https://ads.example/**", () => {}); // never answered, like a stuck ad server
  const coupons = new CouponPage(page, { ...FAST, loadTimeoutMs: 500 });

  await coupons.navigate();

  expect(await coupons.activateAllCoupons()).toBe(1);
});

test("navigate fails when the page has no coupon list", async ({ page }) => {
  await mockHosts(page, url => (url.pathname === "/coupons" ? { body: "<h1>Bitte einloggen</h1>" } : undefined));
  const coupons = new CouponPage(page, { ...FAST, loadTimeoutMs: 500 });

  await expect(coupons.navigate()).rejects.toThrow(/coupons-list-stack/);
});
