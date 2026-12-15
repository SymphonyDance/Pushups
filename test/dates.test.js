import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptToday, parseDay, parseSets, streakEnding } from "../lib/dates.js";

describe("dates", () => {
  it("keeps a streak when today is not logged yet", () => {
    assert.equal(streakEnding(["2026-12-13", "2026-12-14"], "2026-12-15"), 2);
    assert.equal(streakEnding(["2026-12-15"], "2026-12-15"), 1);
    assert.equal(streakEnding(["2026-12-10", "2026-12-14"], "2026-12-15"), 1);
    assert.equal(streakEnding([], "2026-12-15"), 0);
  });

  it("rejects a future day and a set that is not a whole number of pompes", () => {
    assert.equal(parseDay("2026-12-16", "2026-12-15"), null);
    assert.equal(parseDay("2026-12-15", "2026-12-15"), "2026-12-15");
    assert.deepEqual(parseSets([20, 15]), [20, 15]);
    assert.equal(parseSets([0]), null);
    assert.equal(parseSets(["20"]), null);
    assert.equal(parseSets([]), null);
  });

  it("ignores a viewer clock that is more than a day off", () => {
    const now = new Date("2026-12-15T15:00:00Z");
    assert.equal(acceptToday("2026-01-01", now), "2026-12-15");
    assert.equal(acceptToday("2026-12-14", now), "2026-12-14");
  });
});
