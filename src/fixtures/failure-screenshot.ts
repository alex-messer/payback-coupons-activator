import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

// The page may show account or login data. screenshot({ path }) would create the file readable for all local users,
// so write it here with owner-only access from the start.
export async function saveFailureScreenshot(page: Pick<Page, "screenshot">, path: string): Promise<void> {
  const image = await page.screenshot();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, image, { mode: 0o600 });
}
