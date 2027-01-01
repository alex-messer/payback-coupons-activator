import { test } from "./fixtures/browser.fixture";
import { LoginPage } from "./pages/login.page";
import { CouponPage } from "./pages/coupon.page";
import { TelegramService } from "./services/telegram.service";
import { runActivation } from "./services/activation.service";

// Activations per process. After this many the browser is closed and the launcher restarts the process.
const BATCH_LIMIT = 100;
// Up to 15 min for the login by hand, the rest for all coupons in one go.
const MANUAL_TIMEOUT_MS = 45 * 60 * 1_000;

test("activate PayBack coupons", async ({ page }) => {
  const manualLogin = process.env.MANUAL_LOGIN === "1";
  if (manualLogin) test.setTimeout(MANUAL_TIMEOUT_MS);

  const userEmailOrId = process.env.userEmailOrId as string;
  const userPassword = process.env.userPassword as string;
  const telegram = new TelegramService();
  const couponPage = new CouponPage(page);
  const requestManualTurnstile = () =>
    telegram.send(
      "*PAYBACK Coupons*\nCloudflare Turnstile — bitte Checkbox im Browser manuell lösen (Fenster öffnen).",
    );
  // The cron wrapper sets UNATTENDED: its browser runs on an invisible Xvfb display, and the wrapper retries by itself.
  const loginPage = new LoginPage(page, process.env.UNATTENDED ? undefined : requestManualTurnstile);

  await runActivation({
    login: async () => {
      if (manualLogin) return loginPage.waitForManualLogin();
      await loginPage.navigate();
      await loginPage.dismissCookieConsent();
      await loginPage.login(userEmailOrId, userPassword);
    },
    couponPage,
    // PayBack forgets the login when the browser closes, so a restart between batches would ask for it again.
    batchLimit: manualLogin ? Number.POSITIVE_INFINITY : BATCH_LIMIT,
  });
});
