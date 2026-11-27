import { readRunState, writeRunState, RUN_STATE_FILE } from "./run-state.service";

// Only the parts of CouponPage that the activation flow uses, so tests can pass fakes.
export type ActivationCouponPage = {
  navigate(): Promise<void>;
  activateAllCoupons(limit?: number): Promise<number>;
  hasNoCouponsLeft(): Promise<boolean>;
};

export type ActivationDeps = {
  login: () => Promise<void>;
  couponPage: ActivationCouponPage;
  batchLimit: number;
  stateFile?: string;
};

// Runs one batch: login, activate up to batchLimit coupons and persist the running total.
// Returns the number of coupons activated in this batch. Notifications are the cron wrapper's job.
export async function runActivation({
  login,
  couponPage,
  batchLimit,
  stateFile = RUN_STATE_FILE,
}: ActivationDeps): Promise<number> {
  await login();
  await couponPage.navigate();

  const activated = await couponPage.activateAllCoupons(batchLimit);
  const allDone = await couponPage.hasNoCouponsLeft();

  // A full batch ends this run: the caller closes the browser and the launcher starts a fresh process.
  const restart = activated >= batchLimit && !allDone;
  const total = ((await readRunState(stateFile))?.total ?? 0) + activated;
  await writeRunState({ status: restart ? "batch_limit" : "done", total }, stateFile);

  return activated;
}
