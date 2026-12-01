import { test, expect } from "@playwright/test";

test("fails on purpose to exercise the hand-over path", () => {
  expect(1).toBe(2);
});
