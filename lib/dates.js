/** Calendar helpers. ISO dates compare in lexicographic order. */

export function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function addDays(iso, n) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}

/** The viewer's local day, if it is within one day of the server clock. */
export function acceptToday(input, now = new Date()) {
  const utc = now.toISOString().slice(0, 10);
  const candidates = new Set([addDays(utc, -1), utc, addDays(utc, 1)]);
  if (isIsoDate(input) && candidates.has(input)) return input;
  return utc;
}

export function parseDay(value, today) {
  if (!isIsoDate(value) || !isIsoDate(today)) return null;
  if (value > today) return null;
  if (value < addDays(today, -400)) return null;
  return value;
}

export function lastDays(today, count) {
  const days = [];
  for (let i = count - 1; i >= 0; i--) days.push(addDays(today, -i));
  return days;
}

/**
 * Consecutive days ending today. A day not yet logged does not break the run:
 * the count starts at yesterday when today is empty.
 */
export function streakEnding(activeDates, today) {
  const set = new Set(activeDates);
  let cursor = today;
  if (!set.has(cursor)) cursor = addDays(cursor, -1);
  let n = 0;
  while (set.has(cursor)) {
    n += 1;
    cursor = addDays(cursor, -1);
    if (n > 4000) break;
  }
  return n;
}

export function parseSets(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 20) return null;
  const sets = [];
  for (const value of input) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 300) {
      return null;
    }
    sets.push(value);
  }
  return sets;
}
