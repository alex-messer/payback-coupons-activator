import { test, expect } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runActivation, type ActivationCouponPage } from "../services/activation.service";
import { readRunState } from "../services/run-state.service";

const BATCH = 100;

// Fake CouponPage: `available` coupons exist at the start.
function fakeCouponPage({
  available,
  failAfterActivation = false,
}: {
  available: number;
  failAfterActivation?: boolean;
}) {
  const page = {
    activatedCount: 0,
    navigations: 0,
    limitsSeen: [] as Array<number | undefined>,
    navigate: async () => {
      page.navigations++;
    },
    activateAllCoupons: async (limit?: number) => {
      page.limitsSeen.push(limit);
      page.activatedCount += Math.min(limit ?? Number.POSITIVE_INFINITY, available - page.activatedCount);
      if (failAfterActivation) throw new Error("reload after activation exploded");
      return page.activatedCount;
    },
  } satisfies ActivationCouponPage & Record<string, unknown>;
  return page;
}

let dir: string;
let stateFile: string;

test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "activation-test-"));
  stateFile = join(dir, "state.json");
});

test.afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("without a batch limit all coupons are activated in one process", async () => {
  const couponPage = fakeCouponPage({ available: 250 });

  await runActivation({ login: async () => {}, couponPage, batchLimit: Number.POSITIVE_INFINITY, stateFile });

  expect(await readRunState(stateFile)).toEqual({ status: "done", total: 250 });
});

test("a full batch returns with restart status and the batch limit passed through", async () => {
  const couponPage = fakeCouponPage({ available: 250 });
  let loggedIn = false;

  const activated = await runActivation({
    login: async () => void (loggedIn = true),
    couponPage,
    batchLimit: BATCH,
    stateFile,
  });

  expect(activated).toBe(BATCH);
  expect(loggedIn).toBe(true);
  expect(couponPage.navigations).toBe(1);
  expect(couponPage.limitsSeen).toEqual([BATCH]);
  expect(await readRunState(stateFile)).toEqual({ status: "batch_limit", total: BATCH });
});

test("a partial batch that empties the list reports completion and does not restart", async () => {
  const activated = await runActivation({
    login: async () => {},
    couponPage: fakeCouponPage({ available: 40 }),
    batchLimit: BATCH,
    stateFile,
  });

  expect(activated).toBe(40);
  expect(await readRunState(stateFile)).toEqual({ status: "done", total: 40 });
});

// The page cannot prove that nothing is left after a full batch, so a fresh process must check.
test("exactly one full batch restarts so a fresh process confirms nothing is left", async () => {
  await runActivation({
    login: async () => {},
    couponPage: fakeCouponPage({ available: 100 }),
    batchLimit: BATCH,
    stateFile,
  });

  expect(await readRunState(stateFile)).toEqual({ status: "batch_limit", total: 100 });
});

test("the running total accumulates across restarts via the state file", async () => {
  await runActivation({
    login: async () => {},
    couponPage: fakeCouponPage({ available: 40 }),
    batchLimit: BATCH,
    stateFile,
  });
  // Pretend an earlier process already reported 35 — the same state file is shared across processes.
  const { writeRunState } = await import("../services/run-state.service");
  await writeRunState({ status: "batch_limit", total: 35 }, stateFile);

  await runActivation({
    login: async () => {},
    couponPage: fakeCouponPage({ available: 40 }),
    batchLimit: BATCH,
    stateFile,
  });

  expect(await readRunState(stateFile)).toEqual({ status: "done", total: 75 });
});

test("nothing available records done with total 0", async () => {
  const activated = await runActivation({
    login: async () => {},
    couponPage: fakeCouponPage({ available: 0 }),
    batchLimit: BATCH,
    stateFile,
  });

  expect(activated).toBe(0);
  expect(await readRunState(stateFile)).toEqual({ status: "done", total: 0 });
});

test("a login failure is rethrown and leaves no state behind", async () => {
  await expect(
    runActivation({
      login: async () => {
        throw new Error("Timeout waiting for password step");
      },
      couponPage: fakeCouponPage({ available: 10 }),
      batchLimit: BATCH,
      stateFile,
    }),
  ).rejects.toThrow("Timeout waiting for password step");
  expect(await readRunState(stateFile)).toBeUndefined();
});

test("an error after activation is rethrown", async () => {
  await expect(
    runActivation({
      login: async () => {},
      couponPage: fakeCouponPage({ available: 30, failAfterActivation: true }),
      batchLimit: BATCH,
      stateFile,
    }),
  ).rejects.toThrow("reload after activation exploded");
  expect(await readRunState(stateFile)).toBeUndefined();
});
