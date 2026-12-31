import { readFile, stat } from "node:fs/promises";
import { saveFailureScreenshot } from "../fixtures/failure-screenshot";
import { expect, test } from "./fixtures/chrome.fixture";

test("saves the failure screenshot readable only for its owner", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("new-folder", "failure.png");
  await page.setContent("<h1>Mein Konto</h1>");

  await saveFailureScreenshot(page, path);

  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await readFile(path)).subarray(1, 4).toString()).toBe("PNG");
});
