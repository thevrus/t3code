import { describe, expect, it } from "vite-plus/test";
import {
  compareTimestamps,
  formatUpcomingDay,
  msUntilRelativeTimeChange,
  relativeTime,
} from "./time";

const at = "2026-10-19T12:00:00.000Z";
const timestamp = Date.parse(at);

describe("timestamp order", () => {
  it("orders host timestamps by instant across offsets and fractional seconds, missing ones first", () => {
    const dates = [
      "2026-07-05T00:30:00.5Z",
      "2026-07-05T01:00:00+02:00",
      "",
      "2026-07-05T00:30:00Z",
    ];

    expect(dates.toSorted(compareTimestamps)).toEqual([
      "",
      "2026-07-05T01:00:00+02:00",
      "2026-07-05T00:30:00Z",
      "2026-07-05T00:30:00.5Z",
    ]);
  });
});

describe("relative time", () => {
  it.each([
    [59_999, "<1m", "1m"],
    [3_599_999, "59m", "1h"],
    [86_399_999, "23h", "1d"],
  ] as const)("updates at the next boundary after %i ms", (elapsed, before, after) => {
    const nowMs = timestamp + elapsed;
    expect(relativeTime(at, nowMs)).toBe(before);
    expect(msUntilRelativeTimeChange(at, nowMs)).toBe(1);
    expect(relativeTime(at, nowMs + 1)).toBe(after);
  });
});

describe("upcoming day", () => {
  const now = new Date(2026, 11, 9, 21, 0).getTime();

  it("names the weekday within a week, then the date, and leaves a nearer time to a countdown", () => {
    expect(formatUpcomingDay(now + 86_400_000 - 1, now, "en-US")).toBeNull();
    expect(formatUpcomingDay(new Date(2026, 11, 12, 9, 0).getTime(), now, "en-US")).toMatch(
      /^Sat,? 9:00\sAM$/,
    );
    // The same weekday next week would read as today.
    expect(formatUpcomingDay(new Date(2026, 11, 16, 9, 0).getTime(), now, "en-US")).toBe("Dec 16");
  });
});
