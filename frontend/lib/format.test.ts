import { describe, expect, it } from "vitest";
import { formatLocalDateTime } from "./format";

// 2026-12-11T21:54:50.520Z
const T = Date.UTC(2026, 11, 11, 21, 54, 50, 520);

describe("formatLocalDateTime", () => {
  it("shows date, time to the minute and the zone (Buenos Aires = UTC-3)", () => {
    expect(formatLocalDateTime(T, "America/Argentina/Buenos_Aires")).toBe("11 Dec 2026 18:54 GMT-3");
  });
  it("UTC is named UTC", () => {
    expect(formatLocalDateTime(T, "UTC")).toBe("11 Dec 2026 21:54 UTC");
  });
  it("uses a 24-hour clock at midnight and crosses the day with the zone", () => {
    expect(formatLocalDateTime(Date.UTC(2026, 11, 12, 3, 5), "America/Argentina/Buenos_Aires")).toBe("12 Dec 2026 00:05 GMT-3");
    expect(formatLocalDateTime(Date.UTC(2026, 11, 12, 1, 0), "America/Argentina/Buenos_Aires")).toBe("11 Dec 2026 22:00 GMT-3");
  });
  it("two instants a minute apart stay distinguishable (the demo calendar lasts minutes)", () => {
    expect(formatLocalDateTime(T, "UTC")).not.toBe(formatLocalDateTime(T + 60_000, "UTC"));
  });
  it("without an explicit zone it still returns date, time and a zone name", () => {
    expect(formatLocalDateTime(T)).toMatch(/^\d{1,2} [A-Z][a-z]{2} 2026 \d{2}:\d{2} \S+/);
  });
});
