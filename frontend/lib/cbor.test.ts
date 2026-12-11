import { describe, expect, it } from "vitest";
import { decodePlutusData } from "./cbor";
import { cBytes, cConstr, cInt, cList } from "./chainFixtures";

describe("decodePlutusData", () => {
  it("reads uint, negint and bytes", () => {
    expect(decodePlutusData("00")).toBe(0n);
    expect(decodePlutusData("1b000001a2671a0e18")).toBe(1797026090520n);
    expect(decodePlutusData("20")).toBe(-1n);
    expect(decodePlutusData("43010203")).toEqual({ bytes: "010203" });
    expect(decodePlutusData("40")).toEqual({ bytes: "" });
  });
  it("reads definite and indefinite arrays and constructors the same way", () => {
    const f = [cInt(1), cBytes("aa")];
    expect(decodePlutusData(cConstr(0, f, true))).toEqual(decodePlutusData(cConstr(0, f, false)));
    expect(decodePlutusData(cConstr(1, [], true))).toEqual({ constr: 1, fields: [] });
    expect(decodePlutusData(cList([cInt(1), cInt(2)], true))).toEqual([1n, 2n]);
  });
  it("reads chunked (indefinite) byte strings", () => {
    expect(decodePlutusData("5f42aabb41ccff")).toEqual({ bytes: "aabbcc" });
  });
  it("reads bignums and the general constructor tag", () => {
    expect(decodePlutusData("c249010000000000000000")).toBe(1n << 64n);
    expect(decodePlutusData("d8668218029f01ff")).toEqual({ constr: 2, fields: [1n] });
  });
  it("rejects garbage instead of guessing", () => {
    expect(() => decodePlutusData("")).toThrow();
    expect(() => decodePlutusData("zz")).toThrow();
    expect(() => decodePlutusData("0000")).toThrow(/trailing/);
    expect(() => decodePlutusData("5820aa")).toThrow(/end/);
    expect(() => decodePlutusData("a0")).toThrow(/unsupported/); // map
    expect(() => decodePlutusData("6161")).toThrow(/unsupported/); // text
    expect(() => decodePlutusData("d90bb8" + "80")).toThrow(/unsupported/); // unknown tag
    expect(() => decodePlutusData("9f".repeat(40) + "ff".repeat(40))).toThrow(/deep/);
  });
});
