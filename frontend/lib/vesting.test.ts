import { describe, expect, it } from "vitest";
import { availableToWithdraw, vestedQuantity } from "./vesting";

const S = 1_000, E = 2_000;

describe("vestedQuantity", () => {
  it("is 0 at or before start", () => {
    expect(vestedQuantity(1000n, S, E, 0)).toBe(0n);
    expect(vestedQuantity(1000n, S, E, S)).toBe(0n);
  });
  it("is the total at or after end", () => {
    expect(vestedQuantity(1000n, S, E, E)).toBe(1000n);
    expect(vestedQuantity(1000n, S, E, E + 99999)).toBe(1000n);
  });
  it("is linear in between", () => {
    expect(vestedQuantity(1000n, S, E, 1500)).toBe(500n);
    expect(vestedQuantity(1000n, S, E, 1250)).toBe(250n);
  });
  it("floors", () => {
    expect(vestedQuantity(10n, S, E, 1099)).toBe(0n);
    expect(vestedQuantity(10n, S, E, 1100)).toBe(1n);
    expect(vestedQuantity(10n, S, E, 1999)).toBe(9n);
  });
  it("is non-decreasing", () => {
    let prev = 0n;
    for (let t = 900; t <= 2100; t += 7) {
      const v = vestedQuantity(777n, S, E, t);
      expect(v >= prev).toBe(true);
      prev = v;
    }
  });
  it("handles amounts beyond 2^53", () => {
    const total = 10n ** 20n;
    expect(vestedQuantity(total, S, E, 1500)).toBe(total / 2n);
  });
  it("rejects an invalid calendar", () => {
    expect(() => vestedQuantity(1n, E, S, 1500)).toThrow(RangeError);
  });
});

describe("availableToWithdraw", () => {
  it("subtracts withdrawn and never goes negative", () => {
    expect(availableToWithdraw(1000n, 100n, S, E, 1500)).toBe(400n);
    expect(availableToWithdraw(1000n, 600n, S, E, 1500)).toBe(0n);
  });
});
