import { describe, expect, it } from "vite-plus/test";

import {
  formatDayAwareTimestamp,
  formatUpcomingDay,
  formatUpcomingTimestamp,
} from "./timestampFormat";

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";

  it("picks relative days from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", "12-hour", now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", "12-hour", now, zone)).toMatch(
      /^yesterday at /,
    );
  });
});

describe("upcoming days", () => {
  const now = new Date(2026, 11, 9, 21, 0).getTime();

  it("names the weekday within a week and the date from the same weekday on", () => {
    const tuesday = new Date(2026, 11, 15, 1, 0).getTime();
    expect(formatUpcomingDay(tuesday, "12-hour", now, "en-US")).toMatch(/^Tue,? 1:00\sAM$/);
    expect(formatUpcomingDay(tuesday, "24-hour", now, "en-US")).toMatch(/^Tue,? 01:00$/);
    expect(formatUpcomingDay(now + 23 * 3_600_000, "12-hour", now, "en-US")).toBeNull();
    const nextWednesday = new Date(2026, 11, 16, 1, 0).getTime();
    expect(formatUpcomingDay(nextWednesday, "12-hour", now, "en-US")).toBe("Dec 16");
  });
});
